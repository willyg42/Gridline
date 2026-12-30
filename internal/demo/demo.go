package demo

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// The built-in demo dataset: a deterministic provider that represents
// 1.24 billion rows without allocating them, used when no Snowflake account is
// connected.

const RowCount int64 = 1_248_395_172

// maximumFilterScan is how many generated rows one search or filtered page looks
// through. The rows are made on demand, so without a limit a filter that matches
// very little would generate the whole table.
const maximumFilterScan = 1_000_000

type Provider struct {
	// User is whose the data is read as, in the hosted demo; empty is the
	// demo's own made-up user.
	User string
	// Rules are the table rules the reads keep to (table_rules.go).
	Rules model.TableRules
}

var Columns = []model.Column{
	{Key: "order_id", Label: "Order ID", Type: "text", Width: 144, Sortable: true, SourceType: "VARCHAR(16)"},
	{Key: "business_date", Label: "Business date", Type: "date", Width: 142, Sortable: true, SourceType: "DATE"},
	{Key: "region", Label: "Region", Type: "text", Width: 122, Sortable: true, SourceType: "VARCHAR(32)"},
	{Key: "restaurant", Label: "Restaurant", Type: "text", Width: 150, Sortable: true, SourceType: "VARCHAR(64)"},
	{Key: "net_sales", Label: "Net sales", Type: "currency", Width: 130, Sortable: true, SourceType: "NUMBER(18,2)"},
	{Key: "transactions", Label: "Transactions", Type: "number", Width: 126, Sortable: true, SourceType: "NUMBER(9,0)"},
	{Key: "labor_pct", Label: "Labor %", Type: "percent", Width: 112, Sortable: true, SourceType: "NUMBER(5,4)"},
	{Key: "status", Label: "Status", Type: "status", Width: 110, Sortable: true, SourceType: "VARCHAR(16)"},
}

func (Provider) query(ctx context.Context, spec model.QuerySpec) (model.QueryPage, error) {
	t, err := tableIn(spec.Source, spec.CalculatedColumns)
	if err != nil {
		return model.QueryPage{}, err
	}
	if t.fixed != nil {
		return t.fixedQuery(spec)
	}
	if everyRowUnique(spec) {
		return Provider{}.everyRowQuery(ctx, spec)
	}
	if spec.Unique {
		return uniqueQuery(ctx, spec)
	}
	if spec.Sort == "" {
		spec.Sort = "order_id"
	}
	if !t.has(spec.Sort) {
		return model.QueryPage{}, errors.New("unknown sort column")
	}
	for _, key := range spec.ThenBy {
		if !t.has(key.Column) {
			return model.QueryPage{}, errors.New("unknown sort column")
		}
	}
	for _, filter := range spec.Filters {
		column, ok := t.column(filter.Column)
		if !ok {
			return model.QueryPage{}, fmt.Errorf("unknown filter column %q", filter.Column)
		}
		if err := model.ValidateFilter(column, filter); err != nil {
			return model.QueryPage{}, err
		}
	}
	selectedColumns, err := t.selectColumns(spec.Columns)
	if err != nil {
		return model.QueryPage{}, err
	}
	start, err := decodeCursor(spec.Cursor)
	if err != nil {
		return model.QueryPage{}, err
	}
	if t.sortsAsAWhole(spec) {
		return t.sortedQuery(spec, start, selectedColumns), nil
	}
	if start >= RowCount {
		start = max(0, RowCount-int64(spec.Limit))
	}

	rows := make([]map[string]any, 0, spec.Limit)
	// next is where the next page starts, and previous where the one before
	// it does (-1: found by scanning back).
	var next int64
	hasNext := false
	previous := int64(-1)
	filtered := spec.Search != "" || len(spec.Filters) > 0
	matches, placed := cycleMatches{}, false
	if filtered {
		matches, placed = t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters)
	}
	if placed {
		// The matching rows are found as their count is, so a rare match (one
		// row in ten thousand) pages through the whole table rather than
		// ending where a scan would give up.
		first := matches.firstAtOrAfter(start)
		matches.walk(first, first+int64(spec.Limit), func(position int64) bool {
			rows = append(rows, t.row(position))
			return true
		})
		k := first + int64(len(rows))
		next = RowCount
		if k < matches.rows {
			next, hasNext = matches.tablePosition(k), true
		}
		if start > 0 {
			previous = 0
			if back := first - int64(spec.Limit); back > 0 {
				previous = matches.tablePosition(back)
			}
		}
	} else {
		scan := start
		end := RowCount
		if filtered {
			end = min(RowCount, start+maximumFilterScan)
		}
		for scan < end && len(rows) < spec.Limit {
			if scan%4096 == 0 && ctx.Err() != nil {
				return model.QueryPage{}, ctx.Err()
			}
			row := t.row(scan)
			scan++
			if (spec.Search == "" || rowMatches(row, spec.Search, spec.SearchColumns)) && RowMatchesFilters(row, spec.Filters) {
				rows = append(rows, row)
			}
		}
		// A scan of a filter worked out from the order ID stops after a bounded window.
		next, hasNext = scan, scan < end || (scan < RowCount && len(rows) == spec.Limit)
	}

	if spec.Sort != "order_id" || spec.Direction == "desc" || len(spec.ThenBy) > 0 {
		keys := append([]model.SortKey{{Column: spec.Sort, Direction: spec.Direction}}, spec.ThenBy...)
		sort.SliceStable(rows, func(i, j int) bool {
			// Numbers compare as numbers (a calculated $9.97 is below $45.32), anything else as text.
			for _, key := range keys {
				order := compareValues(rows[i][key.Column], rows[j][key.Column])
				if order == 0 {
					continue
				}
				return (order < 0) == (key.Direction != "desc")
			}
			return false
		})
	}
	projectedRows := make([]map[string]any, len(rows))
	rowIDs := make([]string, len(rows))
	for rowIndex, row := range rows {
		projected := make(map[string]any, len(selectedColumns))
		for _, column := range selectedColumns {
			projected[column.Key] = row[column.Key]
		}
		projectedRows[rowIndex] = projected
		rowIDs[rowIndex] = fmt.Sprint(row["order_id"])
	}

	page := model.QueryPage{
		Columns: selectedColumns, AvailableColumns: t.columns, Rows: projectedRows, RowIDs: rowIDs, ApproximateRows: RowCount,
		Source:  model.DataSource{Identifier: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Database: "DEMO", Schema: "PUBLIC", Table: "RESTAURANT_PERFORMANCE", Type: "TABLE"},
		QueryID: fmt.Sprintf("demo-%x", start+int64(spec.Limit)), ElapsedMS: 42,
		Warehouse: "DEMO_WH", CountMode: "exact", SupportsWarehouseFormulas: true,
		// Each order ID is its own row's.
		UniqueKey: []string{"order_id"}, DefaultSearchColumns: t.columnKeys(),
	}
	if hasNext {
		page.NextCursor = encodeCursor(next)
	}
	if start > 0 {
		if previous < 0 {
			previous = t.previousPageStart(start, spec.Limit, spec.Search, spec.SearchColumns, spec.Filters)
		}
		page.PreviousCursor = encodeCursor(previous)
	}
	return page, nil
}

func (provider Provider) queryAt(ctx context.Context, spec model.QuerySpec, offset int64) (model.QueryPage, error) {
	position := offset
	t, err := tableIn(spec.Source, spec.CalculatedColumns)
	if err != nil {
		return model.QueryPage{}, err
	}
	if t.fixed != nil {
		// A small table's pages are counted among its matching rows.
		spec.Cursor = encodeCursor(offset)
		page, err := t.fixedQuery(spec)
		if err != nil {
			return model.QueryPage{}, err
		}
		page.CurrentCursor = spec.Cursor
		return page, nil
	}
	if spec.Sort == "" {
		spec.Sort = "order_id"
	}
	if t.sortsAsAWhole(spec) {
		// Row N of a view sorted as a whole is position N of its order.
		matches, _ := t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters)
		if offset >= matches.rows {
			offset = max(int64(0), matches.rows-int64(spec.Limit))
		}
		position = offset
	} else if spec.Search != "" || len(spec.Filters) > 0 {
		// Row N of a filtered view is the Nth matching row of the table.
		if matches, placed := t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters); placed {
			if offset >= matches.rows {
				offset = max(int64(0), matches.rows-int64(spec.Limit))
			}
			position = 0
			if matches.rows > 0 {
				position = matches.tablePosition(offset)
			}
		}
	} else if offset >= RowCount {
		offset = max(int64(0), RowCount-int64(spec.Limit))
		position = offset
	}
	spec.Cursor = encodeCursor(position)
	page, err := provider.query(ctx, spec)
	if err != nil {
		return model.QueryPage{}, err
	}
	page.CurrentCursor = spec.Cursor
	page.StartRow = offset + 1
	return page, nil
}

func (t table) selectColumns(requested []string) ([]model.Column, error) {
	if len(requested) == 0 {
		return t.columns, nil
	}
	selected := make([]model.Column, 0, len(requested))
	seen := make(map[string]bool, len(requested))
	for _, key := range requested {
		column, ok := t.column(key)
		if !ok && strings.HasPrefix(key, "__calculated__") {
			// A calculated column the request does not define is left out.
			continue
		}
		if !ok {
			return nil, fmt.Errorf("unknown projected column %q", key)
		}
		if !seen[key] {
			selected = append(selected, column)
			seen[key] = true
		}
	}
	if len(selected) == 0 {
		return nil, errors.New("at least one column must be visible")
	}
	return selected, nil
}

func (Provider) ExactRowCount(_ context.Context, source string) (int64, error) {
	t, err := tableIn(source, nil)
	if err != nil {
		return 0, err
	}
	return t.rowCount(), nil
}

// DescribedRowCount reads a demo table's fixed size as its metadata.
func (provider Provider) DescribedRowCount(ctx context.Context, source string) (model.ExactRowCount, error) {
	rows, err := provider.ExactRowCount(ctx, source)
	return model.ExactRowCount{Rows: rows, Basis: model.CountFromMetadata}, err
}

// Databases lists the single demo database, so the demo uses the same
// database-then-table selection as a live connection.
func (Provider) Databases(context.Context) ([]string, error) {
	return []string{"DEMO"}, nil
}

func (provider Provider) SourcesIn(ctx context.Context, database string) ([]model.DataSource, error) {
	if !strings.EqualFold(database, "DEMO") {
		return nil, errors.New("that database is not part of the demo")
	}
	return provider.Sources(ctx)
}

func (Provider) Sources(context.Context) ([]model.DataSource, error) {
	return []model.DataSource{restaurantSource, targetsSource}, nil
}

func (provider Provider) SourceColumns(_ context.Context, source string) ([]model.Column, error) {
	if source == "" {
		return nil, errors.New("unknown demo source")
	}
	t, err := tableIn(source, nil)
	if err != nil {
		return nil, err
	}
	w, err := provider.withholding(source)
	if err != nil {
		return nil, err
	}
	return w.KeepColumns(t.columns), nil
}

func (t table) previousPageStart(start int64, limit int, search string, searchColumns []string, filters []model.Filter) int64 {
	if search == "" && len(filters) == 0 {
		return max(0, start-int64(limit))
	}
	matches := 0
	for index := start - 1; index >= max(0, start-maximumFilterScan); index-- {
		row := t.row(index)
		if (search == "" || rowMatches(row, search, searchColumns)) && RowMatchesFilters(row, filters) {
			matches++
			if matches == limit {
				return index
			}
		}
	}
	return 0
}

func RowMatchesFilters(row map[string]any, filters []model.Filter) bool {
	type groupResult struct {
		logic   string
		matched bool
		seen    bool
	}
	groups := make(map[string]groupResult)
	order := make([]string, 0)
	for _, filter := range filters {
		group := model.NormalizedFilterGroup(filter)
		current, found := groups[group]
		if !found {
			current = groupResult{logic: model.NormalizedFilterGroupLogic(filter), matched: model.NormalizedFilterGroupLogic(filter) == "and"}
			order = append(order, group)
		}
		value, ok := row[filter.Column]
		matched := ok && matchesDemoFilter(value, filter)
		if current.logic == "or" {
			current.matched = current.matched || matched
		} else {
			current.matched = current.matched && matched
		}
		current.seen = true
		groups[group] = current
	}
	for _, group := range order {
		if result := groups[group]; result.seen && !result.matched {
			return false
		}
	}
	return true
}

func matchesDemoFilter(value any, filter model.Filter) bool {
	if filter.Operator == "is_blank" {
		return value == nil || strings.TrimSpace(fmt.Sprint(value)) == ""
	}
	if filter.Operator == "is_not_blank" {
		return value != nil && strings.TrimSpace(fmt.Sprint(value)) != ""
	}
	left := fmt.Sprint(value)
	if bucket := model.CalendarFilterBucket(filter.Operator); bucket != "" {
		part, ok := model.BucketDateText(left, bucket)
		wanted, known := model.CalendarNumber(filter.Value, bucket)
		number, err := strconv.Atoi(part)
		return ok && known && err == nil && number == wanted
	}
	switch filter.Operator {
	case "contains":
		return strings.Contains(strings.ToLower(left), strings.ToLower(filter.Value))
	case "not_contains":
		return !strings.Contains(strings.ToLower(left), strings.ToLower(filter.Value))
	case "starts_with":
		return strings.HasPrefix(strings.ToLower(left), strings.ToLower(filter.Value))
	case "ends_with":
		return strings.HasSuffix(strings.ToLower(left), strings.ToLower(filter.Value))
	case "equals":
		return sameFilterValue(value, filter.Value)
	case "not_equals":
		return !sameFilterValue(value, filter.Value)
	case "in_list":
		values, blank := model.FilterList(filter)
		if blank && (value == nil || strings.TrimSpace(left) == "") {
			return true
		}
		for _, candidate := range values {
			if sameFilterValue(value, candidate) {
				return true
			}
		}
		return false
	case "greater_than", "after":
		return compareFilterValues(value, filter.Value) > 0
	case "greater_than_or_equal", "on_or_after":
		return compareFilterValues(value, filter.Value) >= 0
	case "less_than", "before":
		return compareFilterValues(value, filter.Value) < 0
	case "less_than_or_equal", "on_or_before":
		return compareFilterValues(value, filter.Value) <= 0
	case "between":
		return compareFilterValues(value, filter.Value) >= 0 && compareFilterValues(value, filter.ValueTo) <= 0
	case "not_between":
		return compareFilterValues(value, filter.Value) < 0 || compareFilterValues(value, filter.ValueTo) > 0
	case "today", "yesterday", "this_week", "last_week", "this_month", "last_month", "this_quarter", "last_quarter", "this_year", "last_year", "year_to_date", "last_n_days", "last_n_weeks", "last_n_months":
		date, err := time.Parse("2006-01-02", left)
		if err != nil {
			return false
		}
		now := time.Now()
		today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
		date = time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, now.Location())
		first, last, ok := model.RelativeDateSpan(filter.Operator, today)
		if !ok {
			count, err := model.RollingDateCount(filter.Operator, filter.Value)
			if err != nil {
				return false
			}
			first, last, _ = model.RollingDateSpan(filter.Operator, count, today)
		}
		return !date.Before(first) && !date.After(last)
	default:
		return false
	}
}

// sameFilterValue says whether a cell equals a typed value: numbers by their
// value, as the warehouse compares them (542000000000 is 5.42e+11), and text
// ignoring case.
func sameFilterValue(value any, target string) bool {
	switch value.(type) {
	case float64, float32, int, int64, int32:
		if number, err := strconv.ParseFloat(strings.TrimSpace(target), 64); err == nil {
			cell, _ := strconv.ParseFloat(fmt.Sprint(value), 64)
			return cell == number
		}
	}
	return strings.EqualFold(fmt.Sprint(value), target)
}

func compareFilterValues(value any, target string) int {
	leftNumber, leftErr := strconv.ParseFloat(fmt.Sprint(value), 64)
	rightNumber, rightErr := strconv.ParseFloat(target, 64)
	if leftErr == nil && rightErr == nil {
		switch {
		case leftNumber < rightNumber:
			return -1
		case leftNumber > rightNumber:
			return 1
		default:
			return 0
		}
	}
	return strings.Compare(fmt.Sprint(value), target)
}

// Row is the demo table's row at index. Every column but the order ID repeats
// every demoPeriod rows (see cycle.go).
func Row(index int64) map[string]any {
	regions := []string{"Central", "Midwest", "Northeast", "Southeast", "Southwest", "West"}
	statuses := []string{"On plan", "Watch", "Strong"}
	cycle := index % demoPeriod
	date := time.Date(2026, time.October, 27, 0, 0, 0, 0, time.UTC).AddDate(0, 0, -int(cycle%365))
	sales := 18500 + float64((cycle*7919)%220000)/10
	transactions := 820 + (cycle*97)%2400
	labor := 0.205 + float64((cycle*31)%118)/1000
	return map[string]any{
		"order_id":      fmt.Sprintf("ORD-%010d", index+1),
		"business_date": date.Format("2006-01-02"),
		"region":        regions[cycle%int64(len(regions))],
		"restaurant":    fmt.Sprintf("R%04d", 1001+(cycle*37)%9300),
		"net_sales":     math.Round(sales*100) / 100,
		"transactions":  transactions,
		"labor_pct":     math.Round(labor*1000) / 1000,
		"status":        statuses[cycle%int64(len(statuses))],
	}
}

// columnKeys are the table's columns by key: a search that names none reads
// them all, numbers and dates as well as text.
func (t table) columnKeys() []string {
	keys := make([]string, len(t.columns))
	for index, column := range t.columns {
		keys[index] = column.Key
	}
	return keys
}

// rowMatches reports whether a row contains the search text in any column, or
// only in the named columns when there are any.
func rowMatches(row map[string]any, search string, columns []string) bool {
	needle := strings.ToLower(strings.TrimSpace(search))
	if len(columns) > 0 {
		for _, name := range columns {
			if value, found := row[name]; found && strings.Contains(strings.ToLower(fmt.Sprint(value)), needle) {
				return true
			}
		}
		return false
	}
	for _, value := range row {
		if strings.Contains(strings.ToLower(fmt.Sprint(value)), needle) {
			return true
		}
	}
	return false
}

func encodeCursor(offset int64) string {
	return base64.RawURLEncoding.EncodeToString([]byte(strconv.FormatInt(offset, 10)))
}

func decodeCursor(cursor string) (int64, error) {
	if cursor == "" {
		return 0, nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return 0, errors.New("invalid cursor")
	}
	offset, err := strconv.ParseInt(string(raw), 10, 64)
	if err != nil || offset < 0 {
		return 0, errors.New("invalid cursor")
	}
	return offset, nil
}

// demoColumn finds a generated column by key.
func demoColumn(key string) (model.Column, bool) {
	return plainTable.column(key)
}
