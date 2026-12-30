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
// A table keyed by more than one column (location, item and week) is matched
// on each, as further pairs of a value and its key column:
//
//	=LOOKUP([Location], "DB.PLAN.FORECAST", "LOCATION", "UNITS", [Item], "ITEM")
//
// It compiles to a correlated scalar subquery over the lookup table, so it works
// anywhere a calculated column does (projection, filter, sort) without changing
// the shape of any query. Because a join would multiply rows when the key is not
// unique, the lookup table is checked first: a key that repeats is refused, with
// an example, rather than guessed at. The lookup table must be in the catalog
// the signed-in user can see, and is read as it is now, not as of any pinned time.

const lookupUsage = `LOOKUP expects LOOKUP(value, "DATABASE.SCHEMA.TABLE", "key column", "return column"), and for each further key a value and its "key column", with the table and columns written as quoted text`

// maximumLookupKeys is how many key columns one lookup matches on.
const maximumLookupKeys = 4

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
	// more are the further key columns of a table keyed by several.
	more []snowflakeColumn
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
func (provider *Provider) lookupDetails(source string, keyColumns []string, returnColumn string) (lookupInfo, error) {
	if provider.lookupInfoFor != nil {
		return provider.lookupInfoFor(source, keyColumns, returnColumn)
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
	var keys []snowflakeColumn
	for _, keyColumn := range keyColumns {
		key, found := table.resolveColumn(keyColumn)
		if !found {
			return lookupInfo{}, fmt.Errorf("the lookup table %s has no column %q", table.source, keyColumn)
		}
		for _, earlier := range keys {
			if earlier.name == key.name {
				return lookupInfo{}, fmt.Errorf("the key column %q is named twice", keyColumn)
			}
		}
		keys = append(keys, key)
	}
	returned, found := table.resolveColumn(returnColumn)
	if !found {
		return lookupInfo{}, fmt.Errorf("the lookup table %s has no column %q", table.source, returnColumn)
	}
	if returned.databaseType == "BOOLEAN" {
		return lookupInfo{}, fmt.Errorf("the column %q is true or false, which a lookup cannot return", returnColumn)
	}
	if err := provider.checkLookupKey(ctx, table, keys); err != nil {
		return lookupInfo{}, err
	}
	return lookupInfo{identifier: table.source, key: keys[0], returned: returned, more: keys[1:]}, nil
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
		return provider.governed(entry.table)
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
	// Its own lock is held until here, and governed takes only the table's.
	return provider.governed(table)
}

// checkLookupKey refuses a lookup whose key (all its columns together) is not
// unique, or whose table is too large to be a reference table. The answer is
// kept with the table.
func (provider *Provider) checkLookupKey(ctx context.Context, table *Provider, keys []snowflakeColumn) error {
	cacheKey := lookupCacheKey{db: provider.db, identifier: strings.ToUpper(table.sourceMetadata.Identifier)}
	names := make([]string, len(keys))
	quoted := make([]string, len(keys))
	present := make([]string, len(keys))
	labels := make([]string, len(keys))
	for at, key := range keys {
		names[at] = key.name
		quoted[at] = quoteSnowflakeIdentifier(key.name)
		present[at] = quoted[at] + " IS NOT NULL"
		labels[at] = fmt.Sprintf("%q", key.ui.Label)
	}
	checkedAs := strings.Join(names, "\x00")
	lookupTables.Lock()
	entry := lookupTables.entries[cacheKey]
	if entry != nil {
		if verdict, done := entry.checked[checkedAs]; done {
			lookupTables.Unlock()
			if verdict != "" {
				return errors.New(verdict)
			}
			return nil
		}
	}
	lookupTables.Unlock()
	identifier := strings.Join(quoted, ", ")
	var rows, keyed, distinct int64
	// One key keeps its plain count; several count the rows that have every
	// key, as COUNT(DISTINCT a, b) counts only those.
	query := fmt.Sprintf("SELECT COUNT(*), COUNT(%[1]s), COUNT(DISTINCT %[1]s) FROM %[2]s", identifier, table.source)
	if len(keys) > 1 {
		query = fmt.Sprintf("SELECT COUNT(*), COUNT_IF(%[3]s), COUNT(DISTINCT %[1]s) FROM %[2]s", identifier, table.source, strings.Join(present, " AND "))
	}
	if err := table.db.QueryRowContext(ctx, query).Scan(&rows, &keyed, &distinct); err != nil {
		return fmt.Errorf("check the lookup key: %w", err)
	}
	verdict := ""
	switch {
	case rows > maximumLookupRows:
		verdict = fmt.Sprintf("the lookup table %s has %d rows; a lookup table should be a reference table of at most %d rows", table.sourceMetadata.Identifier, rows, maximumLookupRows)
	case keyed != distinct && len(keys) == 1:
		verdict = fmt.Sprintf("the lookup column %s is not unique in %s: %d of its %d keys repeat, so a lookup could return the wrong row", labels[0], table.sourceMetadata.Identifier, keyed-distinct, keyed)
		var example any
		repeated := fmt.Sprintf("SELECT %[1]s FROM %[2]s WHERE %[1]s IS NOT NULL GROUP BY %[1]s HAVING COUNT(*) > 1 LIMIT 1", identifier, table.source)
		if table.db.QueryRowContext(ctx, repeated).Scan(&example) == nil && example != nil {
			verdict += fmt.Sprintf(" (for example %v)", example)
		}
	case keyed != distinct:
		verdict = fmt.Sprintf("the lookup columns %s together are not unique in %s: %d of its %d keys repeat, so a lookup could return the wrong row", strings.Join(labels, " and "), table.sourceMetadata.Identifier, keyed-distinct, keyed)
		var example string
		texts := make([]string, len(quoted))
		for at, column := range quoted {
			texts[at] = "COALESCE(TO_VARCHAR(" + column + "), '')"
		}
		repeated := fmt.Sprintf("SELECT %[1]s FROM %[2]s WHERE %[3]s GROUP BY %[4]s HAVING COUNT(*) > 1 LIMIT 1", strings.Join(texts, " || ' / ' || "), table.source, strings.Join(present, " AND "), identifier)
		if table.db.QueryRowContext(ctx, repeated).Scan(&example) == nil && example != "" {
			verdict += fmt.Sprintf(" (for example %s)", example)
		}
	}
	lookupTables.Lock()
	if entry = lookupTables.entries[cacheKey]; entry != nil {
		entry.checked[checkedAs] = verdict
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
// With several keys (more), each local value matches its own key column, all
// together; locals holds one value for each key, in order.
func lookupSQL(info lookupInfo, locals ...sqlExpression) sqlExpression {
	value := quoteSnowflakeIdentifier("__lookup_value")
	keys := append([]snowflakeColumn{info.key}, info.more...)
	var selected, matches []string
	var args []any
	for at, column := range keys {
		if at >= len(locals) {
			break
		}
		name := "__lookup_key"
		if at > 0 {
			name = fmt.Sprintf("__lookup_key_%d", at+1)
		}
		key := quoteSnowflakeIdentifier(name)
		local := locals[at]
		selected = append(selected, fmt.Sprintf("%s AS %s", quoteSnowflakeIdentifier(column.name), key))
		switch column.ui.Type {
		case "number", "currency", "percent":
			matches = append(matches, fmt.Sprintf("TO_DOUBLE(%s) = TRY_TO_DOUBLE(TO_VARCHAR(%s))", key, local.SQL))
		case "date":
			matches = append(matches, fmt.Sprintf("TO_DATE(%s) = TRY_TO_DATE(TO_VARCHAR(%s))", key, local.SQL))
		default:
			matches = append(matches, fmt.Sprintf("TO_VARCHAR(%s) = TO_VARCHAR(%s)", key, local.SQL))
		}
		args = append(args, local.Args...)
	}
	return sqlExpression{
		SQL: fmt.Sprintf("(SELECT MAX(%s) FROM (SELECT %s, %s AS %s FROM %s) WHERE %s)",
			value, strings.Join(selected, ", "), quoteSnowflakeIdentifier(info.returned.name), value, info.identifier, strings.Join(matches, " AND ")),
		Args: args,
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
	// The value, table, key and return column, then a value and key column for
	// each further key.
	count := len(node.Children)
	if count < 4 || count%2 != 0 || (count-4)/2+1 > maximumLookupKeys {
		return errors.New(lookupUsage)
	}
	quoted := []*formula.Node{node.Children[1], node.Children[2], node.Children[3]}
	valueNodes := []*formula.Node{node.Children[0]}
	keyColumns := []string{node.Children[2].Value}
	for at := 4; at < count; at += 2 {
		valueNodes = append(valueNodes, node.Children[at])
		quoted = append(quoted, node.Children[at+1])
		keyColumns = append(keyColumns, node.Children[at+1].Value)
	}
	for _, argument := range quoted {
		if argument.Kind != "string" || strings.TrimSpace(argument.Value) == "" {
			return errors.New(lookupUsage)
		}
	}
	locals := make([]sqlExpression, len(valueNodes))
	for at, valueNode := range valueNodes {
		local, err := compileFormulaNode(valueNode, resolveReference)
		if err != nil {
			return err
		}
		locals[at] = local
	}
	info, err := provider.lookupDetails(node.Children[1].Value, keyColumns, node.Children[3].Value)
	if err != nil {
		return err
	}
	compiled := lookupSQL(info, locals...)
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
	if formula.UsesWholeColumns(node) {
		if node, err = provider.replaceWholeColumns(node); err != nil {
			return sqlExpression{}, err
		}
	}
	return compileFormulaNode(node, resolveReference)
}
