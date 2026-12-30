package demo

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"

	"github.com/willyg42/gridline/internal/formula"
	"github.com/willyg42/gridline/internal/model"
)

// Whole-column functions (RANK([Net sales]), [Net sales] / SUM([Net sales]),
// WITHIN(…, [Region])) read a column of the whole table. The demo works each
// out from one cycle of the table, every row counted as the rows it stands
// for (see cycle.go), so a rank or a percentile is that of all 1.2 billion
// rows, as Snowflake's window over the table gives it.

// wholeGroup is one group's numbers, sorted, each with the rows that hold it.
type wholeGroup struct {
	values     []float64
	cumulative []int64 // rows holding values[0] to values[i]
	count      int64   // rows with a value (any value, for COUNT)
	numbers    int64   // rows with a number
	sum        float64
}

type wholeFigures struct {
	groups map[string]*wholeGroup
}

// wholeCache keeps the figures of calls already worked out, by the table, the
// request's calculated columns and the call, so pages of the same view reuse them.
var wholeCache = struct {
	sync.Mutex
	entries map[string]*wholeFigures
	order   []string
}{entries: map[string]*wholeFigures{}}

const maximumWholeCache = 32

func cachedWhole(key string, collect func() (*wholeFigures, error)) (*wholeFigures, error) {
	wholeCache.Lock()
	if figures, found := wholeCache.entries[key]; found {
		wholeCache.Unlock()
		return figures, nil
	}
	wholeCache.Unlock()
	figures, err := collect()
	if err != nil {
		return nil, err
	}
	wholeCache.Lock()
	defer wholeCache.Unlock()
	if _, found := wholeCache.entries[key]; !found {
		wholeCache.entries[key] = figures
		wholeCache.order = append(wholeCache.order, key)
		if len(wholeCache.order) > maximumWholeCache {
			delete(wholeCache.entries, wholeCache.order[0])
			wholeCache.order = wholeCache.order[1:]
		}
	}
	return wholeCache.entries[key], nil
}

// wholeColumn is the evaluator of one whole-column call. partial is the table
// with the calculated columns the call may read; its figures are read once,
// when a row first needs them.
func wholeColumn(partial table, call formula.WholeColumn, resolve func(string) (evaluator, error), signature string) (evaluator, error) {
	for _, name := range append([]string{call.Column}, call.Groups...) {
		if column, found := partial.baseColumnNamed(name); found && column.Key == "order_id" {
			return nil, model.ShownError{Message: fmt.Sprintf("In the demo, %s can't read the order ID, which differs on every row", call.Function)}
		}
	}
	value, err := resolve(call.Column)
	if err != nil {
		return nil, err
	}
	if call.Criteria != nil {
		// SUMIF and its kin: the value of a row that meets the criterion, and
		// nothing for one that does not; COUNTIF counts the rows that do.
		criteria := *call.Criteria
		if column, found := partial.baseColumnNamed(criteria.Column); found && column.Key == "order_id" {
			return nil, model.ShownError{Message: fmt.Sprintf("In the demo, %s can't read the order ID, which differs on every row", call.Function)}
		}
		tested, err := resolve(criteria.Column)
		if err != nil {
			return nil, err
		}
		further := make([]evaluator, len(call.And))
		for index, each := range call.And {
			if column, found := partial.baseColumnNamed(each.Column); found && column.Key == "order_id" {
				return nil, model.ShownError{Message: fmt.Sprintf("In the demo, %s can't read the order ID, which differs on every row", call.Function)}
			}
			if further[index], err = resolve(each.Column); err != nil {
				return nil, err
			}
		}
		and := call.And
		own := value
		counting := call.Function == "COUNTIF"
		value = func(row map[string]any) any {
			if !criteria.Match(tested(row)) {
				return nil
			}
			for index, each := range and {
				if !each.Match(further[index](row)) {
					return nil
				}
			}
			if counting {
				return 1.0
			}
			return own(row)
		}
	}
	groups := make([]evaluator, len(call.Groups))
	for index, name := range call.Groups {
		if groups[index], err = resolve(name); err != nil {
			return nil, err
		}
	}
	key := partial.source.Identifier + "\x00" + signature + "\x00" + call.Key()
	var (
		once    sync.Once
		figures *wholeFigures
		failed  error
	)
	load := func() *wholeFigures {
		once.Do(func() {
			figures, failed = cachedWhole(key, func() (*wholeFigures, error) { return collectWhole(partial, value, groups) })
		})
		if failed != nil {
			return nil
		}
		return figures
	}
	return func(row map[string]any) any {
		figures := load()
		if figures == nil {
			return nil
		}
		group := figures.groups[wholeGroupKey(groups, row)]
		if group == nil {
			return nil
		}
		return wholeAnswer(call, group, value(row))
	}, nil
}

func wholeGroupKey(groups []evaluator, row map[string]any) string {
	if len(groups) == 0 {
		return ""
	}
	parts := make([]string, len(groups))
	for index, group := range groups {
		value := group(row)
		if value == nil {
			parts[index] = "\x00"
			continue
		}
		parts[index] = fmt.Sprint(stored(value))
	}
	return strings.Join(parts, "\x1f")
}

// collectWhole reads the call's column from one cycle of the table, by group.
func collectWhole(partial table, value evaluator, groups []evaluator) (*wholeFigures, error) {
	weights := map[string]map[float64]int64{}
	figures := &wholeFigures{groups: map[string]*wholeGroup{}}
	err := partial.visitCycle(func(_ int64, row map[string]any, weight int64) error {
		key := wholeGroupKey(groups, row)
		group := figures.groups[key]
		if group == nil {
			group = &wholeGroup{}
			figures.groups[key] = group
			weights[key] = map[float64]int64{}
		}
		cell := value(row)
		if cell == nil {
			return nil
		}
		group.count += weight
		number, ok := asNumber(cell)
		if !ok || math.IsNaN(number) || math.IsInf(number, 0) {
			return nil
		}
		group.numbers += weight
		group.sum += number * float64(weight)
		weights[key][number] += weight
		return nil
	})
	if err != nil {
		return nil, err
	}
	for key, group := range figures.groups {
		counts := weights[key]
		group.values = make([]float64, 0, len(counts))
		for number := range counts {
			group.values = append(group.values, number)
		}
		sort.Float64s(group.values)
		group.cumulative = make([]int64, len(group.values))
		var total int64
		for index, number := range group.values {
			total += counts[number]
			group.cumulative[index] = total
		}
	}
	return figures, nil
}

// wholeAnswer is a row's answer to a call, from its group's figures.
func wholeAnswer(call formula.WholeColumn, group *wholeGroup, cell any) any {
	switch call.Function {
	case "SUMIF":
		// A total of no rows is 0, as in a spreadsheet.
		return group.sum
	case "COUNTIF":
		return float64(group.count)
	case "AVERAGEIF":
		if group.numbers == 0 {
			return nil
		}
		return group.sum / float64(group.numbers)
	case "COUNT":
		return float64(group.count)
	case "SUM":
		if group.numbers == 0 {
			return nil
		}
		return group.sum
	case "AVERAGE":
		if group.numbers == 0 {
			return nil
		}
		return group.sum / float64(group.numbers)
	case "MEDIAN":
		return group.percentile(0.5)
	case "PERCENTILE", "QUARTILE":
		return group.percentile(call.Fraction)
	}
	number, ok := asNumber(cell)
	if !ok || cell == nil {
		return nil
	}
	below := group.rowsBelow(number)
	if call.Function == "NTILE" {
		// The group of the row's place in order, as NTILE deals rows out: ties
		// take the group of the first of them.
		if group.numbers == 0 || call.Buckets < 1 {
			return nil
		}
		return float64(below*int64(call.Buckets)/group.numbers + 1)
	}
	if call.Function == "PERCENTRANK" {
		if group.numbers <= 1 {
			return 0.0
		}
		return float64(below) / float64(group.numbers-1)
	}
	if call.Order == "asc" {
		return float64(below + 1)
	}
	return float64(group.numbers - group.rowsBelow(math.Nextafter(number, math.Inf(1))) + 1)
}

// rowsBelow is how many rows of the group hold a number less than number.
func (group *wholeGroup) rowsBelow(number float64) int64 {
	index := sort.SearchFloat64s(group.values, number)
	if index == 0 {
		return 0
	}
	return group.cumulative[index-1]
}

// at is the number at a position (from 0) of the group's rows in order.
func (group *wholeGroup) at(position int64) float64 {
	index := sort.Search(len(group.cumulative), func(index int) bool { return group.cumulative[index] > position })
	if index >= len(group.values) {
		index = len(group.values) - 1
	}
	return group.values[index]
}

// percentile interpolates between the rows around fraction of the way along,
// as PERCENTILE_CONT does.
func (group *wholeGroup) percentile(fraction float64) any {
	if group.numbers == 0 {
		return nil
	}
	position := fraction * float64(group.numbers-1)
	low := int64(math.Floor(position))
	high := int64(math.Ceil(position))
	lowValue, highValue := group.at(low), group.at(high)
	return lowValue + (highValue-lowValue)*(position-float64(low))
}
