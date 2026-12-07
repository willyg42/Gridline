package main

import (
	"bytes"
	"context"
	"crypto/rsa"
	"crypto/x509"
	"database/sql"
	"encoding/pem"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"
	"github.com/youmark/pkcs8"
)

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
