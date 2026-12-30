package demo

import (
	"fmt"
	"sort"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// needsCycleTotals says whether totals must read the rows rather than the
// columns' own cycles: the view is searched or filtered, a column summed or
// tested is calculated, the order ID is tested, or a percentile, the spread or
// the Nth number is asked for.
func (t table) needsCycleTotals(spec model.QuerySpec, request model.TotalsRequest) bool {
	if spec.Search != "" || len(spec.Filters) > 0 || readsEachNumber(request) {
		return true
	}
	for _, key := range totalsColumns(request) {
		if column, ok := t.column(key); ok && column.Calculated {
			return true
		}
	}
	for _, when := range request.When {
		if when.Column == "order_id" {
			return true
		}
	}
	return false
}

// readsEachNumber says whether a request needs the numbers themselves, not
// only their sum and ends.
func readsEachNumber(request model.TotalsRequest) bool {
	return len(request.Percentiles) > 0 || request.Spread || request.Nth != nil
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
// stands for (see cycle.go). A view picked by a column worked out from the
// order ID, or a total of one, would need every row read, so it is unavailable.
func (t table) cycleTotals(spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	for _, key := range totalsColumns(request) {
		if !t.has(key) || t.orderID[key] {
			return model.Totals{Unavailable: true}, nil
		}
	}
	// A condition on the order ID picks rows as a filter on it does; the
	// others are read from the repeating rows.
	var picked []idTest
	rest := request
	rest.When = nil
	for _, when := range request.When {
		if when.Column != "order_id" {
			rest.When = append(rest.When, when)
			continue
		}
		criterion, err := model.ParseCriterion(when.Criterion)
		if err != nil {
			return model.Totals{}, err
		}
		picked = append(picked, criterionIDTest(criterion))
	}
	matches, placed := t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters, picked...)
	if !placed {
		return model.Totals{Unavailable: true, Reason: orderIDOrderReason}, nil
	}
	return t.rowTotals(model.QuerySpec{}, rest, func(each func(map[string]any, int64)) {
		for _, index := range matches.indexes {
			each(t.row(index), matches.weight(index))
		}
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
	numbers := make([][]weightedNumber, len(request.Columns))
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
			if readsEachNumber(request) {
				numbers[index] = append(numbers[index], weightedNumber{number, weight})
			}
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
	return combineWithNumbers(rows, columns, request, numbers), nil
}

// combineWithNumbers combines columns' totals, with what the request asks of
// each column's numbers: percentiles, their spread, or the Nth of them.
func combineWithNumbers(rows int64, columns []model.ColumnTotals, request model.TotalsRequest, numbers [][]weightedNumber) model.Totals {
	if request.Nth != nil {
		return model.Totals{NthNumber: nthNumber(numbers[0], *request.Nth)}
	}
	if request.Spread {
		for index := range columns {
			if columns[index].Numbers == 0 {
				continue
			}
			average := *columns[index].Sum / float64(columns[index].Numbers)
			deviations := 0.0
			for _, number := range numbers[index] {
				deviations += (number.value - average) * (number.value - average) * float64(number.rows)
			}
			columns[index].Deviations = &deviations
		}
	}
	totals := model.CombineTotals(rows, columns)
	if len(request.Percentiles) > 0 {
		addPercentiles(&totals, request.Percentiles, numbers[0])
	}
	return totals
}

// nthNumber is the Nth largest or smallest number, counting the rows that hold
// each, or nil when there are fewer.
func nthNumber(numbers []weightedNumber, nth model.NthNumber) *float64 {
	sorted := append([]weightedNumber(nil), numbers...)
	sort.Slice(sorted, func(left, right int) bool {
		return (sorted[left].value > sorted[right].value) == nth.Largest && sorted[left].value != sorted[right].value
	})
	remaining := nth.Count
	for _, number := range sorted {
		if remaining -= number.rows; remaining <= 0 {
			value := number.value
			return &value
		}
	}
	return nil
}

// addPercentiles works the percentiles asked for out exactly, from the
// column's numbers with the rows that hold each.
func addPercentiles(totals *model.Totals, shares []float64, numbers []weightedNumber) {
	for _, share := range shares {
		value, found := weightedPercentile(numbers, share).(float64)
		if !found {
			totals.Percentiles = append(totals.Percentiles, nil)
			continue
		}
		totals.Percentiles = append(totals.Percentiles, &value)
	}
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
