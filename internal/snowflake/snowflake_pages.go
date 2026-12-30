package snowflake

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"

	"github.com/willyg42/gridline/internal/model"
)

type offsetQueryPlan struct {
	SQL          string
	Args         []any
	Projections  []queryProjection
	Calculations []compiledCalculation
	Cursor       snowflakeCursor
	// The parts of SQL, for statements that reuse the same rows (staged exports).
	selectSQL      string
	projectionArgs []any
	whereSQL       string // FROM, WHERE and ORDER BY
	whereArgs      []any
	// windowOrder is the ORDER BY as expressions rather than aliases, usable in
	// a window function; empty when the rows have no order.
	windowOrder string
	windowArgs  []any
	// For reading a deep page from the other end of the sort: the rows' FROM and
	// WHERE without an ORDER BY, a count of them, and the ORDER BY terms.
	baseSQL    string
	countSQL   string
	orderTerms []string
	// orderArgs are the values bound in the ORDER BY of whereSQL and
	// orderTerms: those of custom sort orders.
	orderArgs []any
}

type snowflakeCursor struct {
	SortValue string   `json:"sortValue"`
	TieValues []string `json:"tieValues"`
	TieValue  string   `json:"tieValue,omitempty"`
	SortNull  bool     `json:"sortNull,omitempty"`
	Offset    int64    `json:"offset,omitempty"`
}

func (provider *Provider) Query(parent context.Context, spec model.QuerySpec) (model.QueryPage, error) {
	scoped, spec, err := provider.providerForSpec(parent, spec)
	if err != nil {
		return model.QueryPage{}, err
	}
	return scoped.queryCurrent(parent, spec)
}

func (provider *Provider) QueryAt(parent context.Context, spec model.QuerySpec, offset int64) (model.QueryPage, error) {
	scoped, spec, err := provider.providerForSpec(parent, spec)
	if err != nil {
		return model.QueryPage{}, err
	}
	return scoped.queryAtCurrent(parent, spec, offset)
}

// queryAtCurrent is QueryAt on a provider already scoped to the definition's
// source, as the questions that read rows onward (find, data edges) need: a
// unique-rows provider cannot be found again by source name.
func (provider *Provider) queryAtCurrent(parent context.Context, spec model.QuerySpec, offset int64) (model.QueryPage, error) {
	spec = provider.inKeyOrder(spec)
	spec.Cursor = encodeSnowflakeCursor(snowflakeCursor{Offset: offset})
	page, err := provider.queryOffsetCurrent(parent, spec)
	if err != nil {
		return model.QueryPage{}, err
	}
	page.CurrentCursor = spec.Cursor
	page.StartRow = offset + 1
	return page, nil
}

// inKeyOrder sorts an unsorted definition by the configured key, when there is
// one: the order its pages are in.
func (provider *Provider) inKeyOrder(spec model.QuerySpec) model.QuerySpec {
	if spec.Sort == "" && len(provider.cursorColumns) > 0 {
		spec.Sort = provider.cursorColumns[0].name
	}
	return spec
}

// rowOrderSQL is the order a definition's offset pages are read in, ties
// settled, as expressions, for a statement that must cover the very rows a
// page would show; "" when nothing fixes that order. Its values are
// plan.windowArgs. The definition is one inKeyOrder has been over.
func (provider *Provider) rowOrderSQL(plan offsetQueryPlan, spec model.QuerySpec) string {
	terms := provider.stableTieTerms(spec)
	if plan.windowOrder != "" {
		terms = append([]string{plan.windowOrder}, terms...)
	}
	return strings.Join(terms, ", ")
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
func (provider *Provider) buildSeekQueryPlan(spec model.QuerySpec) (seekQueryPlan, error) {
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
	searchSQL := searchPredicateSQL(provider.searchColumnsFor(spec.SearchColumns))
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
	args := append(cursorArgs, searchArgs(spec.Search, len(provider.searchColumnsFor(spec.SearchColumns)))...)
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

func (provider *Provider) queryCurrent(parent context.Context, spec model.QuerySpec) (model.QueryPage, error) {
	if spec.Search != "" && len(provider.searchColumns) == 0 {
		return model.QueryPage{}, model.ErrSearchDisabled
	}
	if len(provider.cursorColumns) == 0 || len(spec.CalculatedColumns) > 0 || len(spec.ThenBy) > 0 || len(spec.SortOrders) > 0 {
		// Unsorted rows are in the key's order here too, as seek pages and jumps read them.
		return provider.queryOffsetCurrent(parent, provider.inKeyOrder(spec))
	}
	plan, err := provider.buildSeekQueryPlan(spec)
	if err != nil {
		return model.QueryPage{}, err
	}

	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	started := time.Now()
	rows, err := provider.db.QueryContext(ctx, plan.SQL, plan.Args...)
	if err != nil {
		return model.QueryPage{}, fmt.Errorf("query Snowflake: %w", err)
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
			return model.QueryPage{}, err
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
			return model.QueryPage{}, err
		}
		if err := trackStableRowID(seenRowIDs, rowID, cursorNamesText); err != nil {
			return model.QueryPage{}, err
		}
		scanned = append(scanned, scannedRow{values: row, rowID: rowID, cursor: rowCursor})
	}
	if err := rows.Err(); err != nil {
		return model.QueryPage{}, fmt.Errorf("read Snowflake rows: %w", err)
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
	page := model.QueryPage{
		Columns: uiColumns(plan.Selected), AvailableColumns: provider.uiColumns(), Rows: result, RowIDs: rowIDs, ApproximateRows: provider.approximateRows,
		Source:  provider.sourceMetadata,
		QueryID: receivedQueryID(queryIDs), SQL: displaySQL(plan.SQL, plan.Args), ElapsedMS: time.Since(started).Milliseconds(), Warehouse: provider.warehouse,
		CountMode: provider.countMode, SupportsWarehouseFormulas: true, UniqueKey: provider.uniqueKey(spec), DefaultSearchColumns: provider.defaultSearchColumns(),
	}
	if hasMore && len(scanned) > 0 {
		page.NextCursor = encodeSnowflakeCursor(scanned[len(scanned)-1].cursor)
	}
	return page, nil
}

// defaultSearchColumns are the columns a search reads when it names none, by
// the grid's column keys.
func (provider *Provider) defaultSearchColumns() []string {
	keys := make([]string, len(provider.searchColumns))
	for index, column := range provider.searchColumns {
		keys[index] = column.ui.Key
	}
	return keys
}

// uniqueKey is the key the operator verified for seek paging, by the grid's
// column keys, for a page of the table's own rows; a grouped (unique rows)
// page has none, as its rows are combinations.
func (provider *Provider) uniqueKey(spec model.QuerySpec) []string {
	if spec.Unique || provider.grouped || len(provider.cursorColumns) == 0 {
		return nil
	}
	keys := make([]string, len(provider.cursorColumns))
	for index, column := range provider.cursorColumns {
		keys[index] = column.ui.Key
	}
	return keys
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
func (provider *Provider) queryOffsetCurrent(parent context.Context, spec model.QuerySpec) (model.QueryPage, error) {
	plan, err := provider.buildOffsetQueryPlan(spec)
	if err != nil {
		return model.QueryPage{}, err
	}

	plan.SQL = provider.stablePageSQL(plan.SQL, spec)

	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	started := time.Now()
	statement, arguments := plan.SQL, plan.Args
	// The count runs before the query-ID channel is attached: the driver closes
	// that channel after the first statement, and a second one would panic.
	// A sorted session reads its deep pages from one saved, numbered result.
	savedKey, savedID, fromSaved := provider.savedResultFor(ctx, plan, spec)
	var reversed reversedPage
	readFromEnd := false
	switch {
	case fromSaved:
		statement, arguments = savedPageQuery(savedID, plan.Cursor.Offset, spec.Limit), nil
	default:
		reversed, readFromEnd = provider.planReversedPage(ctx, plan, spec)
		if readFromEnd {
			statement, arguments = reversed.SQL, reversed.Args
		}
	}
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	rows, err := provider.db.QueryContext(ctx, statement, arguments...)
	if err != nil && fromSaved {
		// The saved result could not be read (it may have expired): forget it
		// and read the page the ordinary way.
		provider.dropSavedResult(savedKey)
		return provider.queryOffsetCurrent(withoutSavedResult(parent), spec)
	}
	if err != nil {
		return model.QueryPage{}, fmt.Errorf("query Snowflake: %w", err)
	}
	defer rows.Close()
	result := make([]map[string]any, 0, spec.Limit+1)
	rowIDs := make([]string, 0, spec.Limit+1)
	for rows.Next() {
		values, err := scanRowValues(rows, len(plan.Projections))
		if err != nil {
			return model.QueryPage{}, err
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
		return model.QueryPage{}, fmt.Errorf("read Snowflake rows: %w", err)
	}
	hasMore := len(result) > spec.Limit
	if hasMore {
		result = result[:spec.Limit]
		rowIDs = rowIDs[:spec.Limit]
	}
	if readFromEnd {
		// The rows came from the far end of the sort, last row first.
		for left, right := 0, len(result)-1; left < right; left, right = left+1, right-1 {
			result[left], result[right] = result[right], result[left]
		}
		for index := range rowIDs {
			rowIDs[index] = fmt.Sprintf("offset:%d", plan.Cursor.Offset+int64(index))
		}
		hasMore = reversed.HasMore
	}
	queryID := receivedQueryID(queryIDs)
	returnedColumns := make([]model.Column, 0, len(plan.Projections))
	for _, projection := range plan.Projections {
		if projection.returned {
			returnedColumns = append(returnedColumns, projection.column)
		}
	}
	availableColumns := append(provider.uiColumns(), calculatedUIColumns(plan.Calculations)...)
	if provider.grouped {
		// The table's own columns, not the grouping's, which the count is not one of.
		availableColumns = provider.available
	}
	page := model.QueryPage{
		Columns: returnedColumns, AvailableColumns: availableColumns, Rows: result, RowIDs: rowIDs, ApproximateRows: provider.approximateRows,
		Source: provider.sourceMetadata, QueryID: queryID, SQL: displaySQL(statement, arguments), ElapsedMS: time.Since(started).Milliseconds(), Warehouse: provider.warehouse,
		CountMode: provider.countMode, SupportsWarehouseFormulas: true, UniqueKey: provider.uniqueKey(spec), DefaultSearchColumns: provider.defaultSearchColumns(),
		UnfixedOrder: provider.rowOrderSQL(plan, spec) == "",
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

func (provider *Provider) buildOffsetQueryPlan(spec model.QuerySpec) (offsetQueryPlan, error) {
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
	searchSQL := searchPredicateSQL(provider.searchColumnsFor(spec.SearchColumns))
	orderSQL, windowOrder := "", ""
	var windowArgs, orderArgs []any
	var orderTerms []string
	if spec.Sort != "" {
		sortKeys := append([]model.SortKey{{Column: spec.Sort, Direction: spec.Direction}}, spec.ThenBy...)
		var orderParts, windowParts []string
		for _, key := range sortKeys {
			sortSQL, sortExpression := "", ""
			var expressionArgs []any
			if calculation, found := calculationLookup[strings.ToLower(key.Column)]; found {
				sortSQL = quoteSnowflakeIdentifier(calculation.spec.Key)
				sortExpression = "(" + calculation.expression.SQL + ")"
				expressionArgs = calculation.expression.Args
				projections = appendProjectionIfMissing(projections, queryProjection{
					key: calculation.spec.Key, sql: calculation.expression.SQL + " AS " + quoteSnowflakeIdentifier(calculation.spec.Key),
					args: calculation.expression.Args, column: calculation.column,
				})
			} else {
				sortColumn, found := provider.resolveColumn(key.Column)
				if !found || !isSnowflakeSortable(sortColumn.databaseType) {
					return offsetQueryPlan{}, fmt.Errorf("column %q cannot be sorted", key.Column)
				}
				sortSQL = quoteSnowflakeIdentifier(sortColumn.name)
				sortExpression = sortSQL
			}
			direction := "ASC"
			if key.Direction == "desc" {
				direction = "DESC"
			}
			if order, found := model.FindOrder(spec.SortOrders, key.Column); found && len(order) > 0 {
				rankSQL, rankArgs := customOrderSQL(sortSQL, order, key.Direction == "desc")
				orderParts = append(orderParts, rankSQL+" ASC NULLS LAST")
				orderArgs = append(orderArgs, rankArgs...)
				rankSQL, rankArgs = customOrderSQL(sortExpression, order, key.Direction == "desc")
				windowParts = append(windowParts, rankSQL+" ASC NULLS LAST")
				windowArgs = append(append(windowArgs, expressionArgs...), rankArgs...)
			}
			windowArgs = append(windowArgs, expressionArgs...)
			orderParts = append(orderParts, fmt.Sprintf("%s %s NULLS LAST", sortSQL, direction))
			windowParts = append(windowParts, fmt.Sprintf("%s %s NULLS LAST", sortExpression, direction))
		}
		// Ties end in the configured key, in the first column's direction.
		direction := "ASC"
		if spec.Direction == "desc" {
			direction = "DESC"
		}
		for _, cursorColumn := range provider.cursorColumns {
			named := false
			for _, key := range sortKeys {
				named = named || strings.EqualFold(cursorColumn.name, key.Column)
			}
			if !named {
				orderParts = append(orderParts, fmt.Sprintf("%s %s", quoteSnowflakeIdentifier(cursorColumn.name), direction))
				windowParts = append(windowParts, fmt.Sprintf("%s %s", quoteSnowflakeIdentifier(cursorColumn.name), direction))
			}
		}
		orderTerms = orderParts
		orderSQL = "\nORDER BY " + strings.Join(orderParts, ", ")
		windowOrder = strings.Join(windowParts, ", ")
	}
	projectionSQL := make([]string, len(projections))
	projectionArgs := make([]any, 0)
	for index, projection := range projections {
		projectionSQL[index] = projection.sql
		projectionArgs = append(projectionArgs, projection.args...)
	}
	selectSQL := strings.Join(projectionSQL, ", ")
	baseSQL := fmt.Sprintf(`FROM %s
WHERE %s
  AND %s`, provider.source, searchSQL, filterSQL)
	whereSQL := baseSQL + orderSQL
	whereArgs := append(append(append([]any{}, provider.sourceArgs...), searchArgs(spec.Search, len(provider.searchColumnsFor(spec.SearchColumns)))...), filterArgs...)
	query := "SELECT " + selectSQL + "\n" + whereSQL + "\nLIMIT ? OFFSET ?"
	args := append(append(append(append([]any{}, projectionArgs...), whereArgs...), orderArgs...), spec.Limit+1, cursor.Offset)
	return offsetQueryPlan{SQL: query, Args: args, Projections: projections, Calculations: calculations, Cursor: cursor,
		selectSQL: selectSQL, projectionArgs: projectionArgs, whereSQL: whereSQL, whereArgs: whereArgs,
		windowOrder: windowOrder, windowArgs: windowArgs,
		baseSQL: baseSQL, countSQL: "SELECT COUNT(*)\n" + baseSQL, orderTerms: orderTerms, orderArgs: orderArgs}, nil
}

// customOrderSQL is where a value of `expression` stands under a custom sort
// order, smallest first: a CASE whose listed values are bound, never written.
// Values that are not listed come after every listed one.
func customOrderSQL(expression string, order []string, descending bool) (string, []any) {
	var sql strings.Builder
	sql.WriteString("CASE LOWER(TRIM(TO_VARCHAR(" + expression + ")))")
	args := make([]any, len(order))
	for index, value := range order {
		args[index] = model.OrderValue(value)
		fmt.Fprintf(&sql, " WHEN ? THEN %d", model.OrderRank(order, value, descending))
	}
	fmt.Fprintf(&sql, " ELSE %d END", len(order))
	return sql.String(), args
}

// stablePageSQL finishes the ordering of an offset page so that separate
// queries agree on which row is where. Without it, Snowflake returns rows with
// equal sort values, and filtered or searched rows, in a different order each
// time, so pages repeat some rows and never show others.
//
// A configured key settles the order; a sorted query already ends with it.
// Otherwise a hash of every source column does: rows that still tie are
// identical. Plain browsing is left unordered, because ordering a whole large
// table costs far more than reading it and its pages have stayed consistent.
// Exports read the result once and are not changed.
func (provider *Provider) stablePageSQL(query string, spec model.QuerySpec) string {
	terms := provider.stableTieTerms(spec)
	if len(terms) == 0 {
		return query
	}
	const paging = "\nLIMIT ? OFFSET ?"
	separator := ", "
	if spec.Sort == "" {
		separator = "\nORDER BY "
	}
	return strings.TrimSuffix(query, paging) + separator + strings.Join(terms, ", ") + paging
}

// stableTieTerms are the ORDER BY terms stablePageSQL adds to settle ties, in
// ascending order; none when the query is left as it is.
func (provider *Provider) stableTieTerms(spec model.QuerySpec) []string {
	if spec.Sort == "" && spec.Search == "" && len(spec.Filters) == 0 {
		return nil
	}
	switch {
	case len(provider.cursorColumns) == 0:
		names := make([]string, len(provider.columns))
		for index, column := range provider.columns {
			names[index] = quoteSnowflakeIdentifier(column.name)
		}
		return []string{"HASH(" + strings.Join(names, ", ") + ")"}
	case spec.Sort == "":
		terms := make([]string, 0, len(provider.cursorColumns))
		for _, column := range provider.cursorColumns {
			terms = append(terms, quoteSnowflakeIdentifier(column.name))
		}
		return terms
	}
	return nil
}

// minimumReversedOffset is how deep a sorted page must be before reading it from
// the far end of the sort is worth a count first.
const minimumReversedOffset = 100_000

// reverseOrderTerm turns one ORDER BY term into its exact opposite, nulls
// included, so a sort read backwards lists the same rows in reverse.
func reverseOrderTerm(term string) string {
	switch {
	case strings.HasSuffix(term, " ASC NULLS LAST"):
		return strings.TrimSuffix(term, " ASC NULLS LAST") + " DESC NULLS FIRST"
	case strings.HasSuffix(term, " DESC NULLS LAST"):
		return strings.TrimSuffix(term, " DESC NULLS LAST") + " ASC NULLS FIRST"
	case strings.HasSuffix(term, " ASC"):
		return strings.TrimSuffix(term, " ASC") + " DESC"
	case strings.HasSuffix(term, " DESC"):
		return strings.TrimSuffix(term, " DESC") + " ASC"
	}
	return term + " DESC"
}

// reversedPage is a deep sorted page planned from the far end of the sort.
type reversedPage struct {
	SQL     string
	Args    []any
	Rows    int  // rows the page holds
	HasMore bool // whether rows follow it
}

// planReversedPage reads a page that lies in the second half of a sorted result
// from the end instead. Snowflake's cost grows with the offset it must skip, so
// a page 4,500,000 rows into 5,000,000 is far cheaper as the 500,000th page from
// the other end, turned around afterwards. The total is counted first (a
// metadata read for a whole table, a scan with filters), so a page is never
// planned from a stale number. It reports ok=false whenever the ordinary query
// is as good: no sort, a calculated column, a shallow offset, or a failed count.
func (provider *Provider) planReversedPage(ctx context.Context, plan offsetQueryPlan, spec model.QuerySpec) (reversedPage, bool) {
	offset := plan.Cursor.Offset
	if len(plan.orderTerms) == 0 || len(spec.CalculatedColumns) > 0 || offset < minimumReversedOffset || plan.countSQL == "" {
		return reversedPage{}, false
	}
	var total int64
	if err := provider.db.QueryRowContext(ctx, plan.countSQL, plan.whereArgs...).Scan(&total); err != nil {
		return reversedPage{}, false
	}
	remaining := total - offset
	if remaining <= 0 || offset*2 <= total {
		return reversedPage{}, false
	}
	rows := remaining
	if rows > int64(spec.Limit) {
		rows = int64(spec.Limit)
	}
	terms := append(append([]string{}, plan.orderTerms...), provider.stableTieTerms(spec)...)
	for index, term := range terms {
		terms[index] = reverseOrderTerm(term)
	}
	query := "SELECT " + plan.selectSQL + "\n" + plan.baseSQL + "\nORDER BY " + strings.Join(terms, ", ") + "\nLIMIT ? OFFSET ?"
	args := append(append(append(append([]any{}, plan.projectionArgs...), plan.whereArgs...), plan.orderArgs...), rows, total-offset-rows)
	return reversedPage{SQL: query, Args: args, Rows: int(rows), HasMore: remaining > int64(spec.Limit)}, true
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

func (provider *Provider) cursorTieColumns(sortColumn snowflakeColumn) []snowflakeColumn {
	result := make([]snowflakeColumn, 0, len(provider.cursorColumns))
	for _, column := range provider.cursorColumns {
		if column.name != sortColumn.name {
			result = append(result, column)
		}
	}
	return result
}

func (provider *Provider) cursorColumnNames() []string {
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
