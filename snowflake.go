package main

import (
	"bytes"
	"context"
	"crypto/rsa"
	"crypto/x509"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"
	"github.com/youmark/pkcs8"
)

const snowflakeQueryTimeout = 60 * time.Second
const snowflakeCountTimeout = 5 * time.Minute

var snowflakeIdentifierPart = `(?:[A-Za-z_][A-Za-z0-9_$]*|"(?:[^"]|"")+")`
var qualifiedIdentifier = regexp.MustCompile(`^` + snowflakeIdentifierPart + `(\.` + snowflakeIdentifierPart + `){0,2}$`)

type SnowflakeProvider struct {
	db               *sql.DB
	source           string
	sourceMetadata   DataSource
	approximateRows  int64
	warehouse        string
	columns          []snowflakeColumn
	cursorColumns    []snowflakeColumn
	searchColumns    []snowflakeColumn
	countMode        string
	countMu          sync.Mutex
	exactCount       *int64
	countCoordinator *exactCountCoordinator
	database         string
	schema           string
	cursorConfig     string
	searchConfig     string
	sourcesMu        sync.Mutex
	scopedProviders  map[string]*SnowflakeProvider
	catalogs         map[string][]DataSource
	infoCache        sourceInfoCache
}

type snowflakeColumn struct {
	name         string
	databaseType string
	ui           Column
}

type compiledCalculation struct {
	spec       CalculatedColumnSpec
	expression sqlExpression
	column     Column
}

type queryProjection struct {
	key      string
	sql      string
	args     []any
	column   Column
	returned bool
}

type offsetQueryPlan struct {
	SQL          string
	Args         []any
	Projections  []queryProjection
	Calculations []compiledCalculation
	Cursor       snowflakeCursor
}

type snowflakeCursor struct {
	SortValue string   `json:"sortValue"`
	TieValues []string `json:"tieValues"`
	TieValue  string   `json:"tieValue,omitempty"`
	SortNull  bool     `json:"sortNull,omitempty"`
	Offset    int64    `json:"offset,omitempty"`
}

type snowflakeSettings struct {
	AuthMode        string
	Account         string
	Host            string
	User            string
	TokenFilePath   string
	PrivateKeyFile  string
	PrivateKeyPEM   string
	PassphraseFile  string
	Passphrase      string
	Password        string
	Passcode        string
	AccessToken     string
	Database        string
	Schema          string
	Warehouse       string
	Role            string
	Source          string
	CursorColumns   string
	SearchColumns   string
	CountMode       string
	CountCacheTable string
	CountCacheTTL   string
	CountTimeout    string
	ApproximateRows int64
}

func providerFromEnvironment() (TableProvider, string, error) {
	mode := strings.ToLower(strings.TrimSpace(envOr("APP_DATA_MODE", "demo")))
	switch mode {
	case "demo":
		return DemoProvider{}, "demo", nil
	case "snowflake":
		provider, err := newSnowflakeProviderFromEnv()
		if err != nil {
			return nil, "snowflake", err
		}
		return provider, "snowflake", nil
	default:
		return nil, mode, fmt.Errorf("APP_DATA_MODE must be demo or snowflake, got %q", mode)
	}
}

func newSnowflakeProviderFromEnv() (*SnowflakeProvider, error) {
	rowEstimate, err := parseOptionalInt64(os.Getenv("SNOWFLAKE_APPROXIMATE_ROWS"))
	if err != nil {
		return nil, fmt.Errorf("SNOWFLAKE_APPROXIMATE_ROWS: %w", err)
	}
	cursorColumns := strings.TrimSpace(os.Getenv("SNOWFLAKE_CURSOR_COLUMNS"))
	if cursorColumns == "" {
		cursorColumns = strings.TrimSpace(os.Getenv("SNOWFLAKE_CURSOR_COLUMN"))
	}
	settings := snowflakeSettings{
		AuthMode: strings.ToLower(envOr("SNOWFLAKE_AUTH_MODE", "key_pair")),
		Account:  os.Getenv("SNOWFLAKE_ACCOUNT"), Host: os.Getenv("SNOWFLAKE_HOST"), User: os.Getenv("SNOWFLAKE_USER"),
		TokenFilePath: os.Getenv("SNOWFLAKE_TOKEN_FILE"),
		Password:      os.Getenv("SNOWFLAKE_PASSWORD"), Passcode: os.Getenv("SNOWFLAKE_PASSCODE"), AccessToken: os.Getenv("SNOWFLAKE_PAT"),
		PrivateKeyFile: os.Getenv("SNOWFLAKE_PRIVATE_KEY_FILE"), PrivateKeyPEM: os.Getenv("SNOWFLAKE_PRIVATE_KEY"),
		PassphraseFile: os.Getenv("SNOWFLAKE_PRIVATE_KEY_PASSPHRASE_FILE"), Passphrase: os.Getenv("SNOWFLAKE_PRIVATE_KEY_PASSPHRASE"),
		Database: os.Getenv("SNOWFLAKE_DATABASE"), Schema: os.Getenv("SNOWFLAKE_SCHEMA"),
		Warehouse: os.Getenv("SNOWFLAKE_WAREHOUSE"), Role: os.Getenv("SNOWFLAKE_ROLE"),
		Source: os.Getenv("SNOWFLAKE_SOURCE"), CursorColumns: cursorColumns,
		SearchColumns: os.Getenv("SNOWFLAKE_SEARCH_COLUMNS"), CountMode: strings.ToLower(envOr("SNOWFLAKE_COUNT_MODE", "exact")),
		CountCacheTable: os.Getenv("SNOWFLAKE_COUNT_CACHE_TABLE"),
		CountCacheTTL:   envOr("SNOWFLAKE_COUNT_CACHE_TTL", "24h"), CountTimeout: envOr("SNOWFLAKE_COUNT_TIMEOUT", "30m"),
		ApproximateRows: rowEstimate,
	}
	return newSnowflakeProvider(settings)
}

func newSnowflakeProvider(settings snowflakeSettings) (*SnowflakeProvider, error) {
	if settings.CountMode == "" {
		settings.CountMode = "exact"
	}
	config, err := snowflakeDriverConfig(settings)
	if err != nil {
		return nil, err
	}

	connector := gosnowflake.NewConnector(gosnowflake.SnowflakeDriver{}, *config)
	db := sql.OpenDB(connector)
	db.SetMaxOpenConns(8)
	db.SetMaxIdleConns(4)
	db.SetConnMaxIdleTime(5 * time.Minute)

	connectTimeout := 20 * time.Second
	if config.Authenticator == gosnowflake.AuthTypeExternalBrowser {
		connectTimeout = externalBrowserTimeout + 10*time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), connectTimeout)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("connect to Snowflake: %w", err)
	}
	provider := &SnowflakeProvider{
		db: db, source: settings.Source, approximateRows: settings.ApproximateRows,
		sourceMetadata: snowflakeSourceMetadata(settings.Database, settings.Schema, settings.Source),
		warehouse:      settings.Warehouse, countMode: settings.CountMode, database: settings.Database, schema: settings.Schema,
		cursorConfig: settings.CursorColumns, searchConfig: settings.SearchColumns, scopedProviders: make(map[string]*SnowflakeProvider),
	}
	if settings.CountMode == "async" {
		cacheTable := strings.TrimSpace(settings.CountCacheTable)
		if cacheTable == "" {
			_ = db.Close()
			return nil, errors.New("asynchronous exact counts need a count cache table; set SNOWFLAKE_COUNT_CACHE_TABLE or choose another count mode")
		}
		if !qualifiedIdentifier.MatchString(cacheTable) {
			_ = db.Close()
			return nil, errors.New("SNOWFLAKE_COUNT_CACHE_TABLE must be a table identifier with up to three parts")
		}
		cacheTTL, err := positiveDuration(settings.CountCacheTTL, 24*time.Hour, "SNOWFLAKE_COUNT_CACHE_TTL")
		if err != nil {
			_ = db.Close()
			return nil, err
		}
		countTimeout, err := positiveDuration(settings.CountTimeout, 30*time.Minute, "SNOWFLAKE_COUNT_TIMEOUT")
		if err != nil {
			_ = db.Close()
			return nil, err
		}
		repository := snowflakeExactCountRepository{db: db, table: cacheTable}
		cacheRows, err := db.QueryContext(ctx, fmt.Sprintf("SELECT SOURCE_IDENTIFIER FROM %s LIMIT 0", cacheTable))
		if err != nil {
			_ = db.Close()
			return nil, fmt.Errorf("validate exact count cache table: %w", err)
		}
		_ = cacheRows.Close()
		coordinator, err := newExactCountCoordinator(repository, func(countContext context.Context, source string) (int64, error) {
			var count int64
			if err := db.QueryRowContext(countContext, fmt.Sprintf("SELECT COUNT(*) FROM %s", source)).Scan(&count); err != nil {
				return 0, fmt.Errorf("count Snowflake source rows: %w", err)
			}
			return count, nil
		}, cacheTTL, countTimeout, slog.Default())
		if err != nil {
			_ = db.Close()
			return nil, err
		}
		provider.countCoordinator = coordinator
	}
	if settings.Source != "" {
		if err := provider.discoverSchema(ctx, settings.CursorColumns, settings.SearchColumns); err != nil {
			if provider.countCoordinator != nil {
				provider.countCoordinator.Close()
			}
			_ = db.Close()
			return nil, err
		}
	}
	return provider, nil
}

const externalBrowserTimeout = 2 * time.Minute

func snowflakeDriverConfig(settings snowflakeSettings) (*gosnowflake.Config, error) {
	authMode := strings.ToLower(strings.TrimSpace(settings.AuthMode))
	if authMode == "" {
		authMode = "key_pair"
	}
	required := map[string]string{"SNOWFLAKE_ACCOUNT": settings.Account}
	switch authMode {
	case "key_pair":
		required["SNOWFLAKE_USER"] = settings.User
	case "password":
		required["SNOWFLAKE_USER"] = settings.User
		required["SNOWFLAKE_PASSWORD"] = settings.Password
	case "pat":
		required["SNOWFLAKE_USER"] = settings.User
		required["SNOWFLAKE_PAT"] = settings.AccessToken
	case "external_browser":
		required["SNOWFLAKE_USER"] = settings.User
	case "spcs_oauth":
		required["SNOWFLAKE_HOST"] = settings.Host
		required["SNOWFLAKE_WAREHOUSE"] = settings.Warehouse
	default:
		return nil, fmt.Errorf("SNOWFLAKE_AUTH_MODE must be one of key_pair, password, pat, external_browser, or spcs_oauth, got %q", authMode)
	}
	missing := make([]string, 0, len(required))
	for name, value := range required {
		if strings.TrimSpace(value) == "" {
			missing = append(missing, name)
		}
	}
	if len(missing) > 0 {
		sort.Strings(missing)
		return nil, fmt.Errorf("missing required configuration: %s", strings.Join(missing, ", "))
	}
	accountLower := strings.ToLower(settings.Account)
	if strings.Contains(accountLower, "://") || strings.Contains(accountLower, ".snowflakecomputing.com") {
		return nil, errors.New("SNOWFLAKE_ACCOUNT must be the account identifier only (for example organization-account), not a URL or snowflakecomputing.com hostname")
	}
	if settings.Source != "" && !qualifiedIdentifier.MatchString(settings.Source) {
		return nil, errors.New("SNOWFLAKE_SOURCE must be a table or view identifier with up to three parts; quote mixed-case parts with double quotes")
	}
	if settings.CountMode != "off" && settings.CountMode != "exact" && settings.CountMode != "async" {
		return nil, errors.New("SNOWFLAKE_COUNT_MODE must be off, exact, or async")
	}
	config := &gosnowflake.Config{
		Account: settings.Account, Host: settings.Host, User: settings.User,
		Database: settings.Database, Schema: settings.Schema, Warehouse: settings.Warehouse,
		//lint:ignore SA1019 the driver's timeout fields are the only way to bound login and requests today
		Role: settings.Role, LoginTimeout: 20 * time.Second, RequestTimeout: snowflakeQueryTimeout,
	}
	switch authMode {
	case "key_pair":
		privateKey, err := loadPrivateKey(settings.PrivateKeyFile, settings.PrivateKeyPEM, settings.PassphraseFile, settings.Passphrase)
		if err != nil {
			return nil, err
		}
		config.PrivateKey = privateKey
		config.Authenticator = gosnowflake.AuthTypeJwt
		return config, nil
	case "password":
		config.Password = settings.Password
		config.Authenticator = gosnowflake.AuthTypeSnowflake
		if passcode := strings.TrimSpace(settings.Passcode); passcode != "" {
			config.Passcode = passcode
			config.Authenticator = gosnowflake.AuthTypeUsernamePasswordMFA
		}
		return config, nil
	case "pat":
		config.Token = settings.AccessToken
		config.Authenticator = gosnowflake.AuthTypePat
		return config, nil
	case "external_browser":
		config.Authenticator = gosnowflake.AuthTypeExternalBrowser
		//lint:ignore SA1019 the driver's timeout fields are the only way to bound login and requests today
		config.ExternalBrowserTimeout = externalBrowserTimeout
		//lint:ignore SA1019 same as above
		config.LoginTimeout = externalBrowserTimeout
		return config, nil
	}
	if hostLower := strings.ToLower(strings.TrimSpace(settings.Host)); strings.Contains(hostLower, "://") {
		return nil, errors.New("SNOWFLAKE_HOST must be a hostname without an http or https scheme")
	}
	tokenFilePath := strings.TrimSpace(settings.TokenFilePath)
	if tokenFilePath == "" {
		tokenFilePath = "/snowflake/session/token"
	}
	tokenInfo, err := os.Stat(tokenFilePath)
	if err != nil {
		return nil, fmt.Errorf("read Snowpark Container Services OAuth token file: %w", err)
	}
	if tokenInfo.IsDir() {
		return nil, errors.New("SNOWFLAKE_TOKEN_FILE must point to the mounted OAuth token file")
	}
	config.Authenticator = gosnowflake.AuthTypeOAuth
	config.TokenFilePath = tokenFilePath
	return config, nil
}

func snowflakeSourceMetadata(database, schema, source string) DataSource {
	parts := splitSnowflakeIdentifier(source)
	metadata := DataSource{Database: unquoteSnowflakeIdentifier(database), Schema: unquoteSnowflakeIdentifier(schema)}
	switch len(parts) {
	case 3:
		metadata.Database = unquoteSnowflakeIdentifier(parts[0])
		metadata.Schema = unquoteSnowflakeIdentifier(parts[1])
		metadata.Table = unquoteSnowflakeIdentifier(parts[2])
	case 2:
		metadata.Schema = unquoteSnowflakeIdentifier(parts[0])
		metadata.Table = unquoteSnowflakeIdentifier(parts[1])
	case 1:
		metadata.Table = unquoteSnowflakeIdentifier(parts[0])
	}
	metadata.Identifier = qualifiedSourceIdentifier(metadata.Database, metadata.Schema, metadata.Table)
	return metadata
}

func qualifiedSourceIdentifier(database, schema, table string) string {
	if database == "" || schema == "" || table == "" {
		return ""
	}
	return quoteSnowflakeIdentifier(database) + "." + quoteSnowflakeIdentifier(schema) + "." + quoteSnowflakeIdentifier(table)
}

func splitSnowflakeIdentifier(identifier string) []string {
	parts := make([]string, 0, 3)
	start, quoted := 0, false
	for index := 0; index < len(identifier); index++ {
		switch identifier[index] {
		case '"':
			if quoted && index+1 < len(identifier) && identifier[index+1] == '"' {
				index++
				continue
			}
			quoted = !quoted
		case '.':
			if !quoted {
				parts = append(parts, identifier[start:index])
				start = index + 1
			}
		}
	}
	return append(parts, identifier[start:])
}

func unquoteSnowflakeIdentifier(identifier string) string {
	identifier = strings.TrimSpace(identifier)
	if len(identifier) >= 2 && identifier[0] == '"' && identifier[len(identifier)-1] == '"' {
		return strings.ReplaceAll(identifier[1:len(identifier)-1], `""`, `"`)
	}
	return identifier
}

func loadPrivateKey(filename, inlinePEM, passphraseFilename, inlinePassphrase string) (*rsa.PrivateKey, error) {
	if filename != "" && inlinePEM != "" {
		return nil, errors.New("set only one of SNOWFLAKE_PRIVATE_KEY_FILE or SNOWFLAKE_PRIVATE_KEY")
	}
	var contents []byte
	var err error
	switch {
	case filename != "":
		contents, err = os.ReadFile(filename)
		if err != nil {
			return nil, fmt.Errorf("read Snowflake private key: %w", err)
		}
	case inlinePEM != "":
		contents = []byte(strings.ReplaceAll(inlinePEM, `\n`, "\n"))
	default:
		return nil, errors.New("set SNOWFLAKE_PRIVATE_KEY_FILE or SNOWFLAKE_PRIVATE_KEY")
	}

	block, _ := pem.Decode(contents)
	if block == nil {
		return nil, errors.New("Snowflake private key is not valid PEM")
	}
	passphrase, err := loadPassphrase(passphraseFilename, inlinePassphrase)
	if err != nil {
		return nil, err
	}
	defer clear(passphrase)

	if block.Type == "ENCRYPTED PRIVATE KEY" {
		if len(passphrase) == 0 {
			return nil, errors.New("encrypted Snowflake private key requires SNOWFLAKE_PRIVATE_KEY_PASSPHRASE_FILE or SNOWFLAKE_PRIVATE_KEY_PASSPHRASE")
		}
		key, err := pkcs8.ParsePKCS8PrivateKeyRSA(block.Bytes, passphrase)
		if err != nil {
			return nil, fmt.Errorf("decrypt Snowflake PKCS#8 private key: %w", err)
		}
		return validateRSAKey(key)
	}
	//lint:ignore SA1019 legacy RFC 1423 PEM keys are still accepted so existing Snowflake key files keep working; PKCS#8 is preferred
	if x509.IsEncryptedPEMBlock(block) {
		if len(passphrase) == 0 {
			return nil, errors.New("encrypted Snowflake private key requires SNOWFLAKE_PRIVATE_KEY_PASSPHRASE_FILE or SNOWFLAKE_PRIVATE_KEY_PASSPHRASE")
		}
		//lint:ignore SA1019 see the legacy PEM note above
		decrypted, err := x509.DecryptPEMBlock(block, passphrase)
		if err != nil {
			return nil, fmt.Errorf("decrypt legacy Snowflake private key: %w", err)
		}
		block.Bytes = decrypted
	}

	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err == nil {
		key, ok := parsed.(*rsa.PrivateKey)
		if !ok {
			return nil, errors.New("Snowflake private key must be RSA")
		}
		return validateRSAKey(key)
	}
	if key, pkcs1Err := x509.ParsePKCS1PrivateKey(block.Bytes); pkcs1Err == nil {
		return validateRSAKey(key)
	}
	return nil, fmt.Errorf("parse Snowflake private key: %w", err)
}

func loadPassphrase(filename, inline string) ([]byte, error) {
	if filename != "" && inline != "" {
		return nil, errors.New("set only one of SNOWFLAKE_PRIVATE_KEY_PASSPHRASE_FILE or SNOWFLAKE_PRIVATE_KEY_PASSPHRASE")
	}
	if filename != "" {
		contents, err := os.ReadFile(filename)
		if err != nil {
			return nil, fmt.Errorf("read Snowflake private key passphrase: %w", err)
		}
		return bytes.TrimRight(contents, "\r\n"), nil
	}
	return []byte(inline), nil
}

func validateRSAKey(key *rsa.PrivateKey) (*rsa.PrivateKey, error) {
	if key.N.BitLen() < 2048 {
		return nil, errors.New("Snowflake private key must be at least 2048 bits")
	}
	if err := key.Validate(); err != nil {
		return nil, fmt.Errorf("invalid Snowflake RSA private key: %w", err)
	}
	return key, nil
}

// Sources lists the tables and views in the configured database.
func (provider *SnowflakeProvider) Sources(parent context.Context) ([]DataSource, error) {
	if unquoteSnowflakeIdentifier(provider.database) == "" {
		return nil, errors.New("choose a database to list its tables")
	}
	return provider.SourcesIn(parent, provider.database)
}

// Databases lists the databases a user may browse. A configured database
// restricts the list to itself so governed deployments cannot be widened.
func (provider *SnowflakeProvider) Databases(parent context.Context) ([]string, error) {
	if configured := unquoteSnowflakeIdentifier(provider.database); configured != "" {
		return []string{configured}, nil
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	rows, err := provider.db.QueryContext(ctx, "SHOW TERSE DATABASES")
	if err != nil {
		return nil, fmt.Errorf("list Snowflake databases: %w", err)
	}
	defer rows.Close()
	columns, err := rows.Columns()
	if err != nil {
		return nil, fmt.Errorf("read Snowflake databases: %w", err)
	}
	nameIndex := -1
	for index, column := range columns {
		if strings.EqualFold(column, "name") {
			nameIndex = index
		}
	}
	if nameIndex < 0 {
		return nil, errors.New("list Snowflake databases: unexpected result shape")
	}
	databases := make([]string, 0)
	for rows.Next() {
		values := make([]sql.NullString, len(columns))
		targets := make([]any, len(columns))
		for index := range values {
			targets[index] = &values[index]
		}
		if err := rows.Scan(targets...); err != nil {
			return nil, fmt.Errorf("scan Snowflake database: %w", err)
		}
		if name := values[nameIndex].String; name != "" {
			databases = append(databases, name)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read Snowflake databases: %w", err)
	}
	sort.Strings(databases)
	return databases, nil
}

// SourcesIn lists the tables and views in one database, caching the result.
func (provider *SnowflakeProvider) SourcesIn(parent context.Context, requested string) ([]DataSource, error) {
	database := unquoteSnowflakeIdentifier(requested)
	if configured := unquoteSnowflakeIdentifier(provider.database); configured != "" && !strings.EqualFold(configured, database) {
		return nil, errors.New("that database is outside this connection's scope")
	}
	if database == "" {
		return nil, errors.New("choose a database to list its tables")
	}
	provider.sourcesMu.Lock()
	defer provider.sourcesMu.Unlock()
	if cached, ok := provider.catalogs[database]; ok {
		return append([]DataSource(nil), cached...), nil
	}
	query := fmt.Sprintf(`SELECT TABLE_CATALOG, TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE
FROM %s.INFORMATION_SCHEMA.TABLES
WHERE TABLE_SCHEMA <> 'INFORMATION_SCHEMA'`, quoteSnowflakeIdentifier(database))
	args := make([]any, 0, 1)
	if provider.schema != "" && strings.EqualFold(unquoteSnowflakeIdentifier(provider.database), database) {
		query += " AND TABLE_SCHEMA = ?"
		args = append(args, unquoteSnowflakeIdentifier(provider.schema))
	}
	query += " ORDER BY TABLE_SCHEMA, TABLE_NAME LIMIT 1000"
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	rows, err := provider.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list Snowflake sources: %w", err)
	}
	defer rows.Close()
	sources := make([]DataSource, 0)
	for rows.Next() {
		var source DataSource
		if err := rows.Scan(&source.Database, &source.Schema, &source.Table, &source.Type); err != nil {
			return nil, fmt.Errorf("scan Snowflake source: %w", err)
		}
		source.Identifier = qualifiedSourceIdentifier(source.Database, source.Schema, source.Table)
		sources = append(sources, source)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read Snowflake sources: %w", err)
	}
	if provider.catalogs == nil {
		provider.catalogs = make(map[string][]DataSource)
	}
	provider.catalogs[database] = sources
	return append([]DataSource(nil), sources...), nil
}

func (provider *SnowflakeProvider) SourceColumns(parent context.Context, source string) ([]Column, error) {
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return nil, err
	}
	return scoped.uiColumns(), nil
}

func (provider *SnowflakeProvider) providerForSource(parent context.Context, source string) (*SnowflakeProvider, error) {
	if source == "" {
		if provider.source != "" {
			return provider, nil
		}
		return nil, errors.New("select a Snowflake table or view")
	}
	sourceDatabase := provider.database
	if parts := splitSnowflakeIdentifier(source); len(parts) == 3 {
		sourceDatabase = parts[0]
	}
	sources, err := provider.SourcesIn(parent, sourceDatabase)
	if err != nil {
		return nil, err
	}
	var selected DataSource
	for _, candidate := range sources {
		if candidate.Identifier == source {
			selected = candidate
			break
		}
	}
	if selected.Identifier == "" {
		return nil, errors.New("selected Snowflake source is not in the accessible catalog")
	}
	if provider.sourceMetadata.Identifier == selected.Identifier && len(provider.columns) > 0 {
		return provider, nil
	}
	provider.sourcesMu.Lock()
	defer provider.sourcesMu.Unlock()
	if scoped := provider.scopedProviders[selected.Identifier]; scoped != nil {
		return scoped, nil
	}
	scoped := &SnowflakeProvider{
		db: provider.db, source: selected.Identifier, sourceMetadata: selected,
		approximateRows: provider.approximateRows, warehouse: provider.warehouse, countMode: provider.countMode,
		countCoordinator: provider.countCoordinator,
		database:         provider.database, schema: provider.schema, cursorConfig: provider.cursorConfig, searchConfig: provider.searchConfig,
	}
	if err := scoped.discoverSchema(parent, provider.cursorConfig, provider.searchConfig); err != nil {
		return nil, err
	}
	provider.scopedProviders[selected.Identifier] = scoped
	return scoped, nil
}

func (provider *SnowflakeProvider) Query(parent context.Context, spec QuerySpec) (QueryPage, error) {
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err != nil {
		return QueryPage{}, err
	}
	return scoped.queryCurrent(parent, spec)
}

func (provider *SnowflakeProvider) QueryAt(parent context.Context, spec QuerySpec, offset int64) (QueryPage, error) {
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err != nil {
		return QueryPage{}, err
	}
	if spec.Sort == "" && len(scoped.cursorColumns) > 0 {
		spec.Sort = scoped.cursorColumns[0].name
	}
	spec.Cursor = encodeSnowflakeCursor(snowflakeCursor{Offset: offset})
	page, err := scoped.queryOffsetCurrent(parent, spec)
	if err != nil {
		return QueryPage{}, err
	}
	page.CurrentCursor = spec.Cursor
	page.StartRow = offset + 1
	return page, nil
}

// seekQueryPlan is the SQL and bound arguments for one seek-paginated page,
// plus what the executor needs to read the rows back.
type seekQueryPlan struct {
	SQL          string
	Args         []any
	QueryColumns []snowflakeColumn // selected columns first, then sort and key columns
	Selected     []snowflakeColumn
	SortColumn   snowflakeColumn
	TieColumns   []snowflakeColumn
}

// buildSeekQueryPlan validates the request and builds the keyset-paginated
// query. It never touches the database, so it is covered by plain unit tests.
func (provider *SnowflakeProvider) buildSeekQueryPlan(spec QuerySpec) (seekQueryPlan, error) {
	if spec.Sort == "" {
		spec.Sort = provider.cursorColumns[0].name
	}
	sortColumn, found := provider.resolveColumn(spec.Sort)
	if !found || !isSnowflakeSortable(sortColumn.databaseType) {
		return seekQueryPlan{}, fmt.Errorf("column %q cannot be sorted", spec.Sort)
	}
	selectedColumns, err := provider.selectedColumns(spec.Columns)
	if err != nil {
		return seekQueryPlan{}, err
	}
	filterSQL, filterArgs, err := provider.buildFilterPredicates(spec.Filters)
	if err != nil {
		return seekQueryPlan{}, err
	}
	cursor, err := decodeSnowflakeCursor(spec.Cursor)
	if err != nil {
		return seekQueryPlan{}, err
	}
	direction, comparison := "ASC", ">"
	if spec.Direction == "desc" {
		direction, comparison = "DESC", "<"
	}

	queryColumns := append([]snowflakeColumn{}, selectedColumns...)
	queryColumns = appendColumnIfMissing(queryColumns, sortColumn)
	for _, cursorColumn := range provider.cursorColumns {
		queryColumns = appendColumnIfMissing(queryColumns, cursorColumn)
	}
	projection := make([]string, len(queryColumns))
	for index, column := range queryColumns {
		projection[index] = quoteSnowflakeIdentifier(column.name)
	}
	sortSQL := quoteSnowflakeIdentifier(sortColumn.name)
	tieColumns := provider.cursorTieColumns(sortColumn)
	tieSQL := make([]string, len(tieColumns))
	for index, column := range tieColumns {
		tieSQL[index] = quoteSnowflakeIdentifier(column.name)
	}
	searchSQL := searchPredicateSQL(provider.searchColumns)
	cursorPredicate, cursorArgs, err := buildSnowflakeCursorPredicate(sortSQL, tieSQL, comparison, cursor)
	if err != nil {
		return seekQueryPlan{}, err
	}
	orderSQL := fmt.Sprintf("%s %s NULLS LAST", sortSQL, direction)
	for _, columnSQL := range tieSQL {
		orderSQL += fmt.Sprintf(", %s %s", columnSQL, direction)
	}
	query := fmt.Sprintf(`SELECT %s
FROM %s
WHERE %s
  AND %s
  AND %s
ORDER BY %s
LIMIT ?`, strings.Join(projection, ", "), provider.source, cursorPredicate, searchSQL, filterSQL, orderSQL)
	args := append(cursorArgs, searchArgs(spec.Search, len(provider.searchColumns))...)
	args = append(args, filterArgs...)
	args = append(args, spec.Limit+1)
	return seekQueryPlan{
		SQL: query, Args: args, QueryColumns: queryColumns, Selected: selectedColumns,
		SortColumn: sortColumn, TieColumns: tieColumns,
	}, nil
}

// seekRowLayout maps result-column positions to the roles they play, computed
// once per page instead of searching by name for every value of every row.
type seekRowLayout struct {
	selectedCount int
	keyPositions  [][]int // per result column: indexes into the cursor key columns
	tiePositions  [][]int // per result column: indexes into the tie-break columns
	sortIndex     int
}

func newSeekRowLayout(plan seekQueryPlan, cursorColumns []snowflakeColumn) seekRowLayout {
	layout := seekRowLayout{
		selectedCount: len(plan.Selected),
		keyPositions:  make([][]int, len(plan.QueryColumns)),
		tiePositions:  make([][]int, len(plan.QueryColumns)),
		sortIndex:     -1,
	}
	for index, column := range plan.QueryColumns {
		for keyIndex, keyColumn := range cursorColumns {
			if column.name == keyColumn.name {
				layout.keyPositions[index] = append(layout.keyPositions[index], keyIndex)
			}
		}
		for tieIndex, tieColumn := range plan.TieColumns {
			if column.name == tieColumn.name {
				layout.tiePositions[index] = append(layout.tiePositions[index], tieIndex)
			}
		}
		if column.name == plan.SortColumn.name {
			layout.sortIndex = index
		}
	}
	return layout
}

func (provider *SnowflakeProvider) queryCurrent(parent context.Context, spec QuerySpec) (QueryPage, error) {
	if spec.Search != "" && len(provider.searchColumns) == 0 {
		return QueryPage{}, errors.New("search is disabled for this source; configure SNOWFLAKE_SEARCH_COLUMNS with optimized fields")
	}
	if len(provider.cursorColumns) == 0 || len(spec.CalculatedColumns) > 0 {
		return provider.queryOffsetCurrent(parent, spec)
	}
	plan, err := provider.buildSeekQueryPlan(spec)
	if err != nil {
		return QueryPage{}, err
	}

	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	started := time.Now()
	rows, err := provider.db.QueryContext(ctx, plan.SQL, plan.Args...)
	if err != nil {
		return QueryPage{}, fmt.Errorf("query Snowflake: %w", err)
	}
	defer rows.Close()

	type scannedRow struct {
		values map[string]any
		rowID  string
		cursor snowflakeCursor
	}
	layout := newSeekRowLayout(plan, provider.cursorColumns)
	cursorNames := provider.cursorColumnNames()
	cursorNamesText := strings.Join(cursorNames, ", ")
	scanned := make([]scannedRow, 0, spec.Limit+1)
	seenRowIDs := make(map[string]struct{}, spec.Limit+1)
	for rows.Next() {
		values, err := scanRowValues(rows, len(plan.QueryColumns))
		if err != nil {
			return QueryPage{}, err
		}
		row := make(map[string]any, layout.selectedCount)
		rowCursor := snowflakeCursor{TieValues: make([]string, len(plan.TieColumns))}
		rowKeyValues := make([]string, len(provider.cursorColumns))
		for index, value := range values {
			normalized := normalizeSnowflakeValue(value)
			if index < layout.selectedCount {
				column := plan.QueryColumns[index]
				row[column.name] = normalizeSnowflakeDisplayValue(value, column.ui.Format)
			}
			if normalized != nil {
				text := fmt.Sprint(normalized)
				for _, keyIndex := range layout.keyPositions[index] {
					rowKeyValues[keyIndex] = text
				}
				for _, tieIndex := range layout.tiePositions[index] {
					rowCursor.TieValues[tieIndex] = text
				}
				if index == layout.sortIndex {
					rowCursor.SortValue = text
				}
			}
			if index == layout.sortIndex {
				rowCursor.SortNull = normalized == nil
			}
		}
		rowID, err := compositeRowID(rowKeyValues, cursorNames)
		if err != nil {
			return QueryPage{}, err
		}
		if err := trackStableRowID(seenRowIDs, rowID, cursorNamesText); err != nil {
			return QueryPage{}, err
		}
		scanned = append(scanned, scannedRow{values: row, rowID: rowID, cursor: rowCursor})
	}
	if err := rows.Err(); err != nil {
		return QueryPage{}, fmt.Errorf("read Snowflake rows: %w", err)
	}

	hasMore := len(scanned) > spec.Limit
	if hasMore {
		scanned = scanned[:spec.Limit]
	}
	result := make([]map[string]any, len(scanned))
	rowIDs := make([]string, len(scanned))
	for index, row := range scanned {
		result[index] = row.values
		rowIDs[index] = row.rowID
	}
	page := QueryPage{
		Columns: uiColumns(plan.Selected), AvailableColumns: provider.uiColumns(), Rows: result, RowIDs: rowIDs, ApproximateRows: provider.approximateRows,
		Source:  provider.sourceMetadata,
		QueryID: receivedQueryID(queryIDs), SQL: displaySQL(plan.SQL, plan.Args), ElapsedMS: time.Since(started).Milliseconds(), Warehouse: provider.warehouse,
		CountMode: provider.countMode, SupportsWarehouseFormulas: true,
	}
	if hasMore && len(scanned) > 0 {
		page.NextCursor = encodeSnowflakeCursor(scanned[len(scanned)-1].cursor)
	}
	return page, nil
}

// scanRowValues reads one result row into generic values.
func scanRowValues(rows *sql.Rows, count int) ([]any, error) {
	values := make([]any, count)
	destinations := make([]any, count)
	for index := range values {
		destinations[index] = &values[index]
	}
	if err := rows.Scan(destinations...); err != nil {
		return nil, fmt.Errorf("scan Snowflake row: %w", err)
	}
	return values, nil
}

// receivedQueryID returns the Snowflake query ID if the driver has reported it.
func receivedQueryID(queryIDs <-chan string) string {
	select {
	case received := <-queryIDs:
		if received != "" {
			return received
		}
	default:
	}
	return "unavailable"
}

// queryOffsetCurrent is the universal read-only paging path. It does not require
// source tables to expose a unique key and keeps each request bounded to one
// page plus a look-ahead row. Configured dataset keys use the faster seek path
// above; offset paging remains the compatibility path for arbitrary sources.
func (provider *SnowflakeProvider) queryOffsetCurrent(parent context.Context, spec QuerySpec) (QueryPage, error) {
	plan, err := provider.buildOffsetQueryPlan(spec)
	if err != nil {
		return QueryPage{}, err
	}

	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	started := time.Now()
	rows, err := provider.db.QueryContext(ctx, plan.SQL, plan.Args...)
	if err != nil {
		return QueryPage{}, fmt.Errorf("query Snowflake: %w", err)
	}
	defer rows.Close()
	result := make([]map[string]any, 0, spec.Limit+1)
	rowIDs := make([]string, 0, spec.Limit+1)
	for rows.Next() {
		values, err := scanRowValues(rows, len(plan.Projections))
		if err != nil {
			return QueryPage{}, err
		}
		row := make(map[string]any, len(plan.Projections))
		for index, value := range values {
			if plan.Projections[index].returned {
				row[plan.Projections[index].key] = normalizeSnowflakeDisplayValue(value, plan.Projections[index].column.Format)
			}
		}
		result = append(result, row)
		rowIDs = append(rowIDs, fmt.Sprintf("offset:%d", plan.Cursor.Offset+int64(len(result)-1)))
	}
	if err := rows.Err(); err != nil {
		return QueryPage{}, fmt.Errorf("read Snowflake rows: %w", err)
	}
	hasMore := len(result) > spec.Limit
	if hasMore {
		result = result[:spec.Limit]
		rowIDs = rowIDs[:spec.Limit]
	}
	queryID := receivedQueryID(queryIDs)
	returnedColumns := make([]Column, 0, len(plan.Projections))
	for _, projection := range plan.Projections {
		if projection.returned {
			returnedColumns = append(returnedColumns, projection.column)
		}
	}
	availableColumns := append(provider.uiColumns(), calculatedUIColumns(plan.Calculations)...)
	page := QueryPage{
		Columns: returnedColumns, AvailableColumns: availableColumns, Rows: result, RowIDs: rowIDs, ApproximateRows: provider.approximateRows,
		Source: provider.sourceMetadata, QueryID: queryID, SQL: displaySQL(plan.SQL, plan.Args), ElapsedMS: time.Since(started).Milliseconds(), Warehouse: provider.warehouse,
		CountMode: provider.countMode, SupportsWarehouseFormulas: true,
	}
	if plan.Cursor.Offset > 0 {
		previousOffset := max(int64(0), plan.Cursor.Offset-int64(spec.Limit))
		page.PreviousCursor = encodeSnowflakeCursor(snowflakeCursor{Offset: previousOffset})
	}
	if hasMore {
		page.NextCursor = encodeSnowflakeCursor(snowflakeCursor{Offset: plan.Cursor.Offset + int64(spec.Limit)})
	}
	return page, nil
}

func (provider *SnowflakeProvider) buildOffsetQueryPlan(spec QuerySpec) (offsetQueryPlan, error) {
	calculations, calculationLookup, err := provider.compileCalculations(spec.CalculatedColumns)
	if err != nil {
		return offsetQueryPlan{}, err
	}
	projections, err := provider.queryProjections(spec.Columns, calculations, calculationLookup)
	if err != nil {
		return offsetQueryPlan{}, err
	}
	filterSQL, filterArgs, err := provider.buildFilterPredicatesWithCalculations(spec.Filters, calculationLookup)
	if err != nil {
		return offsetQueryPlan{}, err
	}
	cursor, err := decodeSnowflakeCursor(spec.Cursor)
	if err != nil {
		return offsetQueryPlan{}, err
	}
	searchSQL := searchPredicateSQL(provider.searchColumns)
	orderSQL := ""
	if spec.Sort != "" {
		sortSQL := ""
		if calculation, found := calculationLookup[strings.ToLower(spec.Sort)]; found {
			sortSQL = quoteSnowflakeIdentifier(calculation.spec.Key)
			projections = appendProjectionIfMissing(projections, queryProjection{
				key: calculation.spec.Key, sql: calculation.expression.SQL + " AS " + quoteSnowflakeIdentifier(calculation.spec.Key),
				args: calculation.expression.Args, column: calculation.column,
			})
		} else {
			sortColumn, found := provider.resolveColumn(spec.Sort)
			if !found || !isSnowflakeSortable(sortColumn.databaseType) {
				return offsetQueryPlan{}, fmt.Errorf("column %q cannot be sorted", spec.Sort)
			}
			sortSQL = quoteSnowflakeIdentifier(sortColumn.name)
		}
		direction := "ASC"
		if spec.Direction == "desc" {
			direction = "DESC"
		}
		orderParts := []string{fmt.Sprintf("%s %s NULLS LAST", sortSQL, direction)}
		for _, cursorColumn := range provider.cursorColumns {
			if !strings.EqualFold(cursorColumn.name, spec.Sort) {
				orderParts = append(orderParts, fmt.Sprintf("%s %s", quoteSnowflakeIdentifier(cursorColumn.name), direction))
			}
		}
		orderSQL = "\nORDER BY " + strings.Join(orderParts, ", ")
	}
	projectionSQL := make([]string, len(projections))
	args := make([]any, 0)
	for index, projection := range projections {
		projectionSQL[index] = projection.sql
		args = append(args, projection.args...)
	}
	query := fmt.Sprintf(`SELECT %s
FROM %s
WHERE %s
  AND %s%s
LIMIT ? OFFSET ?`, strings.Join(projectionSQL, ", "), provider.source, searchSQL, filterSQL, orderSQL)
	args = append(args, searchArgs(spec.Search, len(provider.searchColumns))...)
	args = append(args, filterArgs...)
	args = append(args, spec.Limit+1, cursor.Offset)
	return offsetQueryPlan{SQL: query, Args: args, Projections: projections, Calculations: calculations, Cursor: cursor}, nil
}

func trackStableRowID(seen map[string]struct{}, rowID, column string) error {
	if rowID == "" {
		return fmt.Errorf("cursor column %q contains NULL or empty values; configure a stable, non-null row key", column)
	}
	if _, duplicate := seen[rowID]; duplicate {
		return fmt.Errorf("cursor column %q is not unique in this result; configure a unique row key", column)
	}
	seen[rowID] = struct{}{}
	return nil
}

func (provider *SnowflakeProvider) selectedColumns(requested []string) ([]snowflakeColumn, error) {
	if len(requested) == 0 {
		return provider.columns, nil
	}
	selected := make([]snowflakeColumn, 0, len(requested))
	seen := make(map[string]bool, len(requested))
	for _, configured := range requested {
		column, found := provider.resolveColumn(configured)
		if !found {
			return nil, fmt.Errorf("unknown projected column %q", configured)
		}
		if !seen[column.name] {
			selected = append(selected, column)
			seen[column.name] = true
		}
	}
	if len(selected) == 0 {
		return nil, errors.New("at least one column must be visible")
	}
	return selected, nil
}

func (provider *SnowflakeProvider) compileCalculations(specs []CalculatedColumnSpec) ([]compiledCalculation, map[string]compiledCalculation, error) {
	if len(specs) == 0 {
		return nil, map[string]compiledCalculation{}, nil
	}
	definitions := make(map[string]int, len(specs)*2)
	for index, spec := range specs {
		for _, candidate := range []string{spec.Key, spec.Name} {
			normalized := strings.ToLower(strings.TrimSpace(candidate))
			if _, sourceFound := provider.resolveColumn(candidate); sourceFound {
				return nil, nil, fmt.Errorf("calculated column %q conflicts with a source column", spec.Name)
			}
			if existing, found := definitions[normalized]; found && existing != index {
				return nil, nil, fmt.Errorf("calculated column reference %q is ambiguous", candidate)
			}
			definitions[normalized] = index
		}
	}
	compiled := make([]compiledCalculation, len(specs))
	completed := make([]bool, len(specs))
	visiting := make([]bool, len(specs))
	var compileIndex func(int) (compiledCalculation, error)
	compileIndex = func(index int) (compiledCalculation, error) {
		if completed[index] {
			return compiled[index], nil
		}
		if visiting[index] {
			return compiledCalculation{}, fmt.Errorf("calculated column %q contains a circular reference", specs[index].Name)
		}
		visiting[index] = true
		expression, err := compileCalculatedFormula(specs[index].Expression, func(reference string) (sqlExpression, error) {
			if source, found := provider.resolveColumn(reference); found {
				return sqlExpression{SQL: quoteSnowflakeIdentifier(source.name)}, nil
			}
			dependencyIndex, found := definitions[strings.ToLower(strings.TrimSpace(reference))]
			if !found {
				return sqlExpression{}, fmt.Errorf("unknown column [%s]", reference)
			}
			dependency, err := compileIndex(dependencyIndex)
			if err != nil {
				return sqlExpression{}, err
			}
			return dependency.expression, nil
		})
		visiting[index] = false
		if err != nil {
			return compiledCalculation{}, fmt.Errorf("calculated column %q: %w", specs[index].Name, err)
		}
		column := Column{Key: specs[index].Key, Label: specs[index].Name, Type: specs[index].Type, Width: 160, Sortable: true, Calculated: true}
		compiled[index] = compiledCalculation{spec: specs[index], expression: expression, column: column}
		completed[index] = true
		return compiled[index], nil
	}
	lookup := make(map[string]compiledCalculation, len(specs)*2)
	for index := range specs {
		calculation, err := compileIndex(index)
		if err != nil {
			return nil, nil, err
		}
		lookup[strings.ToLower(calculation.spec.Key)] = calculation
		lookup[strings.ToLower(calculation.spec.Name)] = calculation
	}
	return compiled, lookup, nil
}

func (provider *SnowflakeProvider) queryProjections(requested []string, calculations []compiledCalculation, calculationLookup map[string]compiledCalculation) ([]queryProjection, error) {
	if len(requested) == 0 {
		requested = make([]string, 0, len(provider.columns)+len(calculations))
		for _, column := range provider.columns {
			requested = append(requested, column.name)
		}
		for _, calculation := range calculations {
			requested = append(requested, calculation.spec.Key)
		}
	}
	projections := make([]queryProjection, 0, len(requested))
	for _, key := range requested {
		if calculation, found := calculationLookup[strings.ToLower(key)]; found {
			projections = appendProjectionIfMissing(projections, queryProjection{
				key: calculation.spec.Key, sql: calculation.expression.SQL + " AS " + quoteSnowflakeIdentifier(calculation.spec.Key),
				args: calculation.expression.Args, column: calculation.column, returned: true,
			})
			continue
		}
		column, found := provider.resolveColumn(key)
		if !found {
			return nil, fmt.Errorf("unknown projected column %q", key)
		}
		projections = appendProjectionIfMissing(projections, queryProjection{
			key: column.name, sql: quoteSnowflakeIdentifier(column.name), column: column.ui, returned: true,
		})
	}
	if len(projections) == 0 {
		return nil, errors.New("at least one column must be visible")
	}
	return projections, nil
}

func appendProjectionIfMissing(projections []queryProjection, candidate queryProjection) []queryProjection {
	for index, projection := range projections {
		if projection.key == candidate.key {
			if candidate.returned {
				projections[index].returned = true
			}
			return projections
		}
	}
	return append(projections, candidate)
}

func calculatedUIColumns(calculations []compiledCalculation) []Column {
	columns := make([]Column, len(calculations))
	for index, calculation := range calculations {
		columns[index] = calculation.column
	}
	return columns
}

func appendColumnIfMissing(columns []snowflakeColumn, candidate snowflakeColumn) []snowflakeColumn {
	for _, column := range columns {
		if column.name == candidate.name {
			return columns
		}
	}
	return append(columns, candidate)
}

func (provider *SnowflakeProvider) buildFilterPredicates(filters []Filter) (string, []any, error) {
	return provider.buildFilterPredicatesWithCalculations(filters, nil)
}

func (provider *SnowflakeProvider) buildFilterPredicatesWithCalculations(filters []Filter, calculations map[string]compiledCalculation) (string, []any, error) {
	if len(filters) == 0 {
		return "1 = 1", nil, nil
	}
	type filterGroupSQL struct {
		logic      string
		predicates []string
		args       []any
	}
	groups := make(map[string]*filterGroupSQL)
	order := make([]string, 0)
	for _, filter := range filters {
		predicate, predicateArgs, err := provider.compileFilterPredicate(filter, calculations)
		if err != nil {
			return "", nil, err
		}
		groupKey := normalizedFilterGroup(filter)
		group := groups[groupKey]
		if group == nil {
			group = &filterGroupSQL{logic: normalizedFilterGroupLogic(filter)}
			groups[groupKey] = group
			order = append(order, groupKey)
		}
		if group.logic != normalizedFilterGroupLogic(filter) {
			return "", nil, fmt.Errorf("filters in group %q must use the same logic", groupKey)
		}
		group.predicates = append(group.predicates, predicate)
		group.args = append(group.args, predicateArgs...)
	}
	groupPredicates := make([]string, 0, len(order))
	args := make([]any, 0, len(filters)*2)
	for _, groupKey := range order {
		group := groups[groupKey]
		joiner := " AND "
		if group.logic == "or" {
			joiner = " OR "
		}
		groupPredicates = append(groupPredicates, "("+strings.Join(group.predicates, joiner)+")")
		args = append(args, group.args...)
	}
	return strings.Join(groupPredicates, " AND "), args, nil
}

func (provider *SnowflakeProvider) compileFilterPredicate(filter Filter, calculations map[string]compiledCalculation) (string, []any, error) {
	column, found := provider.resolveColumn(filter.Column)
	metadata := Column{}
	identifier := ""
	args := []any(nil)
	if found {
		metadata = column.ui
		identifier = quoteSnowflakeIdentifier(column.name)
	} else if calculation, calculated := calculations[strings.ToLower(filter.Column)]; calculated {
		metadata = calculation.column
		identifier = "(" + calculation.expression.SQL + ")"
		args = append(args, calculation.expression.Args...)
	} else {
		return "", nil, fmt.Errorf("unknown filter column %q", filter.Column)
	}
	if err := validateFilter(metadata, filter); err != nil {
		return "", nil, err
	}
	if filter.Operator == "is_blank" {
		return fmt.Sprintf("COALESCE(TO_VARCHAR(%s), '') = ''", identifier), args, nil
	}
	if filter.Operator == "is_not_blank" {
		return fmt.Sprintf("COALESCE(TO_VARCHAR(%s), '') <> ''", identifier), args, nil
	}
	if filter.Operator == "in_list" {
		values := splitFilterList(filter.Value)
		placeholders := make([]string, len(values))
		for index, value := range values {
			placeholders[index] = "?"
			if metadata.Type == "text" || metadata.Type == "status" {
				args = append(args, strings.ToLower(value))
			} else {
				args = append(args, value)
			}
		}
		if metadata.Type == "text" || metadata.Type == "status" {
			return fmt.Sprintf("LOWER(TO_VARCHAR(%s)) IN (%s)", identifier, strings.Join(placeholders, ", ")), args, nil
		}
		for index := range placeholders {
			placeholders[index] = "TO_DOUBLE(?)"
		}
		return fmt.Sprintf("TO_DOUBLE(%s) IN (%s)", identifier, strings.Join(placeholders, ", ")), args, nil
	}
	switch metadata.Type {
	case "text", "status":
		switch filter.Operator {
		case "equals", "not_equals", "contains", "not_contains", "starts_with", "ends_with":
			// The pattern must match the typed text literally, so % and _ are escaped.
			return ilikePredicate(identifier, filter.Operator), append(args, escapeLike(filter.Value)), nil
		}
		return "", nil, fmt.Errorf("unsupported text filter operator %q", filter.Operator)
	case "date":
		dateSQL := fmt.Sprintf("TO_DATE(%s)", identifier)
		switch filter.Operator {
		case "today":
			return dateSQL + " = CURRENT_DATE()", args, nil
		case "this_week":
			return dateSQL + " BETWEEN DATE_TRUNC('WEEK', CURRENT_DATE()) AND DATEADD('DAY', 6, DATE_TRUNC('WEEK', CURRENT_DATE()))", args, nil
		case "last_n_days":
			return dateSQL + " BETWEEN DATEADD('DAY', -TO_NUMBER(?), CURRENT_DATE()) AND CURRENT_DATE()", append(args, filter.Value), nil
		case "equals":
			return dateSQL + " = TO_DATE(?)", append(args, filter.Value), nil
		case "not_equals":
			return dateSQL + " <> TO_DATE(?)", append(args, filter.Value), nil
		case "after":
			return dateSQL + " > TO_DATE(?)", append(args, filter.Value), nil
		case "on_or_after":
			return dateSQL + " >= TO_DATE(?)", append(args, filter.Value), nil
		case "before":
			return dateSQL + " < TO_DATE(?)", append(args, filter.Value), nil
		case "on_or_before":
			return dateSQL + " <= TO_DATE(?)", append(args, filter.Value), nil
		case "between", "not_between":
			operator := " BETWEEN "
			if filter.Operator == "not_between" {
				operator = " NOT BETWEEN "
			}
			return dateSQL + operator + "TO_DATE(?) AND TO_DATE(?)", append(args, filter.Value, filter.ValueTo), nil
		}
	default:
		operator := map[string]string{
			"equals": "=", "not_equals": "<>", "greater_than": ">", "greater_than_or_equal": ">=", "less_than": "<", "less_than_or_equal": "<=",
		}[filter.Operator]
		if operator != "" {
			return identifier + " " + operator + " TO_DOUBLE(?)", append(args, filter.Value), nil
		}
		if filterUsesRange(filter.Operator) {
			operator = "BETWEEN"
			if filter.Operator == "not_between" {
				operator = "NOT BETWEEN"
			}
			return identifier + " " + operator + " TO_DOUBLE(?) AND TO_DOUBLE(?)", append(args, filter.Value, filter.ValueTo), nil
		}
	}
	return "", nil, fmt.Errorf("unsupported filter operator %q", filter.Operator)
}

func (provider *SnowflakeProvider) ExactRowCount(parent context.Context, source string) (int64, error) {
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return 0, err
	}
	return scoped.exactRowCount(parent)
}

func (provider *SnowflakeProvider) RequestExactRowCount(parent context.Context, source string) (ExactCountStatus, error) {
	if provider.countMode != "async" || provider.countCoordinator == nil {
		return ExactCountStatus{}, errors.New("background exact row count is disabled; set SNOWFLAKE_COUNT_MODE=async")
	}
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return ExactCountStatus{}, err
	}
	return provider.countCoordinator.Request(parent, scoped.source)
}

func (provider *SnowflakeProvider) ExactRowCountStatus(parent context.Context, source string) (ExactCountStatus, error) {
	if provider.countMode != "async" || provider.countCoordinator == nil {
		return ExactCountStatus{}, errors.New("background exact row count is disabled; set SNOWFLAKE_COUNT_MODE=async")
	}
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return ExactCountStatus{}, err
	}
	return provider.countCoordinator.Status(parent, scoped.source)
}

func (provider *SnowflakeProvider) SetLogger(logger *slog.Logger) {
	if provider.countCoordinator != nil {
		provider.countCoordinator.SetLogger(logger)
	}
}

func (provider *SnowflakeProvider) Close() error {
	if provider.countCoordinator != nil {
		provider.countCoordinator.Close()
	}
	return provider.db.Close()
}

func (provider *SnowflakeProvider) exactRowCount(parent context.Context) (int64, error) {
	if provider.countMode != "exact" {
		return 0, errors.New("exact row count is disabled; set SNOWFLAKE_COUNT_MODE=exact")
	}
	provider.countMu.Lock()
	defer provider.countMu.Unlock()
	if provider.exactCount != nil {
		return *provider.exactCount, nil
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeCountTimeout)
	defer cancel()
	var count int64
	if err := provider.db.QueryRowContext(ctx, fmt.Sprintf("SELECT COUNT(*) FROM %s", provider.source)).Scan(&count); err != nil {
		return 0, fmt.Errorf("count Snowflake source rows: %w", err)
	}
	provider.exactCount = &count
	return count, nil
}

func (provider *SnowflakeProvider) discoverSchema(ctx context.Context, configuredCursor, configuredSearch string) error {
	rows, err := provider.db.QueryContext(ctx, fmt.Sprintf("SELECT * FROM %s LIMIT 0", provider.source))
	if err != nil {
		return fmt.Errorf("discover Snowflake source schema: %w", err)
	}
	defer rows.Close()
	types, err := rows.ColumnTypes()
	if err != nil {
		return fmt.Errorf("read Snowflake source columns: %w", err)
	}
	if len(types) == 0 {
		return errors.New("Snowflake source has no visible columns")
	}
	provider.columns = make([]snowflakeColumn, 0, len(types))
	for _, columnType := range types {
		name := columnType.Name()
		databaseType := strings.ToUpper(columnType.DatabaseTypeName())
		_, scale, scaleKnown := columnType.DecimalSize()
		provider.columns = append(provider.columns, snowflakeColumn{
			name: name, databaseType: databaseType,
			ui: Column{Key: name, Label: name, Type: snowflakeUIType(name, databaseType), Format: snowflakeUIFormat(databaseType, scale, scaleKnown), Width: snowflakeColumnWidth(name, databaseType)},
		})
	}

	provider.cursorColumns = nil
	for _, configured := range strings.Split(configuredCursor, ",") {
		configured = strings.TrimSpace(configured)
		if configured == "" {
			continue
		}
		cursor, ok := provider.resolveColumn(configured)
		if !ok || !isSnowflakeSortable(cursor.databaseType) {
			return fmt.Errorf("cursor key column %q does not exist or cannot be ordered in %s", configured, provider.source)
		}
		provider.cursorColumns = appendColumnIfMissing(provider.cursorColumns, cursor)
	}
	for index := range provider.columns {
		provider.columns[index].ui.Sortable = isSnowflakeSortable(provider.columns[index].databaseType)
	}

	if configuredSearch != "" {
		for _, name := range strings.Split(configuredSearch, ",") {
			column, found := provider.resolveColumn(strings.TrimSpace(name))
			if found && isSnowflakeSearchable(column.databaseType) {
				provider.searchColumns = append(provider.searchColumns, column)
			}
		}
	}
	return nil
}

func (provider *SnowflakeProvider) resolveColumn(configured string) (snowflakeColumn, bool) {
	configured = strings.TrimSpace(configured)
	if len(configured) >= 2 && configured[0] == '"' && configured[len(configured)-1] == '"' {
		configured = strings.ReplaceAll(configured[1:len(configured)-1], `""`, `"`)
		for _, column := range provider.columns {
			if column.name == configured {
				return column, true
			}
		}
		return snowflakeColumn{}, false
	}
	for _, column := range provider.columns {
		if strings.EqualFold(column.name, configured) {
			return column, true
		}
	}
	return snowflakeColumn{}, false
}

func (provider *SnowflakeProvider) uiColumns() []Column {
	return uiColumns(provider.columns)
}

func uiColumns(columns []snowflakeColumn) []Column {
	result := make([]Column, len(columns))
	for index, column := range columns {
		result[index] = column.ui
	}
	return result
}

func quoteSnowflakeIdentifier(value string) string {
	return `"` + strings.ReplaceAll(value, `"`, `""`) + `"`
}

func normalizeSnowflakeValue(value any) any {
	switch typed := value.(type) {
	case nil:
		return nil
	case []byte:
		return string(typed)
	case time.Time:
		return typed.Format(time.RFC3339Nano)
	default:
		return typed
	}
}

func snowflakeUIType(name, databaseType string) string {
	name = strings.ToLower(name)
	databaseType = strings.ToUpper(strings.TrimSpace(databaseType))
	if strings.Contains(name, "status") {
		return "status"
	}
	if strings.Contains(databaseType, "DATE") || strings.Contains(databaseType, "TIME") {
		return "date"
	}
	if isSnowflakeNumericType(databaseType) {
		return "number"
	}
	return "text"
}

func isSnowflakeNumericType(databaseType string) bool {
	databaseType = strings.ToUpper(strings.TrimSpace(databaseType))
	baseType := strings.TrimSpace(strings.SplitN(databaseType, "(", 2)[0])
	if fields := strings.Fields(baseType); len(fields) > 0 {
		baseType = fields[0]
	}
	switch baseType {
	case "FIXED", "REAL", "NUMBER", "NUMERIC", "DECIMAL", "INT", "INTEGER", "BIGINT", "SMALLINT", "FLOAT", "FLOAT4", "FLOAT8", "DOUBLE":
		return true
	default:
		return false
	}
}

func snowflakeUIFormat(databaseType string, scale int64, scaleKnown bool) string {
	if !isSnowflakeNumericType(databaseType) {
		return ""
	}
	baseType := strings.TrimSpace(strings.SplitN(strings.ToUpper(databaseType), "(", 2)[0])
	if fields := strings.Fields(baseType); len(fields) > 0 {
		baseType = fields[0]
	}
	if baseType == "REAL" || baseType == "FLOAT" || baseType == "FLOAT4" || baseType == "FLOAT8" || baseType == "DOUBLE" {
		return ""
	}
	if scaleKnown {
		if scale == 0 {
			return "plain"
		}
		return ""
	}
	switch baseType {
	case "INT", "INTEGER", "BIGINT", "SMALLINT":
		return "plain"
	default:
		return ""
	}
}

func normalizeSnowflakeDisplayValue(value any, format string) any {
	normalized := normalizeSnowflakeValue(value)
	if normalized != nil && format == "plain" {
		return fmt.Sprint(normalized)
	}
	return normalized
}

func snowflakeColumnWidth(name, databaseType string) int {
	width := max(120, min(260, 30+len(name)*9))
	if strings.Contains(databaseType, "TIME") {
		width = max(width, 190)
	}
	return width
}

func isSnowflakeSearchable(databaseType string) bool {
	for _, excluded := range []string{"BINARY", "OBJECT", "ARRAY", "GEOGRAPHY", "GEOMETRY"} {
		if strings.Contains(databaseType, excluded) {
			return false
		}
	}
	return true
}

func isSnowflakeSortable(databaseType string) bool {
	for _, excluded := range []string{"BINARY", "OBJECT", "ARRAY", "GEOGRAPHY", "GEOMETRY"} {
		if strings.Contains(databaseType, excluded) {
			return false
		}
	}
	return true
}

func (provider *SnowflakeProvider) cursorTieColumns(sortColumn snowflakeColumn) []snowflakeColumn {
	result := make([]snowflakeColumn, 0, len(provider.cursorColumns))
	for _, column := range provider.cursorColumns {
		if column.name != sortColumn.name {
			result = append(result, column)
		}
	}
	return result
}

func (provider *SnowflakeProvider) cursorColumnNames() []string {
	result := make([]string, len(provider.cursorColumns))
	for index, column := range provider.cursorColumns {
		result[index] = column.name
	}
	return result
}

func compositeRowID(values, columns []string) (string, error) {
	if len(values) == 0 || len(values) != len(columns) {
		return "", errors.New("seek pagination requires at least one stable key column")
	}
	for index, value := range values {
		if value == "" {
			return "", fmt.Errorf("cursor key column %q contains NULL or empty values; configure stable, non-null key columns", columns[index])
		}
	}
	encoded, err := json.Marshal(values)
	if err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(encoded), nil
}

func encodeSnowflakeCursor(value snowflakeCursor) string {
	encoded, _ := json.Marshal(value)
	return base64.RawURLEncoding.EncodeToString(encoded)
}

func decodeSnowflakeCursor(value string) (snowflakeCursor, error) {
	if value == "" {
		return snowflakeCursor{}, nil
	}
	decoded, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil || len(decoded) > 16*1024 {
		return snowflakeCursor{}, errors.New("invalid cursor")
	}
	var cursor snowflakeCursor
	if err := json.Unmarshal(decoded, &cursor); err != nil {
		return snowflakeCursor{}, errors.New("invalid cursor")
	}
	if cursor.Offset < 0 {
		return snowflakeCursor{}, errors.New("invalid cursor")
	}
	if len(cursor.TieValues) == 0 && cursor.TieValue != "" {
		cursor.TieValues = []string{cursor.TieValue}
	}
	for _, tieValue := range cursor.TieValues {
		if tieValue == "" {
			return snowflakeCursor{}, errors.New("invalid cursor")
		}
	}
	return cursor, nil
}

func buildSnowflakeCursorPredicate(sortSQL string, tieSQL []string, comparison string, cursor snowflakeCursor) (string, []any, error) {
	if cursor.SortValue == "" && !cursor.SortNull && len(cursor.TieValues) == 0 {
		return "1 = 1", nil, nil
	}
	if len(cursor.TieValues) != len(tieSQL) {
		return "", nil, errors.New("cursor does not match the configured dataset key")
	}
	tiePredicate, tieArgs := buildLexicographicPredicate(tieSQL, cursor.TieValues, comparison)
	if cursor.SortNull {
		if tiePredicate == "" {
			return "1 = 0", nil, nil
		}
		return fmt.Sprintf("(%s IS NULL AND %s)", sortSQL, tiePredicate), tieArgs, nil
	}
	if tiePredicate == "" {
		return fmt.Sprintf("(%s %s ? OR %s IS NULL)", sortSQL, comparison, sortSQL), []any{cursor.SortValue}, nil
	}
	args := []any{cursor.SortValue, cursor.SortValue}
	args = append(args, tieArgs...)
	return fmt.Sprintf("(%s %s ? OR (%s = ? AND %s) OR %s IS NULL)", sortSQL, comparison, sortSQL, tiePredicate, sortSQL), args, nil
}

func buildLexicographicPredicate(columns, values []string, comparison string) (string, []any) {
	if len(columns) == 0 {
		return "", nil
	}
	parts := make([]string, 0, len(columns))
	args := make([]any, 0, len(columns)*(len(columns)+1)/2)
	for index := range columns {
		conditions := make([]string, 0, index+1)
		for previous := 0; previous < index; previous++ {
			conditions = append(conditions, fmt.Sprintf("%s = ?", columns[previous]))
			args = append(args, values[previous])
		}
		conditions = append(conditions, fmt.Sprintf("%s %s ?", columns[index], comparison))
		args = append(args, values[index])
		parts = append(parts, "("+strings.Join(conditions, " AND ")+")")
	}
	if len(parts) == 1 {
		return parts[0], args
	}
	return "(" + strings.Join(parts, " OR ") + ")", args
}

func parseOptionalInt64(value string) (int64, error) {
	if strings.TrimSpace(value) == "" {
		return 0, nil
	}
	parsed, err := strconv.ParseInt(value, 10, 64)
	if err != nil || parsed < 0 {
		return 0, errors.New("must be a non-negative integer")
	}
	return parsed, nil
}

func positiveDuration(value string, fallback time.Duration, name string) (time.Duration, error) {
	if strings.TrimSpace(value) == "" {
		return fallback, nil
	}
	parsed, err := time.ParseDuration(value)
	if err != nil || parsed <= 0 {
		return 0, fmt.Errorf("%s must be a positive Go duration", name)
	}
	return parsed, nil
}
