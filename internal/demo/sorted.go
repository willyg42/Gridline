package demo

import (
	"fmt"
	"slices"
	"sort"
	"sync"

	"github.com/willyg42/gridline/internal/model"
)

// A sorted view of the large table is sorted as a whole, as the warehouse
// sorts it, not page by page. Every column but the order ID repeats each
// demoPeriod rows, so when the sort does not read the order ID, the whole table
// in order is one cycle's matching rows sorted, each standing for its copies:
// cycle row c's copies are rows c, c+demoPeriod, …. Sorted by order ID, largest
// first, it is the table's own order backwards.

// Sorted by some columns and then by the order ID, the rows that tie on those
// columns are in the table's order (or its reverse), so their copies are taken
// together, cycle by cycle, not one cycle row's after another's.

// cycleOrder is one view's matching cycle rows in sort order, with how many
// table rows come before each.
type cycleOrder struct {
	indexes []int64 // cycle rows, in sort order
	before  []int64 // table rows before each one's copies
	rows    int64   // matching rows of the whole table
	matches cycleMatches
	// ties, when the order ID settles ties, are the runs of rows that tie on
	// the columns before it; descending is its direction.
	ties       []*tiedRows
	descending bool
	t          table
	spec       model.QuerySpec
}

var (
	orderMutex sync.Mutex
	orderCache = map[string]cycleOrder{}
	orderKeys  []string
)

const orderCacheSize = 8

// keysBeforeOrderID is a view's sort columns up to the order ID, and whether
// the order ID is among them and descending. No two rows share an order ID, so
// the keys after it have nothing left to order.
func keysBeforeOrderID(spec model.QuerySpec) (keys []model.SortKey, byID, descending bool) {
	keys = []model.SortKey{{Column: spec.Sort, Direction: spec.Direction}}
	for _, key := range spec.ThenBy {
		if key.Column == "order_id" {
			return keys, true, key.Direction == "desc"
		}
		keys = append(keys, key)
	}
	return keys, false, false
}

// sortsAsAWhole is whether a view's sort can be laid over the whole table: it
// is sorted by something other than the order ID upwards, its sort is not
// worked out from the order ID, and its matching rows can be placed.
func (t table) sortsAsAWhole(spec model.QuerySpec) bool {
	if spec.Sort == "order_id" {
		// Each ID is its own, so nothing is left for a second sort to order.
		if spec.Direction != "desc" {
			return false
		}
	} else {
		keys, _, _ := keysBeforeOrderID(spec)
		columns := make([]string, 0, len(keys))
		for _, key := range keys {
			columns = append(columns, key.Column)
		}
		if t.readsAnyOrderID(columns...) {
			return false
		}
	}
	_, placed := t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters)
	return placed
}

// sortedCycle is the view's matching cycle rows in sort order, kept for the
// last few views, since paging asks again and again.
func (t table) sortedCycle(spec model.QuerySpec) cycleOrder {
	keys, byID, descending := keysBeforeOrderID(spec)
	cacheKey := fmt.Sprintf("%q|%q|%#v|%#v|%#v|%v%v|%#v|%s", spec.Search, spec.SearchColumns, spec.Filters, keys, spec.SortOrders, byID, descending, spec.CalculatedColumns, t.signature)
	orderMutex.Lock()
	cached, found := orderCache[cacheKey]
	orderMutex.Unlock()
	if found {
		return cached
	}
	matches, _ := t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters)
	rows := make(map[int64]map[string]any, len(matches.indexes))
	for _, index := range matches.indexes {
		rows[index] = t.row(index)
	}
	order := cycleOrder{indexes: append([]int64(nil), matches.indexes...), rows: matches.rows, matches: matches, t: t, spec: spec}
	sort.SliceStable(order.indexes, func(i, j int) bool {
		left, right := rows[order.indexes[i]], rows[order.indexes[j]]
		for _, key := range keys {
			compared := compareSorted(spec, key, left[key.Column], right[key.Column])
			if compared != 0 {
				return compared < 0
			}
		}
		return false
	})
	if byID {
		order.descending = descending
		tied := func(left, right map[string]any) bool {
			for _, key := range keys {
				if compareSorted(spec, key, left[key.Column], right[key.Column]) != 0 {
					return false
				}
			}
			return true
		}
		var before int64
		for first := 0; first < len(order.indexes); {
			sample := rows[order.indexes[first]]
			end := first + 1
			for end < len(order.indexes) && tied(sample, rows[order.indexes[end]]) {
				end++
			}
			run := &tiedRows{indexes: order.indexes[first:end], before: before, same: func(row map[string]any) bool { return tied(sample, row) }}
			// The sort above is stable, so a run's cycle rows are in table order.
			for _, index := range run.indexes {
				run.rows += matches.weight(index)
			}
			before += run.rows
			order.ties = append(order.ties, run)
			first = end
		}
	}
	order.before = make([]int64, len(order.indexes))
	var total int64
	for at, index := range order.indexes {
		order.before[at] = total
		total += matches.weight(index)
	}
	orderMutex.Lock()
	defer orderMutex.Unlock()
	if _, found := orderCache[cacheKey]; !found {
		orderCache[cacheKey] = order
		orderKeys = append(orderKeys, cacheKey)
		if len(orderKeys) > orderCacheSize {
			delete(orderCache, orderKeys[0])
			orderKeys = orderKeys[1:]
		}
	}
	return order
}

// walk calls visit with the table row at positions `from` to `to`-1 (from 0) of
// the sorted view.
func (order cycleOrder) walk(from, to int64, visit func(position int64) bool) {
	to = min(to, order.rows)
	if order.ties != nil {
		order.walkTies(from, to, visit)
		return
	}
	for at := sort.Search(len(order.before), func(i int) bool { return order.before[i] > from }) - 1; from < to; at++ {
		index, start := order.indexes[at], order.before[at]
		end := min(to, start+order.matches.weight(index))
		for _, position := range order.matches.copies(index, from-start, end-start) {
			if !visit(position) {
				return
			}
		}
		from = end
	}
}

// tiedRows is a run of rows that tie on every sort column before the order ID.
type tiedRows struct {
	indexes []int64 // its cycle rows, in table order
	before  int64   // rows of the view before the run
	rows    int64
	same    func(row map[string]any) bool // whether a row ties with the run
}

// fewTiedCycleRows is how many cycle rows a run picked by order ID may have for
// its rows to be listed and sorted rather than found block by block.
const fewTiedCycleRows = 64

// tableOrderOf walks a run's rows in the table's order, from place `from` to
// `to`-1 of the run.
func (order cycleOrder) tableOrderOf(run *tiedRows, from, to int64, visit func(position int64) bool) {
	if order.matches.byID == nil {
		cycleMatches{indexes: run.indexes, rows: run.rows}.walk(from, to, visit)
		return
	}
	if len(run.indexes) <= fewTiedCycleRows {
		positions := make([]int64, 0, run.rows)
		for _, index := range run.indexes {
			positions = append(positions, order.matches.copies(index, 0, order.matches.weight(index))...)
		}
		slices.Sort(positions)
		for _, position := range positions[from:min(to, int64(len(positions)))] {
			if !visit(position) {
				return
			}
		}
		return
	}
	order.t.tiedMatches(order.spec, run).walk(from, to, visit)
}

// tiedMatches is a run's rows as a view of their own, `also` being more
// conditions on the order ID.
func (t table) tiedMatches(spec model.QuerySpec, run *tiedRows, also ...idTest) cycleMatches {
	view, ok := t.viewConditionsOf(spec.Search, spec.SearchColumns, spec.Filters, also)
	if !ok || len(view.rows) >= maximumConditions {
		return cycleMatches{}
	}
	bit, keeps := len(view.rows), view.keeps
	view.rows = append(view.rows, run.same)
	view.keeps = func(ids, rows uint64) bool { return rows&(1<<bit) != 0 && keeps(ids, rows) }
	matches, _ := t.matchesOf(view)
	return matches
}

// walkTies is walk for a view whose ties the order ID settles.
func (order cycleOrder) walkTies(from, to int64, visit func(position int64) bool) {
	stopped := false
	for at := sort.Search(len(order.ties), func(i int) bool { return order.ties[i].before+order.ties[i].rows > from }); from < to && !stopped && at < len(order.ties); at++ {
		run := order.ties[at]
		start, end := from-run.before, min(to, run.before+run.rows)-run.before
		if order.descending {
			// The same places counted from the run's far end, last first.
			positions := make([]int64, 0, end-start)
			order.tableOrderOf(run, run.rows-end, run.rows-start, func(position int64) bool {
				positions = append(positions, position)
				return true
			})
			for i := len(positions) - 1; i >= 0 && !stopped; i-- {
				stopped = !visit(positions[i])
			}
		} else {
			order.tableOrderOf(run, start, end, func(position int64) bool {
				stopped = !visit(position)
				return !stopped
			})
		}
		from = run.before + end
	}
}

// visitTies is how many copies of each cycle row are among the rows from
// `from` through `to`-1 of a view whose ties the order ID settles.
func (order cycleOrder) visitTies(from, to int64, visit func(index, copies int64)) {
	to = min(to, order.rows)
	for _, run := range order.ties {
		start, end := max(from-run.before, 0), min(to-run.before, run.rows)
		if start >= end {
			continue
		}
		if start == 0 && end == run.rows {
			for _, index := range run.indexes {
				visit(index, order.matches.weight(index))
			}
			continue
		}
		if order.descending {
			start, end = run.rows-end, run.rows-start
		}
		if order.matches.byID == nil {
			order.t.visitStretch(order.spec, cycleMatches{indexes: run.indexes, rows: run.rows}, start, end, visit)
			continue
		}
		// They are the run's rows between two order numbers.
		var first, last int64
		order.tableOrderOf(run, start, start+1, func(position int64) bool { first = position; return false })
		order.tableOrderOf(run, end-1, end, func(position int64) bool { last = position; return false })
		stretch := order.t.tiedMatches(order.spec, run, betweenTest(first+1, last+1))
		for _, index := range stretch.indexes {
			visit(index, stretch.weight(index))
		}
	}
}

// sortedQuery is a page of the view sorted as a whole. Its cursor is the
// position in the sorted view, so the next page starts where this one ended.
func (t table) sortedQuery(spec model.QuerySpec, start int64, selected []model.Column) model.QueryPage {
	order, _ := t.orderOf(spec)
	if start >= order.rows {
		start = max(0, order.rows-int64(spec.Limit))
	}
	end := min(order.rows, start+int64(spec.Limit))
	projected := make([]map[string]any, 0, end-start)
	rowIDs := make([]string, 0, end-start)
	order.walk(start, end, func(position int64) bool {
		row := t.row(position)
		shown := make(map[string]any, len(selected))
		for _, column := range selected {
			shown[column.Key] = row[column.Key]
		}
		projected = append(projected, shown)
		rowIDs = append(rowIDs, fmt.Sprint(row["order_id"]))
		return true
	})
	page := model.QueryPage{
		Columns: selected, AvailableColumns: t.columns, Rows: projected, RowIDs: rowIDs, ApproximateRows: RowCount,
		Source:  model.DataSource{Identifier: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Database: "DEMO", Schema: "PUBLIC", Table: "RESTAURANT_PERFORMANCE", Type: "TABLE"},
		QueryID: fmt.Sprintf("demo-%x", start+int64(spec.Limit)), ElapsedMS: 42,
		Warehouse: "DEMO_WH", CountMode: "exact", SupportsWarehouseFormulas: true,
		UniqueKey: []string{"order_id"}, DefaultSearchColumns: t.columnKeys(),
	}
	if end < order.rows {
		page.NextCursor = encodeCursor(end)
	}
	if start > 0 {
		page.PreviousCursor = encodeCursor(max(0, start-int64(spec.Limit)))
	}
	return page
}
