package demo

import (
	"context"
	"fmt"
	"math"
	"slices"
	"sort"
	"strconv"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

func (provider Provider) Aggregate(_ context.Context, spec model.AggregateSpec) (model.AggregateResult, error) {
	if err := model.ValidateAggregateSpec(&spec); err != nil {
		return model.AggregateResult{}, err
	}
	named := []string{}
	named = append(named, spec.Dimensions...)
	named = append(named, spec.Spans...)
	conditioned := append([]model.Filter(nil), spec.Filters...)
	for _, measure := range spec.Measures {
		named = append(named, measure.Column, measure.Denominator, measure.TimeColumn)
		if measure.When != nil {
			conditioned = append(conditioned, *measure.When)
		}
	}
	calculated, searchColumns, _, err := provider.ruledSummary(spec.Source, spec.CalculatedColumns, spec.Search, spec.SearchColumns, conditioned, named...)
	if err != nil {
		return model.AggregateResult{}, err
	}
	spec.CalculatedColumns, spec.SearchColumns = calculated, searchColumns
	t, err := tableIn(spec.Source, spec.CalculatedColumns)
	if err != nil {
		return model.AggregateResult{}, err
	}
	dimensions := make([]model.Column, len(spec.Dimensions))
	for index, key := range spec.Dimensions {
		baseKey, bucket := model.SplitDimension(key)
		column, ok := t.column(baseKey)
		if !ok {
			return model.AggregateResult{}, fmt.Errorf("unknown group column %q", key)
		}
		if bucket != "" {
			if err := model.GroupingRefusal(baseKey, column.Type, bucket); err != nil {
				return model.AggregateResult{}, err
			}
			column = model.BucketedColumn(column, key, bucket)
		}
		dimensions[index] = column
	}
	conditions := append([]model.Filter(nil), spec.Filters...)
	for _, measure := range spec.Measures {
		if measure.Denominator != "" {
			if _, ok := t.column(measure.Denominator); !ok {
				return model.AggregateResult{}, fmt.Errorf("unknown measure column %q", measure.Denominator)
			}
		}
		if measure.TimeColumn != "" {
			if column, ok := t.column(measure.TimeColumn); !ok || column.Type != "date" {
				return model.AggregateResult{}, fmt.Errorf("column %q is not a date", measure.TimeColumn)
			}
		}
		if measure.When != nil {
			conditions = append(conditions, *measure.When)
		}
	}
	for _, key := range spec.Spans {
		if column, ok := t.column(key); !ok || column.Type != "date" {
			return model.AggregateResult{}, fmt.Errorf("column %q is not a date", key)
		}
	}
	for _, filter := range conditions {
		column, ok := t.column(filter.Column)
		if !ok {
			return model.AggregateResult{}, fmt.Errorf("unknown filter column %q", filter.Column)
		}
		if err := model.ValidateFilter(column, filter); err != nil {
			return model.AggregateResult{}, err
		}
	}
	type accumulator struct {
		values map[string]any
		count  map[string]int64
		sum    map[string]float64
		// carry is what float addition dropped from sum (compensated
		// summation), and places the most decimals an input held: a sum is
		// exact to the inputs' scale, as the warehouse's NUMBER sums are.
		carry  map[string]float64
		places map[string]int
		min    map[string]float64
		max    map[string]float64
		// For a ratio, the sum of the denominator; for a sum over time, the
		// latest and earliest dates, the sums on them, and the dates seen.
		denominator map[string]float64
		lastDate    map[string]string
		lastSum     map[string]float64
		firstDate   map[string]string
		firstSum    map[string]float64
		dates       map[string]map[string]bool
		// For a distinct count, the values seen (by order ID, how many rows met
		// the conditions, since every ID is its own); for a median, each value
		// with the rows it stands for.
		distinct map[string]map[string]bool
		weighted map[string][]weightedNumber
	}
	groups := make(map[string]*accumulator)
	// One cycle of the demo table, each row counted as the matching rows it
	// stands for, covers all of them (see cycle.go).
	involved := append([]string(nil), spec.Dimensions...)
	for _, measure := range spec.Measures {
		column := measure.Column
		// Every row has its own order ID, so counting distinct ones counts the
		// matching rows, which the repeating rows answer for.
		if strings.EqualFold(measure.Function, "distinct") && column == "order_id" {
			column = ""
		}
		involved = append(involved, column, measure.Denominator, measure.TimeColumn)
	}
	involved = append(involved, spec.Spans...)
	for index, key := range involved {
		involved[index], _ = model.SplitDimension(key)
	}
	// The first and last date of each span column among the matching rows.
	spans := make([]model.DateSpan, len(spec.Spans))
	// notMonthly marks a span with a date off the first of its month.
	notMonthly := make([]bool, len(spec.Spans))
	for index, key := range spec.Spans {
		spans[index].Column = key
	}
	// A measure that counts only rows with some order IDs has weights of its own.
	pickedBy := make(map[string]cycleMatches)
	byRow := t.readsAnyOrderID(involved...)
	for _, measure := range spec.Measures {
		if measure.When == nil || t.fixed != nil || !t.readsOrderID(measure.When.Column) {
			continue
		}
		test, ok := filterIDTest(*measure.When)
		if ok = ok && measure.When.Column == "order_id"; ok {
			pickedBy[model.AggregateColumnKey(measure)], ok = t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters, test)
		}
		byRow = byRow || !ok
	}
	// Grouped by the order ID itself, each matching row of the whole table is a
	// group of its own, though only the first ones are read.
	perOrder := t.fixed == nil && slices.Contains(spec.Dimensions, "order_id")
	matching, err := t.visitView(spec.Search, spec.SearchColumns, spec.Filters, byRow, perOrder, func(position int64, row map[string]any, matchingWeight int64) error {
		for index := range spans {
			date := fmt.Sprint(row[spans[index].Column])
			if row[spans[index].Column] == nil || len(date) < 10 {
				continue
			}
			date = date[:10]
			if date[8:10] != "01" {
				notMonthly[index] = true
			}
			if spans[index].First == "" || date < spans[index].First {
				spans[index].First = date
			}
			if date > spans[index].Last {
				spans[index].Last = date
			}
		}
		parts := make([]string, len(dimensions))
		values := make(map[string]any, len(dimensions)+len(spec.Measures))
		for index, dimension := range dimensions {
			baseKey, bucket := model.SplitDimension(dimension.Key)
			value := row[baseKey]
			if band, ok := model.ReadNumberBand(bucket); ok {
				if number, isNumber := asNumber(value); isNumber {
					value = band.Of(number)
				} else {
					value = nil
				}
			} else if bucket != "" {
				if truncated, ok := model.BucketDateText(fmt.Sprint(value), bucket); ok {
					value = truncated
				}
			}
			parts[index] = fmt.Sprint(value)
			values[dimension.Key] = value
		}
		key := strings.Join(parts, "\x1f")
		group := groups[key]
		if group == nil {
			group = &accumulator{values: values, count: map[string]int64{}, sum: map[string]float64{}, carry: map[string]float64{}, places: map[string]int{}, min: map[string]float64{}, max: map[string]float64{},
				denominator: map[string]float64{}, lastDate: map[string]string{}, lastSum: map[string]float64{}, firstDate: map[string]string{}, firstSum: map[string]float64{}, dates: map[string]map[string]bool{},
				distinct: map[string]map[string]bool{}, weighted: map[string][]weightedNumber{}}
			groups[key] = group
		}
		for _, measure := range spec.Measures {
			measureKey, weight := model.AggregateColumnKey(measure), matchingWeight
			if picked, found := pickedBy[measureKey]; found && !byRow {
				if weight = picked.weight(position); weight == 0 {
					continue
				}
			} else if measure.When != nil && !RowMatchesFilters(row, []model.Filter{*measure.When}) {
				continue
			}
			// A count of a column leaves its blanks out, as the warehouse's does.
			counted := strings.EqualFold(measure.Function, "count")
			if counted && measure.Column != "" && row[measure.Column] == nil {
				continue
			}
			first := group.count[measureKey] == 0
			group.count[measureKey] += weight
			switch strings.ToLower(measure.Function) {
			case "count":
				if measure.TimeRule == "" {
					continue
				}
			case "distinct":
				if measure.Column != "order_id" {
					if group.distinct[measureKey] == nil {
						group.distinct[measureKey] = map[string]bool{}
					}
					group.distinct[measureKey][fmt.Sprint(row[measure.Column])] = true
				}
				continue
			}
			numeric, err := strconv.ParseFloat(fmt.Sprint(row[measure.Column]), 64)
			if counted {
				numeric, err = 1, nil
			}
			if err != nil {
				return fmt.Errorf("measure column %q must be numeric", measure.Column)
			}
			weighted := numeric * float64(weight)
			addCompensated(&group.sum, &group.carry, measureKey, weighted)
			if places := decimalPlaces(fmt.Sprint(row[measure.Column])); places > group.places[measureKey] {
				group.places[measureKey] = places
			}
			if strings.EqualFold(measure.Function, "median") || model.IsPercentile(measure.Function) {
				group.weighted[measureKey] = append(group.weighted[measureKey], weightedNumber{value: numeric, rows: weight})
			}
			if measure.Denominator != "" {
				divisor, err := strconv.ParseFloat(fmt.Sprint(row[measure.Denominator]), 64)
				if err != nil {
					return fmt.Errorf("measure column %q must be numeric", measure.Denominator)
				}
				group.denominator[measureKey] += divisor * float64(weight)
			}
			if measure.TimeColumn != "" {
				date := fmt.Sprint(row[measure.TimeColumn])
				if len(date) > 10 {
					date = date[:10]
				}
				if group.dates[measureKey] == nil {
					group.dates[measureKey] = map[string]bool{}
				}
				group.dates[measureKey][date] = true
				switch latest := group.lastDate[measureKey]; {
				case first || date > latest:
					group.lastDate[measureKey], group.lastSum[measureKey] = date, weighted
				case date == latest:
					group.lastSum[measureKey] += weighted
				}
				switch earliest := group.firstDate[measureKey]; {
				case first || date < earliest:
					group.firstDate[measureKey], group.firstSum[measureKey] = date, weighted
				case date == earliest:
					group.firstSum[measureKey] += weighted
				}
			}
			if first || numeric < group.min[measureKey] {
				group.min[measureKey] = numeric
			}
			if first || numeric > group.max[measureKey] {
				group.max[measureKey] = numeric
			}
		}
		return nil
	})
	if err != nil {
		return model.AggregateResult{}, err
	}
	keys := make([]string, 0, len(groups))
	for key := range groups {
		keys = append(keys, key)
	}
	sortGroupKeys(keys, groups, dimensions, func(group *accumulator, key string) any { return group.values[key] })
	truncated := len(keys) > spec.Limit
	var total *int64
	if truncated {
		count := int64(len(keys))
		if perOrder {
			count = max(count, matching)
		}
		total = &count
		keys = keys[:spec.Limit]
	}
	rows := make([]map[string]any, 0, len(keys))
	for _, key := range keys {
		group := groups[key]
		for _, measure := range spec.Measures {
			measureKey := model.AggregateColumnKey(measure)
			// No row met the condition: a count is zero, anything else is empty, as in the warehouse.
			if measure.When != nil && group.count[measureKey] == 0 && strings.ToLower(measure.Function) != "count" {
				group.values[measureKey] = nil
				continue
			}
			switch strings.ToLower(measure.Function) {
			case "count":
				group.values[measureKey] = group.count[measureKey]
				switch measure.TimeRule {
				case "last":
					group.values[measureKey] = int64(group.lastSum[measureKey])
				case "first":
					group.values[measureKey] = int64(group.firstSum[measureKey])
				}
			case "sum":
				switch measure.TimeRule {
				case "last":
					group.values[measureKey] = group.lastSum[measureKey]
				case "first":
					group.values[measureKey] = group.firstSum[measureKey]
				case "average":
					group.values[measureKey] = group.sum[measureKey] / float64(len(group.dates[measureKey]))
				default:
					group.values[measureKey] = roundToPlaces(group.sum[measureKey]+group.carry[measureKey], group.places[measureKey])
				}
			case "ratio":
				if group.denominator[measureKey] == 0 {
					group.values[measureKey] = nil
				} else {
					group.values[measureKey] = group.sum[measureKey] / group.denominator[measureKey]
				}
			case "average":
				group.values[measureKey] = group.sum[measureKey] / float64(group.count[measureKey])
			case "distinct":
				if measure.Column == "order_id" {
					group.values[measureKey] = group.count[measureKey]
				} else {
					group.values[measureKey] = int64(len(group.distinct[measureKey]))
				}
			case "median":
				group.values[measureKey] = weightedMedian(group.weighted[measureKey])
			case "p25", "p75", "p90":
				group.values[measureKey] = weightedPercentile(group.weighted[measureKey], model.Percentiles[strings.ToLower(measure.Function)])
			case "min":
				group.values[measureKey] = group.min[measureKey]
			case "max":
				group.values[measureKey] = group.max[measureKey]
			}
		}
		rows = append(rows, group.values)
	}
	resultColumns := append([]model.Column(nil), dimensions...)
	for _, measure := range spec.Measures {
		column := model.Column{Label: "Rows", Type: "number"}
		if measure.Column != "" {
			column, _ = t.column(measure.Column)
		}
		resultType := column.Type
		if strings.EqualFold(measure.Function, "count") || strings.EqualFold(measure.Function, "distinct") {
			resultType = "number"
		}
		denominator, _ := t.column(measure.Denominator)
		if strings.EqualFold(measure.Function, "ratio") {
			resultType = model.RatioType(column.Type, denominator.Type)
		}
		resultColumns = append(resultColumns, model.Column{Key: model.AggregateColumnKey(measure), Label: model.AggregateColumnLabel(measure, column, denominator.Label), Type: resultType, Width: 150})
	}
	for index := range spans {
		spans[index].MonthStarts = spans[index].First != "" && !notMonthly[index]
	}
	return model.AggregateResult{Columns: resultColumns, Rows: rows, Source: t.source, QueryID: "demo-group", ElapsedMS: 42, Warehouse: "DEMO_WH", Truncated: truncated, Groups: total, Dimensions: spec.Dimensions, Measures: spec.Measures, Spans: nonEmptySpans(spans)}, nil
}

// sortGroupKeys orders groups by their labels, numbers as numbers (5,000
// before 15,000) and with blanks last, as the warehouse does.
func sortGroupKeys[G any](keys []string, groups map[string]G, dimensions []model.Column, label func(G, string) any) {
	sort.Slice(keys, func(i, j int) bool {
		for _, dimension := range dimensions {
			left, right := label(groups[keys[i]], dimension.Key), label(groups[keys[j]], dimension.Key)
			if (left == nil) != (right == nil) {
				return right == nil
			}
			a, okA := left.(float64)
			b, okB := right.(float64)
			if okA && okB {
				if a != b {
					return a < b
				}
				continue
			}
			if a, b := fmt.Sprint(left), fmt.Sprint(right); a != b {
				return a < b
			}
		}
		return false
	})
}

// weightedMedian is the middle value of numbers that each stand for several
// rows, as MEDIAN would give over those rows: the mean of the two middle rows
// when the count is even. It is nil when there are none.
func weightedMedian(numbers []weightedNumber) any {
	var total int64
	for _, number := range numbers {
		total += number.rows
	}
	if total == 0 {
		return nil
	}
	sorted := append([]weightedNumber(nil), numbers...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].value < sorted[j].value })
	// at is the value of the row in that place (counting from 0) in sorted order.
	at := func(place int64) float64 {
		for _, number := range sorted {
			if place < number.rows {
				return number.value
			}
			place -= number.rows
		}
		return sorted[len(sorted)-1].value
	}
	if total%2 == 1 {
		return at(total / 2)
	}
	return (at(total/2-1) + at(total/2)) / 2
}

// weightedPercentile is the value a share of the rows are at or below, as
// PERCENTILE_CONT finds it over those rows: between the two rows either side
// of that place, in proportion. It is nil when there are none.
func weightedPercentile(numbers []weightedNumber, share float64) any {
	var total int64
	for _, number := range numbers {
		total += number.rows
	}
	if total == 0 {
		return nil
	}
	sorted := append([]weightedNumber(nil), numbers...)
	sort.Slice(sorted, func(i, j int) bool { return sorted[i].value < sorted[j].value })
	at := func(place int64) float64 {
		for _, number := range sorted {
			if place < number.rows {
				return number.value
			}
			place -= number.rows
		}
		return sorted[len(sorted)-1].value
	}
	position := share * float64(total-1)
	low := int64(math.Floor(position))
	high := min(low+1, total-1)
	return at(low) + (position-float64(low))*(at(high)-at(low))
}

// nonEmptySpans is nil when no span was asked for, so the result's JSON is unchanged.
func nonEmptySpans(spans []model.DateSpan) []model.DateSpan {
	if len(spans) == 0 {
		return nil
	}
	return spans
}

// addCompensated adds value to sums[key], keeping in carries[key] the low
// digits float addition drops (Neumaier's summation), so a total of millions
// of amounts stays exact to the cent instead of drifting by hundredths.
func addCompensated(sums, carries *map[string]float64, key string, value float64) {
	sum := (*sums)[key]
	next := sum + value
	if math.Abs(sum) >= math.Abs(value) {
		(*carries)[key] += (sum - next) + value
	} else {
		(*carries)[key] += (value - next) + sum
	}
	(*sums)[key] = next
}

// exactSum adds amounts up as the pivots do, so a column's total is the same
// figure, to the cent, however it is asked for and in whatever order its rows
// are added.
type exactSum struct {
	sum, carry float64
	places     int
}

func (total *exactSum) add(value float64, rows int64) {
	weighted := value * float64(rows)
	next := total.sum + weighted
	if math.Abs(total.sum) >= math.Abs(weighted) {
		total.carry += (total.sum - next) + weighted
	} else {
		total.carry += (weighted - next) + total.sum
	}
	total.sum = next
	total.places = max(total.places, decimalPlaces(fmt.Sprint(value)))
}

func (total *exactSum) value() float64 {
	return roundToPlaces(total.sum+total.carry, total.places)
}

// unscaled is the places of a number written with an exponent (1.5e-09, a
// share of a whole department): more than any money or quantity scale, so
// a sum of such numbers is never rounded. Read as 0 places, a sum of shares
// was rounded to a whole number (0.48 to 0, 2.18 to 2).
const unscaled = 99

// decimalPlaces is how many decimals a number's text holds ("12.50" is 2).
func decimalPlaces(text string) int {
	if strings.ContainsAny(text, "eE") {
		return unscaled
	}
	dot := strings.IndexByte(text, '.')
	if dot < 0 {
		return 0
	}
	return len(text) - dot - 1
}

// roundToPlaces rounds a sum to the scale of the amounts summed, where that
// is a usual money or quantity scale; other sums are left as they are.
func roundToPlaces(value float64, places int) float64 {
	if places < 0 || places > 6 || math.IsNaN(value) || math.IsInf(value, 0) {
		return value
	}
	rounded, err := strconv.ParseFloat(strconv.FormatFloat(value, 'f', places, 64), 64)
	if err != nil {
		return value
	}
	return rounded
}
