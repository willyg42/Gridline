package demo

import (
	"fmt"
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

// cycleOrder is one view's matching cycle rows in sort order, with how many
// table rows come before each.
type cycleOrder struct {
	indexes []int64 // cycle rows, in sort order
	before  []int64 // table rows before each one's copies
	rows    int64   // matching rows of the whole table
	matches cycleMatches
}

var (
	orderMutex sync.Mutex
	orderCache = map[string]cycleOrder{}
	orderKeys  []string
)

const orderCacheSize = 8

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
		columns := []string{spec.Sort}
		for _, key := range spec.ThenBy {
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
	keys := append([]model.SortKey{{Column: spec.Sort, Direction: spec.Direction}}, spec.ThenBy...)
	cacheKey := fmt.Sprintf("%q|%q|%#v|%#v|%#v|%s", spec.Search, spec.SearchColumns, spec.Filters, keys, spec.SortOrders, t.signature)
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
	order := cycleOrder{indexes: append([]int64(nil), matches.indexes...), rows: matches.rows, matches: matches}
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
