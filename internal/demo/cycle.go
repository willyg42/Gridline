package demo

import (
	"fmt"
	"sort"
	"strings"
	"sync"

	"github.com/willyg42/gridline/internal/model"
)

// demoPeriod is how often the demo table repeats: every column but the order
// ID holds the same values every demoPeriod rows. It is a multiple of the
// region, status, transactions and labor cycles (6, 3, 2,400 and 118), so
// those repeat within it too. Because of it, a summary of all 1.2 billion rows
// is one cycle counted as many times as it fits plus the rows left over, and
// every summary agrees with the row count.
const demoPeriod int64 = 141_600

// cycleWeight is how many of the table's rows the cycle row at index stands for.
func cycleWeight(index int64) int64 {
	weight := RowCount / demoPeriod
	if index < RowCount%demoPeriod {
		weight++
	}
	return weight
}

// visitCycle calls visit with each row of one cycle and the rows it stands
// for, which covers the whole table.
func (t table) visitCycle(visit func(index int64, row map[string]any, weight int64) error) error {
	// A small table is visited whole, each row once.
	if t.fixed != nil {
		for index := range t.fixed {
			if err := visit(int64(index), t.row(int64(index)), 1); err != nil {
				return err
			}
		}
		return nil
	}
	for index := int64(0); index < demoPeriod; index++ {
		if err := visit(index, t.row(index), cycleWeight(index)); err != nil {
			return err
		}
	}
	return nil
}

// errNotCounted is the answer to a question about more rows than the demo
// can read one by one, when only reading them would answer it.
var errNotCounted = model.ShownError{Message: "The demo can't count this: a column worked out from Order ID differs on every row. Use another column, or filter to fewer rows"}

// errNotSorted is the answer to a sort the demo cannot lay over the whole
// table.
var errNotSorted = model.ShownError{Message: "The demo can't sort this: a column worked out from Order ID differs on every row. Sort by another column, or remove the sort or filter on that column"}

// visitView calls visit with the rows of a view: each cycle row with the
// matching rows it stands for. byRow reads the matching rows themselves, each
// once, for a question about the order ID or a column worked out from it; past
// one cycle's length it answers with only the first ones when `first` is
// set, and otherwise with errNotCounted.
func (t table) visitView(search string, searchColumns []string, filters []model.Filter, byRow, first bool, visit func(index int64, row map[string]any, weight int64) error) (rows int64, err error) {
	if t.fixed != nil {
		err := t.visitCycle(func(index int64, row map[string]any, weight int64) error {
			if (search != "" && !rowMatches(row, search, searchColumns)) || !RowMatchesFilters(row, filters) {
				return nil
			}
			rows++
			return visit(index, row, weight)
		})
		return rows, err
	}
	matches, ok := t.matchingRows(search, searchColumns, filters)
	if !ok {
		return 0, errNotCounted
	}
	if !byRow {
		for _, index := range matches.indexes {
			if err := visit(index, t.row(index), matches.weight(index)); err != nil {
				return 0, err
			}
		}
		return matches.rows, nil
	}
	if matches.rows > demoPeriod && !first {
		return 0, errNotCounted
	}
	matches.walk(0, min(matches.rows, demoPeriod), func(position int64) bool {
		err = visit(position, t.row(position), 1)
		return err == nil
	})
	return matches.rows, err
}

// readsAnyOrderID is whether any of the columns is the order ID or a
// calculated column that reads it.
func (t table) readsAnyOrderID(columns ...string) bool {
	for _, column := range columns {
		if t.readsOrderID(column) {
			return true
		}
	}
	return false
}

// pickedByFormula reports whether a calculated column that reads the order ID
// decides a view's rows: a filter on one, or a search that could match one.
// Only reading every row would find them, so such a view is not counted.
func (t table) pickedByFormula(search string, searchColumns []string, filters []model.Filter) bool {
	for _, filter := range filters {
		if t.orderID[filter.Column] {
			return true
		}
	}
	if !partOfOrderID(strings.ToLower(strings.TrimSpace(search))) || strings.TrimSpace(search) == "" {
		return false
	}
	for column := range t.orderID {
		if len(searchColumns) == 0 || contains(searchColumns, column) {
			return true
		}
	}
	return false
}

// searchCouldMatchOrderID is whether a row search reads the order ID and the
// text could be part of one, such as "ORD-00012" or "4512".
func searchCouldMatchOrderID(search string, columns []string) bool {
	needle := strings.ToLower(strings.TrimSpace(search))
	if needle == "" {
		return false
	}
	if len(columns) > 0 {
		reads := false
		for _, column := range columns {
			reads = reads || column == "order_id"
		}
		if !reads {
			return false
		}
	}
	return partOfOrderID(needle)
}

// partOfOrderID is whether text (in lower case) can be found inside some
// order ID, "ord-" and ten digits: "ord-00012", "d-4" and "4512" can; "r2029",
// a restaurant, cannot, though its letters and digits all appear in one.
func partOfOrderID(text string) bool {
	const prefix = "ord-"
	if strings.Contains(prefix, text) {
		return true
	}
	for start := 0; start <= len(prefix); start++ {
		tail := prefix[start:]
		if !strings.HasPrefix(text, tail) {
			continue
		}
		digits := text[len(tail):]
		if len(digits) <= 10 && strings.Trim(digits, "0123456789") == "" {
			return true
		}
	}
	return false
}

// cycleMatches is where a filtered or searched view's rows fall in one cycle,
// kept for the last few views asked about, since paging asks again and again.
type cycleMatches struct {
	indexes []int64 // positions in the cycle of the rows that match, in order
	rows    int64   // how many rows of the whole table match
	// byID, when the order ID picks rows, is which copies of them match.
	byID *idMatches
}

type cachedMatches struct {
	matches cycleMatches
	placed  bool
}

var (
	matchesMutex sync.Mutex
	matchesCache = map[string]cachedMatches{}
	matchesOrder []string
)

const matchesCacheSize = 8

// matchingRows finds the matching rows of a view, exactly. `also` are more
// conditions on the order ID. It is false for a view the demo cannot place
// without reading every row (see pickedByFormula).
func (t table) matchingRows(search string, searchColumns []string, filters []model.Filter, also ...idTest) (cycleMatches, bool) {
	key := fmt.Sprintf("%q|%q|%#v|%s", search, searchColumns, filters, t.signature)
	for _, test := range also {
		key += "|" + test.name
	}
	matchesMutex.Lock()
	cached, found := matchesCache[key]
	matchesMutex.Unlock()
	if found {
		return cached.matches, cached.placed
	}
	result, placed := t.findMatchingRows(search, searchColumns, filters, also)
	matchesMutex.Lock()
	defer matchesMutex.Unlock()
	if _, found := matchesCache[key]; !found {
		matchesCache[key] = cachedMatches{result, placed}
		matchesOrder = append(matchesOrder, key)
		if len(matchesOrder) > matchesCacheSize {
			delete(matchesCache, matchesOrder[0])
			matchesOrder = matchesOrder[1:]
		}
	}
	return result, placed
}

func (t table) findMatchingRows(search string, searchColumns []string, filters []model.Filter, also []idTest) (cycleMatches, bool) {
	view, ok := t.viewConditionsOf(search, searchColumns, filters, also)
	if !ok {
		return cycleMatches{}, false
	}
	return t.matchesOf(view)
}

// matchesOf finds the rows that meet a view's conditions.
func (t table) matchesOf(view viewConditions) (cycleMatches, bool) {
	var result cycleMatches
	if len(view.ids) > 0 {
		var ok bool
		if result.byID, ok = t.matchByID(view); !ok {
			return cycleMatches{}, false
		}
		for index, weight := range result.byID.weights {
			if weight > 0 {
				result.indexes = append(result.indexes, int64(index))
				result.rows += weight
			}
		}
		return result, true
	}
	for index := int64(0); index < demoPeriod; index++ {
		bits := uint64(0)
		if len(view.rows) > 0 {
			row := t.row(index)
			for bit, test := range view.rows {
				if test(row) {
					bits |= 1 << bit
				}
			}
		}
		if view.keeps(0, bits) {
			result.indexes = append(result.indexes, index)
			result.rows += cycleWeight(index)
		}
	}
	return result, true
}

// weight is how many of the view's rows are copies of the cycle row at index.
func (matches cycleMatches) weight(index int64) int64 {
	if matches.byID != nil {
		return matches.byID.weights[index]
	}
	return cycleWeight(index)
}

// firstAtOrAfter is the row (from 0) of the filtered view that is the first
// at or after `position` in the whole table: the number of matching rows
// before it. It is `rows` when none is.
func (matches cycleMatches) firstAtOrAfter(position int64) int64 {
	per := int64(len(matches.indexes))
	if per == 0 {
		return matches.rows
	}
	if matches.byID != nil {
		return matches.byID.rowsBefore(position)
	}
	within := position % demoPeriod
	k := (position/demoPeriod)*per + int64(sort.Search(len(matches.indexes), func(i int) bool { return matches.indexes[i] >= within }))
	return min(k, matches.rows)
}

// tablePosition is the row of the whole table that is row k (from 0) of the
// filtered view: without the order ID, the cycle row indexes[k%len] in cycle
// k/len.
func (matches cycleMatches) tablePosition(k int64) int64 {
	if matches.byID != nil {
		found := int64(0)
		matches.byID.walk(k, k+1, func(position int64) bool { found = position; return false })
		return found
	}
	per := int64(len(matches.indexes))
	return (k/per)*demoPeriod + matches.indexes[k%per]
}

// walk calls visit with the table row of rows `from` to `to`-1 of the view, in
// table order, until it returns false.
func (matches cycleMatches) walk(from, to int64, visit func(position int64) bool) {
	if matches.byID != nil {
		matches.byID.walk(from, to, visit)
		return
	}
	for k := from; k < min(to, matches.rows); k++ {
		if !visit(matches.tablePosition(k)) {
			return
		}
	}
}

// copies are the table rows of the view that are copies of a cycle row, from
// its copy number `from` to `to`-1.
func (matches cycleMatches) copies(index, from, to int64) []int64 {
	positions := make([]int64, 0, to-from)
	if matches.byID == nil {
		for copyAt := from; copyAt < to; copyAt++ {
			positions = append(positions, index+copyAt*demoPeriod)
		}
		return positions
	}
	seen := int64(0)
	for position := index; position < RowCount && seen < to; position += demoPeriod {
		if matches.byID.has(position) {
			if seen >= from {
				positions = append(positions, position)
			}
			seen++
		}
	}
	return positions
}
