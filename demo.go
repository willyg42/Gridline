package main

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
)

// The built-in demo dataset: a deterministic provider that represents
// 1.24 billion rows without allocating them, used when no Snowflake account is
// connected.

const demoRowCount int64 = 1_248_395_172

type DemoProvider struct{}

var columns = []Column{
	{Key: "order_id", Label: "Order ID", Type: "text", Width: 144, Sortable: true},
	{Key: "business_date", Label: "Business date", Type: "date", Width: 142, Sortable: true},
	{Key: "region", Label: "Region", Type: "text", Width: 122, Sortable: true},
	{Key: "restaurant", Label: "Restaurant", Type: "text", Width: 150, Sortable: true},
	{Key: "net_sales", Label: "Net sales", Type: "currency", Width: 130, Sortable: true},
	{Key: "transactions", Label: "Transactions", Type: "number", Width: 126, Sortable: true},
	{Key: "labor_pct", Label: "Labor %", Type: "percent", Width: 112, Sortable: true},
	{Key: "status", Label: "Status", Type: "status", Width: 110, Sortable: true},
}

func (DemoProvider) Query(_ context.Context, spec QuerySpec) (QueryPage, error) {
	if spec.Source != "" && spec.Source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return QueryPage{}, errors.New("unknown demo source")
	}
	if spec.Sort == "" {
		spec.Sort = "order_id"
	}
	if !validDemoColumn(spec.Sort) {
		return QueryPage{}, errors.New("unknown sort column")
	}
	for _, filter := range spec.Filters {
		column, ok := demoColumn(filter.Column)
		if !ok {
			return QueryPage{}, fmt.Errorf("unknown filter column %q", filter.Column)
		}
		if err := validateFilter(column, filter); err != nil {
			return QueryPage{}, err
		}
	}
	selectedColumns, err := selectDemoColumns(spec.Columns)
	if err != nil {
		return QueryPage{}, err
	}
	start, err := decodeCursor(spec.Cursor)
	if err != nil {
		return QueryPage{}, err
	}
	if start >= demoRowCount {
		start = max(0, demoRowCount-int64(spec.Limit))
	}

	rows := make([]map[string]any, 0, spec.Limit)
	scan := start
	for scan < demoRowCount && len(rows) < spec.Limit {
		row := demoRow(scan)
		scan++
		if (spec.Search == "" || rowMatches(row, spec.Search)) && rowMatchesFilters(row, spec.Filters) {
			rows = append(rows, row)
		}
	}

	if spec.Sort != "order_id" || spec.Direction == "desc" {
		sort.SliceStable(rows, func(i, j int) bool {
			left, right := fmt.Sprint(rows[i][spec.Sort]), fmt.Sprint(rows[j][spec.Sort])
			if spec.Direction == "desc" {
				return left > right
			}
			return left < right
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

	next := scan
	page := QueryPage{
		Columns: selectedColumns, AvailableColumns: columns, Rows: projectedRows, RowIDs: rowIDs, ApproximateRows: demoRowCount,
		Source:  DataSource{Identifier: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Database: "DEMO", Schema: "PUBLIC", Table: "RESTAURANT_PERFORMANCE", Type: "TABLE"},
		QueryID: fmt.Sprintf("demo-%x", start+int64(spec.Limit)), ElapsedMS: 42,
		Warehouse: "DEMO_WH", CountMode: "exact",
	}
	if next < demoRowCount {
		page.NextCursor = encodeCursor(next)
	}
	if start > 0 {
		page.PreviousCursor = encodeCursor(previousPageStart(start, spec.Limit, spec.Search, spec.Filters))
	}
	return page, nil
}

func (provider DemoProvider) QueryAt(ctx context.Context, spec QuerySpec, offset int64) (QueryPage, error) {
	if offset >= demoRowCount {
		offset = max(int64(0), demoRowCount-int64(spec.Limit))
	}
	spec.Cursor = encodeCursor(offset)
	page, err := provider.Query(ctx, spec)
	if err != nil {
		return QueryPage{}, err
	}
	page.CurrentCursor = spec.Cursor
	page.StartRow = offset + 1
	return page, nil
}

func selectDemoColumns(requested []string) ([]Column, error) {
	if len(requested) == 0 {
		return columns, nil
	}
	selected := make([]Column, 0, len(requested))
	seen := make(map[string]bool, len(requested))
	for _, key := range requested {
		if strings.HasPrefix(key, "__calculated__") {
			continue
		}
		column, ok := demoColumn(key)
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

func (DemoProvider) ExactRowCount(context.Context, string) (int64, error) {
	return demoRowCount, nil
}

// Databases lists the single demo database, so the demo uses the same
// database-then-table selection as a live connection.
func (DemoProvider) Databases(context.Context) ([]string, error) {
	return []string{"DEMO"}, nil
}

func (provider DemoProvider) SourcesIn(ctx context.Context, database string) ([]DataSource, error) {
	if !strings.EqualFold(database, "DEMO") {
		return nil, errors.New("that database is not part of the demo")
	}
	return provider.Sources(ctx)
}

func (DemoProvider) Sources(context.Context) ([]DataSource, error) {
	return []DataSource{{Identifier: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Database: "DEMO", Schema: "PUBLIC", Table: "RESTAURANT_PERFORMANCE", Type: "TABLE"}}, nil
}

func (DemoProvider) SourceColumns(_ context.Context, source string) ([]Column, error) {
	if source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return nil, errors.New("unknown demo source")
	}
	return columns, nil
}

func previousPageStart(start int64, limit int, search string, filters []Filter) int64 {
	if search == "" && len(filters) == 0 {
		return max(0, start-int64(limit))
	}
	matches := 0
	for index := start - 1; index >= 0; index-- {
		row := demoRow(index)
		if (search == "" || rowMatches(row, search)) && rowMatchesFilters(row, filters) {
			matches++
			if matches == limit {
				return index
			}
		}
	}
	return 0
}

func rowMatchesFilters(row map[string]any, filters []Filter) bool {
	type groupResult struct {
		logic   string
		matched bool
		seen    bool
	}
	groups := make(map[string]groupResult)
	order := make([]string, 0)
	for _, filter := range filters {
		group := normalizedFilterGroup(filter)
		current, found := groups[group]
		if !found {
			current = groupResult{logic: normalizedFilterGroupLogic(filter), matched: normalizedFilterGroupLogic(filter) == "and"}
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

func matchesDemoFilter(value any, filter Filter) bool {
	if filter.Operator == "is_blank" {
		return value == nil || strings.TrimSpace(fmt.Sprint(value)) == ""
	}
	if filter.Operator == "is_not_blank" {
		return value != nil && strings.TrimSpace(fmt.Sprint(value)) != ""
	}
	left := fmt.Sprint(value)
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
		return strings.EqualFold(left, filter.Value)
	case "not_equals":
		return !strings.EqualFold(left, filter.Value)
	case "in_list":
		for _, candidate := range splitFilterList(filter.Value) {
			if strings.EqualFold(left, candidate) {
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
	case "today", "this_week", "last_n_days":
		date, err := time.Parse("2006-01-02", left)
		if err != nil {
			return false
		}
		now := time.Now()
		today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
		date = time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, now.Location())
		if filter.Operator == "today" {
			return date.Equal(today)
		}
		if filter.Operator == "this_week" {
			weekday := (int(today.Weekday()) + 6) % 7
			start := today.AddDate(0, 0, -weekday)
			return !date.Before(start) && date.Before(start.AddDate(0, 0, 7))
		}
		days, _ := strconv.Atoi(filter.Value)
		return !date.Before(today.AddDate(0, 0, -days)) && !date.After(today)
	default:
		return false
	}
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

func demoRow(index int64) map[string]any {
	regions := []string{"Central", "Midwest", "Northeast", "Southeast", "Southwest", "West"}
	statuses := []string{"On plan", "Watch", "Strong"}
	date := time.Date(2026, time.October, 27, 0, 0, 0, 0, time.UTC).AddDate(0, 0, -int(index%365))
	sales := 18500 + float64((index*7919)%220000)/10
	transactions := 820 + (index*97)%2400
	labor := 0.205 + float64((index*31)%118)/1000
	return map[string]any{
		"order_id":      fmt.Sprintf("ORD-%010d", index+1),
		"business_date": date.Format("2006-01-02"),
		"region":        regions[index%int64(len(regions))],
		"restaurant":    fmt.Sprintf("R%04d", 1001+(index*37)%9300),
		"net_sales":     math.Round(sales*100) / 100,
		"transactions":  transactions,
		"labor_pct":     math.Round(labor*1000) / 1000,
		"status":        statuses[index%int64(len(statuses))],
	}
}

func rowMatches(row map[string]any, search string) bool {
	needle := strings.ToLower(strings.TrimSpace(search))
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

func validDemoColumn(key string) bool {
	_, ok := demoColumn(key)
	return ok
}

func demoColumn(key string) (Column, bool) {
	for _, column := range columns {
		if column.Key == key {
			return column, true
		}
	}
	return Column{}, false
}
