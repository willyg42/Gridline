package demo

import (
	"fmt"
	"sort"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// needsCycleTotals says whether totals must read the rows rather than the
// columns' own cycles: the view is searched or filtered, a column summed or
// tested is calculated, or a percentile, the spread, the Nth number or the
// different values are asked for.
func (t table) needsCycleTotals(spec model.QuerySpec, request model.TotalsRequest) bool {
	if spec.Search != "" || len(spec.Filters) > 0 || readsEachNumber(request) {
		return true
	}
	for _, key := range totalsColumns(request) {
		if column, ok := t.column(key); ok && column.Calculated {
			return true
		}
	}
	return false
}

// readsEachNumber says whether a request needs the numbers themselves, not
// only their sum and ends.
func readsEachNumber(request model.TotalsRequest) bool {
	return len(request.Percentiles) > 0 || request.Spread || request.Nth != nil || request.Distinct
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
	totals, err := t.cycleTotalsEach(spec, request, [][]model.TotalsCondition{request.When})
	if err != nil {
		return model.Totals{}, err
	}
	return totals[0], nil
}

// cycleTotalsEach is cycleTotals under several sets of conditions, which are
// read together where none is on the order ID.
func (t table) cycleTotalsEach(spec model.QuerySpec, request model.TotalsRequest, questions [][]model.TotalsCondition) ([]model.Totals, error) {
	results := make([]model.Totals, len(questions))
	var together []int
	for at, when := range questions {
		request.When = when
		byID := false
		for _, condition := range when {
			byID = byID || condition.Column == "order_id"
		}
		switch {
		case !t.repeats(totalsColumns(request)) && !countsOrderIDs(request):
			results[at] = model.Totals{Unavailable: true}
		case byID:
			totals, err := t.cycleTotalsByID(spec, request)
			if err != nil {
				return nil, err
			}
			results[at] = totals
		default:
			together = append(together, at)
		}
	}
	if len(together) == 0 {
		return results, nil
	}
	asked := make([][]model.TotalsCondition, len(together))
	for position, at := range together {
		asked[position] = questions[at]
		results[at] = model.Totals{Unavailable: true, Reason: orderIDOrderReason}
	}
	matches, placed := t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters)
	if !placed {
		return results, nil
	}
	totals, err := t.rowTotalsEach(model.QuerySpec{}, request, asked, func(each func(map[string]any, int64)) {
		for _, index := range matches.indexes {
			each(t.row(index), matches.weight(index))
		}
	})
	if err != nil {
		return nil, err
	}
	for position, at := range together {
		results[at] = totals[position]
	}
	return results, nil
}

// countsOrderIDs is a count of the different order IDs, each on one row.
func countsOrderIDs(request model.TotalsRequest) bool {
	return request.Distinct && request.Columns[0] == "order_id"
}

// repeats says whether the columns are the table's and repeat with its cycle.
func (t table) repeats(keys []string) bool {
	for _, key := range keys {
		if !t.has(key) || t.orderID[key] {
			return false
		}
	}
	return true
}

// cycleTotalsByID is cycleTotals with a condition on the order ID.
func (t table) cycleTotalsByID(spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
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
	totals, err := t.rowTotalsEach(spec, request, [][]model.TotalsCondition{request.When}, visit)
	if err != nil {
		return model.Totals{}, err
	}
	return totals[0], nil
}

// metCondition is a condition several questions may share, worked out once for
// each different value of its column.
type metCondition struct {
	column    string
	criterion model.Criterion
	known     map[any]bool
}

func (condition *metCondition) meets(row map[string]any) bool {
	value := row[condition.column]
	met, known := condition.known[value]
	if !known {
		met = condition.criterion.Matches(value)
		condition.known[value] = met
	}
	return met
}

// rowTotalsEach is rowTotals under each of several sets of conditions, over
// one reading of the rows.
func (t table) rowTotalsEach(spec model.QuerySpec, request model.TotalsRequest, questions [][]model.TotalsCondition, visit func(func(map[string]any, int64))) ([]model.Totals, error) {
	conditions := map[model.TotalsCondition]*metCondition{}
	asked := make([][]*metCondition, len(questions))
	sums := make([]*rowSums, len(questions))
	// The questions by the column of their first condition: a value of it is
	// tried against them once, not on every row. "" holds those without one.
	leading := map[string][]int{}
	for at, when := range questions {
		sums[at] = newRowSums(request)
		for _, condition := range when {
			if conditions[condition] == nil {
				criterion, err := model.ParseCriterion(condition.Criterion)
				if err != nil {
					return nil, err
				}
				conditions[condition] = &metCondition{condition.Column, criterion, map[any]bool{}}
			}
			asked[at] = append(asked[at], conditions[condition])
		}
		column := ""
		if len(when) > 0 {
			column = when[0].Column
		}
		leading[column] = append(leading[column], at)
	}
	met := map[string]map[any][]int{}
	for column := range leading {
		met[column] = map[any][]int{}
	}
	visit(func(row map[string]any, weight int64) {
		if (spec.Search != "" && !rowMatches(row, spec.Search, spec.SearchColumns)) || !RowMatchesFilters(row, spec.Filters) {
			return
		}
		for column, candidates := range leading {
			if column != "" {
				value := row[column]
				some, known := met[column][value]
				if !known {
					for _, at := range candidates {
						if asked[at][0].criterion.Matches(value) {
							some = append(some, at)
						}
					}
					met[column][value] = some
				}
				candidates = some
			}
		question:
			for _, at := range candidates {
				for _, condition := range asked[at][min(1, len(asked[at])):] {
					if !condition.meets(row) {
						continue question
					}
				}
				sums[at].add(row, weight)
			}
		}
	})
	totals := make([]model.Totals, len(questions))
	for at := range sums {
		totals[at] = sums[at].totals(t)
	}
	return totals, nil
}

// rowSums adds a request's columns up, row by row.
type rowSums struct {
	request  model.TotalsRequest
	rows     int64
	columns  []model.ColumnTotals
	numbers  [][]weightedNumber
	sums     []exactSum
	distinct map[any]bool
}

func newRowSums(request model.TotalsRequest) *rowSums {
	count := len(request.Columns)
	return &rowSums{request: request, columns: make([]model.ColumnTotals, count), numbers: make([][]weightedNumber, count), sums: make([]exactSum, count), distinct: map[any]bool{}}
}

func (sum *rowSums) add(row map[string]any, weight int64) {
	sum.rows += weight
	for index, key := range sum.request.Columns {
		value := row[key]
		if value == nil || strings.TrimSpace(fmt.Sprint(value)) == "" {
			continue
		}
		totals := &sum.columns[index]
		totals.Count += weight
		if sum.request.Distinct {
			sum.distinct[value] = true
		}
		number, numeric := totalsNumber(value)
		if !numeric {
			continue
		}
		totals.Numbers += weight
		sum.sums[index].add(number, weight)
		if readsEachNumber(sum.request) {
			sum.numbers[index] = append(sum.numbers[index], weightedNumber{number, weight})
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
}

func (sum *rowSums) totals(t table) model.Totals {
	for index := range sum.columns {
		if sum.columns[index].Numbers > 0 {
			total := sum.sums[index].value()
			sum.columns[index].Sum = &total
		}
	}
	totals := combineWithNumbers(sum.rows, sum.columns, sum.request, sum.numbers)
	if sum.request.Distinct {
		distinct := int64(len(sum.distinct))
		// Each row read stands for several, whose order IDs all differ.
		if t.fixed == nil && countsOrderIDs(sum.request) {
			distinct = sum.columns[0].Count
		}
		totals.Distinct = &distinct
	}
	return totals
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
