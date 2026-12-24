package snowflake

import (
	"context"
	"errors"
	"fmt"
	"github.com/willyg42/gridline/internal/formula"
	"strings"
	"sync"
	"time"
)

// A lookup column brings one column of a second table into a calculated column,
// matching an exact key:
//
//	=LOOKUP([Region], "DB.SCHEMA.REGIONS", "REGION_CODE", "MANAGER")
//
// It compiles to a correlated scalar subquery over the lookup table, so it works
// anywhere a calculated column does (projection, filter, sort) without changing
// the shape of any query. Because a join would multiply rows when the key is not
// unique, the lookup table is checked first: a key that repeats is refused, with
// an example, rather than guessed at. The lookup table must be in the catalog
// the signed-in user can see, and is read as it is now, not as of any pinned time.

const lookupUsage = `LOOKUP expects LOOKUP(value, "DATABASE.SCHEMA.TABLE", "key column", "return column"), with the table and columns written as quoted text`

// maximumLookupRows bounds a lookup table: it is meant to be a reference table.
const maximumLookupRows = 10_000_000

// lookupTimeout bounds the metadata and key-uniqueness queries a lookup runs.
const lookupTimeout = 90 * time.Second

// lookupLifetime is how long a lookup table's columns and key check are reused.
const lookupLifetime = 10 * time.Minute

// lookupInfo is what a lookup needs to know about its table once it is checked.
type lookupInfo struct {
	identifier string
	key        snowflakeColumn
	returned   snowflakeColumn
}

type lookupEntry struct {
	loaded  time.Time
	table   *Provider
	checked map[string]string
}

type lookupCacheKey struct {
	db         any
	identifier string
}

var lookupTables = struct {
	sync.Mutex
	entries map[lookupCacheKey]*lookupEntry
}{entries: map[lookupCacheKey]*lookupEntry{}}

// lookupInfoFor resolves and checks a lookup table. It is a variable on the
// provider so tests can supply a table without a warehouse.
func (provider *Provider) lookupDetails(source, keyColumn, returnColumn string) (lookupInfo, error) {
	if provider.lookupInfoFor != nil {
		return provider.lookupInfoFor(source, keyColumn, returnColumn)
	}
	ctx, cancel := context.WithTimeout(context.Background(), lookupTimeout)
	defer cancel()
	parts := splitSnowflakeIdentifier(strings.TrimSpace(source))
	if len(parts) != 3 {
		return lookupInfo{}, fmt.Errorf("write the lookup table as DATABASE.SCHEMA.TABLE, not %q", source)
	}
	table, err := provider.lookupTable(ctx, parts)
	if err != nil {
		return lookupInfo{}, err
	}
	key, found := table.resolveColumn(keyColumn)
	if !found {
		return lookupInfo{}, fmt.Errorf("the lookup table %s has no column %q", table.source, keyColumn)
	}
	returned, found := table.resolveColumn(returnColumn)
	if !found {
		return lookupInfo{}, fmt.Errorf("the lookup table %s has no column %q", table.source, returnColumn)
	}
	if returned.databaseType == "BOOLEAN" {
		return lookupInfo{}, fmt.Errorf("the column %q is true or false, which a lookup cannot return", returnColumn)
	}
	if err := provider.checkLookupKey(ctx, table, key); err != nil {
		return lookupInfo{}, err
	}
	return lookupInfo{identifier: table.source, key: key, returned: returned}, nil
}

// lookupTable finds the lookup table in the catalog this connection can see and
// reads its columns, keeping the result for a few minutes.
func (provider *Provider) lookupTable(ctx context.Context, parts []string) (*Provider, error) {
	wanted := strings.ToUpper(strings.Join(parts, "."))
	cacheKey := lookupCacheKey{db: provider.db, identifier: wanted}
	lookupTables.Lock()
	entry := lookupTables.entries[cacheKey]
	if entry != nil && time.Since(entry.loaded) < lookupLifetime {
		lookupTables.Unlock()
		return entry.table, nil
	}
	lookupTables.Unlock()
	sources, err := provider.SourcesIn(ctx, strings.Trim(parts[0], `"`))
	if err != nil {
		return nil, fmt.Errorf("find the lookup table: %w", err)
	}
	var found bool
	table := &Provider{db: provider.db}
	for _, candidate := range sources {
		if strings.EqualFold(candidate.Identifier, wanted) || strings.EqualFold(strings.ReplaceAll(candidate.Identifier, `"`, ""), strings.ReplaceAll(wanted, `"`, "")) {
			table.source, table.sourceMetadata, found = candidate.Identifier, candidate, true
			break
		}
	}
	if !found {
		return nil, fmt.Errorf("the lookup table %s is not in the tables you can read", strings.Join(parts, "."))
	}
	if err := table.discoverSchema(ctx, "", ""); err != nil {
		return nil, err
	}
	lookupTables.Lock()
	defer lookupTables.Unlock()
	if len(lookupTables.entries) > 200 {
		lookupTables.entries = map[lookupCacheKey]*lookupEntry{}
	}
	made := &lookupEntry{loaded: time.Now(), table: table, checked: map[string]string{}}
	lookupTables.entries[cacheKey] = made
	// The key check finds the table by the name the catalog gives it.
	lookupTables.entries[lookupCacheKey{db: provider.db, identifier: strings.ToUpper(table.sourceMetadata.Identifier)}] = made
	return table, nil
}

// checkLookupKey refuses a lookup whose key is not unique, or whose table is too
// large to be a reference table. The answer is kept with the table.
func (provider *Provider) checkLookupKey(ctx context.Context, table *Provider, key snowflakeColumn) error {
	cacheKey := lookupCacheKey{db: provider.db, identifier: strings.ToUpper(table.sourceMetadata.Identifier)}
	lookupTables.Lock()
	entry := lookupTables.entries[cacheKey]
	if entry != nil {
		if verdict, done := entry.checked[key.name]; done {
			lookupTables.Unlock()
			if verdict != "" {
				return errors.New(verdict)
			}
			return nil
		}
	}
	lookupTables.Unlock()
	identifier := quoteSnowflakeIdentifier(key.name)
	var rows, keys, distinct int64
	query := fmt.Sprintf("SELECT COUNT(*), COUNT(%[1]s), COUNT(DISTINCT %[1]s) FROM %[2]s", identifier, table.source)
	if err := table.db.QueryRowContext(ctx, query).Scan(&rows, &keys, &distinct); err != nil {
		return fmt.Errorf("check the lookup key: %w", err)
	}
	verdict := ""
	switch {
	case rows > maximumLookupRows:
		verdict = fmt.Sprintf("the lookup table %s has %d rows; a lookup table should be a reference table of at most %d rows", table.sourceMetadata.Identifier, rows, maximumLookupRows)
	case keys != distinct:
		verdict = fmt.Sprintf("the lookup column %q is not unique in %s: %d of its %d keys repeat, so a lookup could return the wrong row", key.ui.Label, table.sourceMetadata.Identifier, keys-distinct, keys)
		var example any
		repeated := fmt.Sprintf("SELECT %[1]s FROM %[2]s WHERE %[1]s IS NOT NULL GROUP BY %[1]s HAVING COUNT(*) > 1 LIMIT 1", identifier, table.source)
		if table.db.QueryRowContext(ctx, repeated).Scan(&example) == nil && example != nil {
			verdict += fmt.Sprintf(" (for example %v)", example)
		}
	}
	lookupTables.Lock()
	if entry = lookupTables.entries[cacheKey]; entry != nil {
		entry.checked[key.name] = verdict
	}
	lookupTables.Unlock()
	if verdict != "" {
		return errors.New(verdict)
	}
	return nil
}

// lookupSQL is the correlated subquery that returns the lookup table's column for
// the row whose key equals the local value. With a unique key MAX is the one value.
//
// The lookup table's columns are renamed inside the subquery. The local value is
// written with the source's own column names, and a lookup table often has a
// column of the same name (a table looked up in itself, or a shared key name),
// which would otherwise be read as the lookup table's column and match every row.
func lookupSQL(info lookupInfo, local sqlExpression) sqlExpression {
	key := quoteSnowflakeIdentifier("__lookup_key")
	value := quoteSnowflakeIdentifier("__lookup_value")
	var match string
	switch info.key.ui.Type {
	case "number", "currency", "percent":
		match = fmt.Sprintf("TO_DOUBLE(%s) = TRY_TO_DOUBLE(TO_VARCHAR(%s))", key, local.SQL)
	case "date":
		match = fmt.Sprintf("TO_DATE(%s) = TRY_TO_DATE(TO_VARCHAR(%s))", key, local.SQL)
	default:
		match = fmt.Sprintf("TO_VARCHAR(%s) = TO_VARCHAR(%s)", key, local.SQL)
	}
	return sqlExpression{
		SQL: fmt.Sprintf("(SELECT MAX(%s) FROM (SELECT %s AS %s, %s AS %s FROM %s) WHERE %s)",
			value, quoteSnowflakeIdentifier(info.key.name), key, quoteSnowflakeIdentifier(info.returned.name), value, info.identifier, match),
		Args: append([]any(nil), local.Args...),
	}
}

// rewriteLookups replaces each LOOKUP call in a parsed formula with its compiled
// subquery, so the rest of the compiler sees an ordinary expression.
func (provider *Provider) rewriteLookups(node *formula.Node, resolveReference func(string) (sqlExpression, error)) error {
	for _, child := range node.Children {
		if err := provider.rewriteLookups(child, resolveReference); err != nil {
			return err
		}
	}
	if node.Kind != "function" || node.Value != "LOOKUP" {
		return nil
	}
	if len(node.Children) != 4 {
		return errors.New(lookupUsage)
	}
	for _, argument := range node.Children[1:] {
		if argument.Kind != "string" || strings.TrimSpace(argument.Value) == "" {
			return errors.New(lookupUsage)
		}
	}
	local, err := compileFormulaNode(node.Children[0], resolveReference)
	if err != nil {
		return err
	}
	info, err := provider.lookupDetails(node.Children[1].Value, node.Children[2].Value, node.Children[3].Value)
	if err != nil {
		return err
	}
	compiled := lookupSQL(info, local)
	*node = formula.Node{Kind: "raw", Raw: &compiled}
	return nil
}

// compileFormulaWithLookups compiles a calculated column's formula, resolving
// any lookups it contains first: LOOKUP into another table, and the values of
// the sheet ranges it reads, sent with it.
func (provider *Provider) compileFormulaWithLookups(expression string, ranges map[string][]any, resolveReference func(string) (sqlExpression, error)) (sqlExpression, error) {
	node, err := formula.Parse(expression)
	if err != nil {
		return sqlExpression{}, err
	}
	if err := formula.BindRanges(node, ranges); err != nil {
		return sqlExpression{}, err
	}
	if err := provider.rewriteLookups(node, resolveReference); err != nil {
		return sqlExpression{}, err
	}
	return compileFormulaNode(node, resolveReference)
}
