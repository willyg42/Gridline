package snowflake

import (
	"context"
	"fmt"
	"strings"
	"time"
)

// maximumCatalogColumns bounds the column list read for one database; a search
// over a larger catalog covers the tables whose columns fit.
const maximumCatalogColumns = 50_000

type cachedColumnNames struct {
	names   map[string][]string
	expires time.Time
}

// ColumnNamesIn lists the column names of the tables and views in a database,
// keyed by table identifier, so a table can be found by the columns it has. The
// list is kept for the same time as the table list and read in one bounded query.
func (provider *Provider) ColumnNamesIn(parent context.Context, requested string) (map[string][]string, error) {
	database := unquoteSnowflakeIdentifier(requested)
	if configured := unquoteSnowflakeIdentifier(provider.database); configured != "" && !strings.EqualFold(configured, database) {
		return nil, fmt.Errorf("that database is outside this connection's scope")
	}
	provider.columnsMu.Lock()
	defer provider.columnsMu.Unlock()
	if cached, ok := provider.columnCatalogs[database]; ok && time.Now().Before(cached.expires) {
		return cached.names, nil
	}
	query := fmt.Sprintf(`SELECT TABLE_CATALOG, TABLE_SCHEMA, TABLE_NAME, COLUMN_NAME
FROM %s.INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA <> 'INFORMATION_SCHEMA'`, quoteSnowflakeIdentifier(database))
	args := make([]any, 0, 1)
	if provider.schema != "" && strings.EqualFold(unquoteSnowflakeIdentifier(provider.database), database) {
		query += " AND TABLE_SCHEMA = ?"
		args = append(args, unquoteSnowflakeIdentifier(provider.schema))
	}
	query += fmt.Sprintf(" ORDER BY TABLE_SCHEMA, TABLE_NAME, ORDINAL_POSITION LIMIT %d", maximumCatalogColumns)
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	rows, err := provider.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list Snowflake columns: %w", err)
	}
	defer rows.Close()
	names := make(map[string][]string)
	for rows.Next() {
		var catalog, schema, table, column string
		if err := rows.Scan(&catalog, &schema, &table, &column); err != nil {
			return nil, fmt.Errorf("scan Snowflake column: %w", err)
		}
		identifier := qualifiedSourceIdentifier(catalog, schema, table)
		names[identifier] = append(names[identifier], column)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read Snowflake columns: %w", err)
	}
	if provider.columnCatalogs == nil {
		provider.columnCatalogs = make(map[string]cachedColumnNames)
	}
	provider.columnCatalogs[database] = cachedColumnNames{names: names, expires: time.Now().Add(sourceCatalogTTL)}
	return names, nil
}
