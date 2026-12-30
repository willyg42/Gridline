package demo

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// uniqueQuery serves a unique-rows page. The demo's columns repeat together
// every lcm of their cycles, so the combinations of one such stretch, counted
// as many times as it fits plus the rows left over, are every combination.
// Order IDs never repeat. As in Snowflake, a filter on the Rows count applies
// to the groups, and any other filter to the rows before they are grouped: a
// row's columns decide whether it passes, so the stretch spans the filtered
// columns' cycles too. A search, or a stretch over maximumJointPeriod rows, is
// declined with a hint.
func uniqueQuery(ctx context.Context, spec model.QuerySpec) (model.QueryPage, error) {
	rows, columns, err := uniqueGroups(ctx, spec)
	if err != nil {
		return model.QueryPage{}, err
	}
	start, err := decodeCursor(spec.Cursor)
	if err != nil {
		return model.QueryPage{}, err
	}
	start = min(start, int64(len(rows)))
	end := min(int64(len(rows)), start+int64(spec.Limit))
	page := model.QueryPage{
		Columns: columns, AvailableColumns: Columns, Rows: rows[start:end], RowIDs: make([]string, end-start),
		Source:  model.DataSource{Identifier: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Database: "DEMO", Schema: "PUBLIC", Table: "RESTAURANT_PERFORMANCE", Type: "TABLE"},
		QueryID: fmt.Sprintf("demo-unique-%x", start), ElapsedMS: 42, Warehouse: "DEMO_WH", CountMode: "exact",
	}
	for index := range page.RowIDs {
		page.RowIDs[index] = fmt.Sprintf("group-%d", start+int64(index))
	}
	if end < int64(len(rows)) {
		page.NextCursor = encodeCursor(end)
	}
	if start > 0 {
		page.PreviousCursor = encodeCursor(max(0, start-int64(spec.Limit)))
	}
	return page, nil
}

// uniqueTotals totals columns over every group of a unique-rows view, which
// is how the view is counted: Rows is the number of groups.
func uniqueTotals(ctx context.Context, spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	rows, _, err := uniqueGroups(ctx, spec)
	if err != nil {
		return model.Totals{}, err
	}
	if request.Rows != nil {
		// The groups are held in the order the pages show them.
		to := min(request.Rows.To, int64(len(rows)))
		rows = rows[min(request.Rows.From-1, to):to]
	}
	columns := make([]model.ColumnTotals, len(request.Columns))
	numbers := make([][]weightedNumber, len(request.Columns))
	different := map[any]bool{}
	for position, key := range request.Columns {
		column := &columns[position]
		for _, row := range rows {
			value, found := row[key]
			if !found || value == nil || value == "" {
				continue
			}
			column.Count++
			different[value] = true
			number, ok := demoNumberOK(value)
			if !ok {
				continue
			}
			column.Numbers++
			numbers[position] = append(numbers[position], weightedNumber{number, 1})
			if column.Sum == nil {
				column.Sum, column.Minimum, column.Maximum = new(float64), new(float64), new(float64)
				*column.Minimum, *column.Maximum = number, number
			}
			*column.Sum += number
			*column.Minimum = min(*column.Minimum, number)
			*column.Maximum = max(*column.Maximum, number)
		}
	}
	totals := combineWithNumbers(int64(len(rows)), columns, request, numbers)
	if request.Distinct {
		distinct := int64(len(different))
		totals.Distinct = &distinct
	}
	return totals, nil
}

// uniqueGroups is every group of a unique-rows view, filtered and sorted, and
// the view's columns.
func uniqueGroups(ctx context.Context, spec model.QuerySpec) ([]map[string]any, []model.Column, error) {
	if spec.Search != "" {
		return nil, nil, errors.New("The demo shows unique rows of the whole table; clear the search first")
	}
	var keys []string
	for _, key := range spec.Columns {
		if key != model.UniqueRowsColumn && !strings.HasPrefix(key, "__calculated__") {
			keys = append(keys, key)
		}
	}
	if len(keys) == 0 {
		for _, column := range Columns {
			keys = append(keys, column.Key)
		}
	}
	selected, err := plainTable.selectColumns(keys)
	if err != nil {
		return nil, nil, err
	}
	rowsColumn := model.Column{Key: model.UniqueRowsColumn, Label: "Rows", Type: "number", Format: "number", Width: 124, Sortable: true}
	var groupFilters, rowFilters []model.Filter
	var filtered []model.Column
	for _, filter := range spec.Filters {
		if filter.Column == model.UniqueRowsColumn {
			if err := model.ValidateFilter(rowsColumn, filter); err != nil {
				return nil, nil, err
			}
			groupFilters = append(groupFilters, filter)
			continue
		}
		column, found := plainTable.column(filter.Column)
		if !found {
			return nil, nil, fmt.Errorf("unknown filter column %q", filter.Column)
		}
		if err := model.ValidateFilter(column, filter); err != nil {
			return nil, nil, err
		}
		rowFilters = append(rowFilters, filter)
		filtered = append(filtered, column)
	}
	period := int64(1)
	for position, column := range append(append([]model.Column{}, selected...), filtered...) {
		cycle, repeats := demoPeriods[column.Key]
		if !repeats && position < len(selected) {
			return nil, nil, fmt.Errorf("Every %s is different, so each row is already unique; hide that column to see unique rows", column.Label)
		}
		if !repeats {
			return nil, nil, fmt.Errorf("The demo cannot filter unique rows by %s, as every %s is different; filter another column", column.Label, column.Label)
		}
		period = period / greatestDivisor(period, cycle) * cycle
		if period > maximumJointPeriod {
			return nil, nil, errors.New("The demo can show unique rows of a few columns at a time, such as Region and Status; hide some columns or clear a filter")
		}
	}
	type group struct {
		row   map[string]any
		count int64
	}
	groups := map[string]*group{}
	var order []string
	remainder, repeats := RowCount%period, RowCount/period
	for index := int64(0); index < period; index++ {
		if index%4096 == 0 && ctx.Err() != nil {
			return nil, nil, ctx.Err()
		}
		row := Row(index)
		if !RowMatchesFilters(row, rowFilters) {
			continue
		}
		parts := make([]string, len(selected))
		for position, column := range selected {
			parts[position] = fmt.Sprint(row[column.Key])
		}
		key := strings.Join(parts, "\x00")
		found := groups[key]
		if found == nil {
			projected := map[string]any{}
			for _, column := range selected {
				projected[column.Key] = row[column.Key]
			}
			found = &group{row: projected}
			groups[key] = found
			order = append(order, key)
		}
		found.count += repeats
		if index < remainder {
			found.count++
		}
	}
	rows := make([]map[string]any, 0, len(order))
	for _, key := range order {
		row := groups[key].row
		row[model.UniqueRowsColumn] = groups[key].count
		if RowMatchesFilters(row, groupFilters) {
			rows = append(rows, row)
		}
	}
	sortKeys := append([]model.SortKey{{Column: spec.Sort, Direction: spec.Direction}}, spec.ThenBy...)
	if spec.Sort == "" {
		sortKeys = nil
	}
	sort.SliceStable(rows, func(i, j int) bool {
		for _, key := range sortKeys {
			order := compareSorted(spec, key, rows[i][key.Column], rows[j][key.Column])
			if order == 0 {
				continue
			}
			return order < 0
		}
		return false
	})
	return rows, append(append([]model.Column{}, selected...), rowsColumn), nil
}

// compareSorted is below zero when left comes before right under a sort key:
// by the column's custom order when it has one, then by value in the key's
// direction.
func compareSorted(spec model.QuerySpec, key model.SortKey, left, right any) int {
	descending := key.Direction == "desc"
	if order, found := model.FindOrder(spec.SortOrders, key.Column); found && len(order) > 0 {
		one, two := model.OrderRank(order, sortText(left), descending), model.OrderRank(order, sortText(right), descending)
		if one != two {
			return cmp.Compare(one, two)
		}
	}
	if descending {
		return compareValues(right, left)
	}
	return compareValues(left, right)
}

func sortText(value any) string {
	if value == nil {
		return ""
	}
	return fmt.Sprint(value)
}

func compareValues(left, right any) int {
	leftNumber, leftOK := demoNumberOK(left)
	rightNumber, rightOK := demoNumberOK(right)
	if leftOK && rightOK {
		switch {
		case leftNumber < rightNumber:
			return -1
		case leftNumber > rightNumber:
			return 1
		}
		return 0
	}
	return strings.Compare(fmt.Sprint(left), fmt.Sprint(right))
}

func demoNumberOK(value any) (float64, bool) {
	switch typed := value.(type) {
	case int64:
		return float64(typed), true
	case int:
		return float64(typed), true
	case float64:
		return typed, true
	}
	return 0, false
}
