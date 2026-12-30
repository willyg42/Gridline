package demo

import (
	"context"

	"github.com/willyg42/gridline/internal/model"
)

// A stretch of a demo view (rows 500,000 to 503,000 of it, sorted, searched
// and filtered as it is) is the rows its pages show at those positions, so
// their totals are read from the same order the pages are.

const (
	orderIDOrderReason   = "the demo cannot place rows that a column worked out from Order ID sorts, searches or filters; use another column"
	orderIDFormulaReason = "the demo cannot total this many rows of a column worked out from Order ID; select fewer"
)

// viewOrder is the rows of a view in the order its pages show them.
type viewOrder struct {
	rows int64
	// walk calls visit with the table row at positions from through to-1 of the
	// view, all from 0, until it returns false.
	walk func(from, to int64, visit func(position int64) bool)
	// visitCycle calls visit with each cycle row of the view and how many of
	// its copies are among the positions from through to-1.
	visitCycle func(from, to int64, visit func(index, copies int64))
}

// orderOf is the view's order, or false when its pages are not one order laid
// over the whole table: those that a column worked out from the order ID sorts,
// searches or filters are read a page at a time.
func (t table) orderOf(spec model.QuerySpec) (viewOrder, bool) {
	matches, placed := t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters)
	if !placed {
		return viewOrder{}, false
	}
	if spec.Sort == "" || spec.Sort == "order_id" {
		tableOrder := viewOrder{rows: matches.rows, walk: matches.walk, visitCycle: func(from, to int64, visit func(index, copies int64)) {
			t.visitStretch(spec, matches, from, to, visit)
		}}
		if spec.Direction != "desc" || spec.Sort == "" {
			return tableOrder, true
		}
		return tableOrder.backwards(), true
	}
	if !t.sortsAsAWhole(spec) {
		return viewOrder{}, false
	}
	order := t.sortedCycle(spec)
	return viewOrder{rows: order.rows, walk: order.walk, visitCycle: func(from, to int64, visit func(index, copies int64)) {
		if order.ties != nil {
			order.visitTies(from, to, visit)
			return
		}
		for at, index := range order.indexes {
			start := order.before[at]
			end := start + matches.weight(index)
			if copies := min(end, to) - max(start, from); copies > 0 {
				visit(index, copies)
			}
		}
	}}, true
}

// visitStretch visits the cycle rows among rows `from` through `to`-1 of a view
// in the table's own order.
func (t table) visitStretch(spec model.QuerySpec, matches cycleMatches, from, to int64, visit func(index, copies int64)) {
	to = min(to, matches.rows)
	if from >= to {
		return
	}
	if matches.byID != nil {
		// They are the view's rows between two order numbers.
		between := betweenTest(matches.tablePosition(from)+1, matches.tablePosition(to-1)+1)
		stretch, _ := t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters, between)
		for _, index := range stretch.indexes {
			visit(index, stretch.weight(index))
		}
		return
	}
	// Row k of the view is a copy of the cycle's matching row k%per.
	per := int64(len(matches.indexes))
	before := func(end, place int64) int64 {
		copies := end / per
		if place < end%per {
			copies++
		}
		return copies
	}
	for place, index := range matches.indexes {
		if copies := before(to, int64(place)) - before(from, int64(place)); copies > 0 {
			visit(index, copies)
		}
	}
}

// backwards is the same rows, last first.
func (order viewOrder) backwards() viewOrder {
	return viewOrder{rows: order.rows, walk: func(from, to int64, visit func(position int64) bool) {
		to = min(to, order.rows)
		if from >= to {
			return
		}
		positions := make([]int64, 0, to-from)
		order.walk(order.rows-to, order.rows-from, func(position int64) bool { positions = append(positions, position); return true })
		for at := len(positions) - 1; at >= 0; at-- {
			if !visit(positions[at]) {
				return
			}
		}
	}, visitCycle: func(from, to int64, visit func(index, copies int64)) {
		order.visitCycle(max(0, order.rows-to), order.rows-from, visit)
	}}
}

// stretchTotals sums columns over rows From through To of a view. A stretch no
// longer than a cycle is read row by row; a longer one from the cycle, each of
// its rows counted as often as it appears.
func (t table) stretchTotals(ctx context.Context, spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	for _, key := range totalsColumns(request) {
		if !t.has(key) {
			return model.Totals{Unavailable: true}, nil
		}
	}
	order, ok := t.orderOf(spec)
	if !ok {
		return model.Totals{Unavailable: true, Reason: orderIDOrderReason}, nil
	}
	from, to := max(0, request.Rows.From-1), min(request.Rows.To, order.rows)
	byRow := to-from <= demoPeriod
	if !byRow {
		for _, key := range totalsColumns(request) {
			// The order ID itself is text on every row, so any row counts alike.
			if t.readsOrderID(key) && (key != "order_id" || len(request.When) > 0) {
				return model.Totals{Unavailable: true, Reason: orderIDFormulaReason}, nil
			}
		}
	}
	// The order holds only rows the search and filters keep.
	plain := model.QuerySpec{Source: spec.Source, CalculatedColumns: spec.CalculatedColumns}
	totals, err := t.rowTotals(plain, request, func(each func(map[string]any, int64)) {
		if !byRow {
			order.visitCycle(from, to, func(index, copies int64) { each(t.row(index), copies) })
			return
		}
		order.walk(from, to, func(position int64) bool {
			each(t.row(position), 1)
			return ctx.Err() == nil
		})
	})
	if err == nil {
		err = ctx.Err()
	}
	return totals, err
}

// fixedStretchTotals is the same for a small table, whose view is read whole.
func (t table) fixedStretchTotals(spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	matching := t.fixedMatching(spec)
	from, to := request.Rows.From-1, min(request.Rows.To, int64(len(matching)))
	return t.rowTotals(model.QuerySpec{}, request, func(each func(map[string]any, int64)) {
		for position := from; position < to; position++ {
			each(matching[position].row, 1)
		}
	})
}
