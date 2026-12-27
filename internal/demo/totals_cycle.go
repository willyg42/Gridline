package demo

import (
	"fmt"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// needsCycleTotals says whether totals must read the rows rather than the
// columns' own cycles: the view is searched or filtered, or a column summed or
// tested is calculated.
func (t table) needsCycleTotals(spec model.QuerySpec, request model.TotalsRequest) bool {
	if spec.Search != "" || len(spec.Filters) > 0 {
		return true
	}
	for _, key := range totalsColumns(request) {
		if column, ok := t.column(key); ok && column.Calculated {
			return true
		}
	}
	return false
}

func totalsColumns(request model.TotalsRequest) []string {
	keys := append([]string{}, request.Columns...)
	for _, when := range request.When {
		keys = append(keys, when.Column)
	}
	return keys
}

// cycleTotals sums columns over the rows of the view that meet the request's
// criteria, from one cycle of the table, each row counted as the rows it
// stands for (see cycle.go). A view that depends on the order ID would need
// every row read, so it stays with the loaded rows.
func (t table) cycleTotals(spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	involved := totalsColumns(request)
	for _, key := range involved {
		if !t.has(key) {
			return model.Totals{Unavailable: true}, nil
		}
	}
	if t.dependsOnOrderID(spec.Search, spec.SearchColumns, spec.Filters, involved...) {
		return model.Totals{Unavailable: true}, nil
	}
	return t.rowTotals(spec, request, func(each func(map[string]any, int64)) {
		_ = t.visitCycle(false, func(_ int64, row map[string]any, weight int64) error {
			each(row, weight)
			return nil
		})
	})
}

// fixedTotals sums columns over every row of a small table that the view
// shows and the criteria keep: a handful of rows, read whole, exactly.
func (t table) fixedTotals(spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	if spec.Unique {
		return model.Totals{Unavailable: true}, nil
	}
	for _, key := range totalsColumns(request) {
		if !t.has(key) {
			return model.Totals{Unavailable: true}, nil
		}
	}
	if request.Rows != nil {
		return t.fixedStretchTotals(spec, request)
	}
	return t.rowTotals(spec, request, func(each func(map[string]any, int64)) {
		for index := int64(0); index < t.rowCount(); index++ {
			each(t.row(index), 1)
		}
	})
}

// rowTotals sums the request's columns over the rows `visit` gives, each
// standing for `weight` rows, that the view's search and filters and the
// request's criteria keep.
func (t table) rowTotals(spec model.QuerySpec, request model.TotalsRequest, visit func(func(map[string]any, int64))) (model.Totals, error) {
	criteria := make([]model.Criterion, len(request.When))
	for index, when := range request.When {
		criterion, err := model.ParseCriterion(when.Criterion)
		if err != nil {
			return model.Totals{}, err
		}
		criteria[index] = criterion
	}
	rows := int64(0)
	columns := make([]model.ColumnTotals, len(request.Columns))
	sums := make([]exactSum, len(request.Columns))
	visit(func(row map[string]any, weight int64) {
		if (spec.Search != "" && !rowMatches(row, spec.Search, spec.SearchColumns)) || !RowMatchesFilters(row, spec.Filters) {
			return
		}
		for position, criterion := range criteria {
			if !criterion.Matches(row[request.When[position].Column]) {
				return
			}
		}
		rows += weight
		for index, key := range request.Columns {
			value := row[key]
			if value == nil || strings.TrimSpace(fmt.Sprint(value)) == "" {
				continue
			}
			totals := &columns[index]
			totals.Count += weight
			number, numeric := totalsNumber(value)
			if !numeric {
				continue
			}
			totals.Numbers += weight
			sums[index].add(number, weight)
			if totals.Minimum == nil || number < *totals.Minimum {
				minimum := number
				totals.Minimum = &minimum
			}
			if totals.Maximum == nil || number > *totals.Maximum {
				maximum := number
				totals.Maximum = &maximum
			}
		}
	})
	for index := range columns {
		if columns[index].Numbers > 0 {
			sum := sums[index].value()
			columns[index].Sum = &sum
		}
	}
	return model.CombineTotals(rows, columns), nil
}

// totalsNumber is a cell's number, when it holds one: the generated number
// columns and calculated numbers. Text that looks like a number is text.
func totalsNumber(value any) (float64, bool) {
	switch typed := value.(type) {
	case float64:
		return typed, true
	case int64:
		return float64(typed), true
	case int:
		return float64(typed), true
	}
	return 0, false
}
