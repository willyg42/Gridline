package snowflake

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

func snowflakeSourceMetadata(database, schema, source string) model.DataSource {
	parts := splitSnowflakeIdentifier(source)
	metadata := model.DataSource{Database: unquoteSnowflakeIdentifier(database), Schema: unquoteSnowflakeIdentifier(schema)}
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

// Sources lists the tables and views in the configured database.
func (provider *Provider) Sources(parent context.Context) ([]model.DataSource, error) {
	if unquoteSnowflakeIdentifier(provider.database) == "" {
		return nil, errors.New("choose a database to list its tables")
	}
	return provider.SourcesIn(parent, provider.database)
}

// Databases lists the databases a user may browse. A configured database
// restricts the list to itself so governed deployments cannot be widened.
func (provider *Provider) Databases(parent context.Context) ([]string, error) {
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

// sourceCatalogTTL is how long a database's table list is kept; a person can
// refresh it sooner from the table picker.
const sourceCatalogTTL = 10 * time.Minute

type cachedCatalog struct {
	sources []model.DataSource
	expires time.Time
}

// SourcesIn lists the tables and views in one database, caching the result.
func (provider *Provider) SourcesIn(parent context.Context, requested string) ([]model.DataSource, error) {
	database := unquoteSnowflakeIdentifier(requested)
	if configured := unquoteSnowflakeIdentifier(provider.database); configured != "" && !strings.EqualFold(configured, database) {
		return nil, errors.New("that database is outside this connection's scope")
	}
	if database == "" {
		return nil, errors.New("choose a database to list its tables")
	}
	provider.sourcesMu.Lock()
	defer provider.sourcesMu.Unlock()
	if cached, ok := provider.catalogs[database]; ok && time.Now().Before(cached.expires) && !model.FreshCatalog(parent) {
		return append([]model.DataSource(nil), cached.sources...), nil
	}
	query := fmt.Sprintf(`SELECT TABLE_CATALOG, TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, ROW_COUNT, LAST_ALTERED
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
	sources := make([]model.DataSource, 0)
	for rows.Next() {
		var source model.DataSource
		var rowCount sql.NullInt64
		var lastAltered sql.NullTime
		if err := rows.Scan(&source.Database, &source.Schema, &source.Table, &source.Type, &rowCount, &lastAltered); err != nil {
			return nil, fmt.Errorf("scan Snowflake source: %w", err)
		}
		if rowCount.Valid && source.Type != "VIEW" {
			source.RowCount = &rowCount.Int64
		}
		if lastAltered.Valid {
			source.LastAltered = lastAltered.Time.UTC().Format(time.RFC3339)
		}
		source.Identifier = qualifiedSourceIdentifier(source.Database, source.Schema, source.Table)
		sources = append(sources, source)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read Snowflake sources: %w", err)
	}
	if provider.catalogs == nil {
		provider.catalogs = make(map[string]cachedCatalog)
	}
	provider.catalogs[database] = cachedCatalog{sources: sources, expires: time.Now().Add(sourceCatalogTTL)}
	return append([]model.DataSource(nil), sources...), nil
}

func (provider *Provider) SourceColumns(parent context.Context, source string) ([]model.Column, error) {
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return nil, err
	}
	return scoped.uiColumns(), nil
}

// providerForSource is the provider for one source. When the request pins a
// time, it reads that source as of then.
func (provider *Provider) providerForSource(parent context.Context, source string) (*Provider, error) {
	scoped, err := provider.liveProviderForSource(parent, source)
	if err != nil {
		return nil, err
	}
	if at, ok := model.AsOfFrom(parent); ok {
		return scoped.asOfProvider(at), nil
	}
	return scoped, nil
}

func (provider *Provider) liveProviderForSource(parent context.Context, source string) (*Provider, error) {
	scoped, err := provider.wholeProviderForSource(parent, source)
	if err != nil {
		return nil, err
	}
	return provider.governed(scoped)
}

// wholeProviderForSource is the provider for one source with all its columns.
func (provider *Provider) wholeProviderForSource(parent context.Context, source string) (*Provider, error) {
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
	var selected model.DataSource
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
	scoped := &Provider{
		db: provider.db, source: selected.Identifier, sourceMetadata: selected,
		approximateRows: provider.approximateRows, warehouse: provider.warehouse, countMode: provider.countMode,
		countCoordinator: provider.countCoordinator, personCounts: provider.personCounts,
		database: provider.database, schema: provider.schema, cursorConfig: provider.cursorConfig, searchConfig: provider.searchConfig,
	}
	provider.inherit(scoped)
	if err := scoped.discoverSchema(parent, provider.cursorConfig, provider.searchConfig); err != nil {
		return nil, err
	}
	provider.scopedProviders[selected.Identifier] = scoped
	return scoped, nil
}

func (provider *Provider) discoverSchema(ctx context.Context, configuredCursor, configuredSearch string) error {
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
		precision, scale, scaleKnown := columnType.DecimalSize()
		length, lengthKnown := columnType.Length()
		provider.columns = append(provider.columns, snowflakeColumn{
			name: name, databaseType: databaseType,
			ui: model.Column{Key: name, Label: name, Type: snowflakeUIType(name, databaseType), Format: snowflakeUIFormat(databaseType, scale, scaleKnown), Width: snowflakeColumnWidth(name, databaseType), SourceType: snowflakeSourceType(databaseType, precision, scale, scaleKnown, length, lengthKnown)},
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

	provider.searchColumns = chooseSearchColumns(provider.columns, configuredSearch)
	return nil
}

// automaticSearchColumnLimit bounds how many columns "auto" searches, so a very
// wide table does not turn every keystroke into a scan of every column.
const automaticSearchColumnLimit = 8

// chooseSearchColumns resolves the search setting for one table: a
// comma-separated list of column names, "auto" for the table's own text columns
// (up to a bound), or empty to leave search off.
func chooseSearchColumns(columns []snowflakeColumn, configured string) []snowflakeColumn {
	configured = strings.TrimSpace(configured)
	var chosen []snowflakeColumn
	if strings.EqualFold(configured, "auto") {
		for _, column := range columns {
			if isSnowflakeTextType(column.databaseType) && len(chosen) < automaticSearchColumnLimit {
				chosen = append(chosen, column)
			}
		}
		return chosen
	}
	provider := &Provider{columns: columns}
	for _, name := range strings.Split(configured, ",") {
		if strings.TrimSpace(name) == "" {
			continue
		}
		column, found := provider.resolveColumn(name)
		if found && isSnowflakeSearchable(column.databaseType) {
			chosen = append(chosen, column)
		}
	}
	return chosen
}

// searchColumnsFor returns the columns one request searches: the columns it
// names (only text-like columns of this table, at most model.MaximumSearchColumns)
// or, when it names none, the table's default search columns. A request whose
// named columns cannot be searched matches nothing: the default ones may be
// restricted in the workbook, which is why it named others.
func (provider *Provider) searchColumnsFor(requested []string) []snowflakeColumn {
	if len(requested) == 0 || len(provider.searchColumns) == 0 {
		return provider.searchColumns
	}
	// Requests name columns by the keys the grid shows, which are the exact
	// column names.
	byKey := make(map[string]snowflakeColumn, len(provider.columns))
	for _, column := range provider.columns {
		byKey[column.ui.Key] = column
	}
	var chosen []snowflakeColumn
	seen := map[string]bool{}
	for _, name := range requested {
		column, found := byKey[name]
		if !found || !isSnowflakeSearchable(column.databaseType) || seen[column.name] {
			continue
		}
		seen[column.name] = true
		chosen = append(chosen, column)
		if len(chosen) == model.MaximumSearchColumns {
			break
		}
	}
	return chosen
}

func (provider *Provider) resolveColumn(configured string) (snowflakeColumn, bool) {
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

func (provider *Provider) uiColumns() []model.Column {
	return uiColumns(provider.columns)
}

func uiColumns(columns []snowflakeColumn) []model.Column {
	result := make([]model.Column, len(columns))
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
	if strings.TrimSpace(databaseType) == "DATE" {
		// The driver returns a DATE as a time at midnight; show the date alone.
		return "date"
	}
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

// normalizeSnowflakeDimensionValue is for values that label a group or bound a
// range (pivot rows, column statistics): a DATE column's time at midnight
// shows as the date alone, and everything else is as normalizeSnowflakeValue.
func normalizeSnowflakeDimensionValue(value any, format string) any {
	if day, ok := value.(time.Time); ok && format == "date" {
		return day.Format("2006-01-02")
	}
	return normalizeSnowflakeValue(value)
}

func normalizeSnowflakeDisplayValue(value any, format string) any {
	if day, ok := value.(time.Time); ok && format == "date" {
		return day.Format("2006-01-02")
	}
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

// isSnowflakeTextType reports whether a column holds text, whatever it is
// called (a column named "status" is still text to search).
func isSnowflakeTextType(databaseType string) bool {
	databaseType = strings.ToUpper(databaseType)
	return strings.Contains(databaseType, "TEXT") || strings.Contains(databaseType, "CHAR") || strings.Contains(databaseType, "STRING")
}

// snowflakeSourceType is a column's type as Snowflake declares it, as its own
// DESCRIBE TABLE names it: NUMBER(18,2), VARCHAR(16), DATE, TIMESTAMP_NTZ.
func snowflakeSourceType(databaseType string, precision, scale int64, decimalKnown bool, length int64, lengthKnown bool) string {
	switch databaseType {
	case "FIXED", "NUMBER", "DECIMAL", "NUMERIC":
		if decimalKnown && precision > 0 {
			return fmt.Sprintf("NUMBER(%d,%d)", precision, scale)
		}
		return "NUMBER"
	case "TEXT", "VARCHAR", "STRING":
		if lengthKnown && length > 0 {
			return fmt.Sprintf("VARCHAR(%d)", length)
		}
		return "VARCHAR"
	case "REAL", "FLOAT", "DOUBLE":
		return "FLOAT"
	}
	return databaseType
}
