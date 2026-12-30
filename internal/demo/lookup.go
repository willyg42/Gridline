package demo

import (
	"context"
	"strconv"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

const (
	lookupOrderReason   = "the demo cannot place rows that a column worked out from Order ID sorts, searches or filters"
	lookupFormulaReason = "the demo cannot look through a column worked out from Order ID, which differs on every row"
)

// Lookup finds the first row of a view, in the order its pages show, whose
// column equals the value. Every column but the order ID repeats (see
// cycle.go), so the first match is found among one cycle's rows and the places
// of their copies; an order ID names its one row. The answer is exact, or says
// why there is none: never "not found" for rows that were not looked at.
func (provider Provider) Lookup(ctx context.Context, spec model.QuerySpec, request model.LookupRequest) (model.LookupResult, error) {
	spec, w, err := provider.ruled(spec)
	if err == nil {
		err = w.Check(append([]string{request.Column}, request.Returns...)...)
	}
	if err != nil {
		return model.LookupResult{}, err
	}
	if len(request.Values) > 0 {
		return provider.lookupEach(ctx, spec, request)
	}
	if request.Position {
		return provider.lookupPosition(ctx, spec, request)
	}
	small, err := isSmallTable(spec.Source)
	if err != nil {
		return model.LookupResult{}, err
	}
	if everyRowUnique(spec) && !small {
		plain, passes := rowsOfOne(spec)
		if !passes {
			return model.LookupResult{}, nil
		}
		return provider.Lookup(ctx, plain, request)
	}
	if spec.Unique && !small {
		groups, _, err := uniqueGroups(ctx, spec)
		if err != nil {
			return model.LookupResult{}, err
		}
		return firstLookedUp(groups, request), nil
	}
	t, err := tableIn(spec.Source, spec.CalculatedColumns)
	if err != nil {
		return model.LookupResult{}, err
	}
	for _, column := range append([]string{request.Column}, request.Returns...) {
		if !t.has(column) {
			return model.LookupResult{Unavailable: true}, nil
		}
	}
	if small {
		if spec.Unique {
			return model.LookupResult{Unavailable: true}, nil
		}
		matching := t.fixedMatching(spec)
		rows := make([]map[string]any, len(matching))
		for index := range matching {
			rows[index] = matching[index].row
		}
		return firstLookedUp(rows, request), nil
	}
	if request.Column == "order_id" {
		// One row at most has it, so all there is to ask is whether the view
		// shows that row.
		text, _ := request.Value.(string)
		number, err := strconv.ParseInt(strings.TrimPrefix(strings.ToUpper(strings.TrimSpace(text)), "ORD-"), 10, 64)
		if err != nil || number < 1 || number > RowCount {
			return model.LookupResult{}, nil
		}
		row := t.row(number - 1)
		if (spec.Search != "" && !rowMatches(row, spec.Search, spec.SearchColumns)) || !RowMatchesFilters(row, spec.Filters) {
			return model.LookupResult{}, nil
		}
		return firstLookedUp([]map[string]any{row}, request), nil
	}
	if t.readsOrderID(request.Column) {
		return model.LookupResult{Unavailable: true, Reason: lookupFormulaReason}, nil
	}
	position, found, placed := t.firstWhere(spec, func(row map[string]any) bool {
		return model.LookupMatches(row[request.Column], request.Value)
	})
	if err := ctx.Err(); err != nil {
		return model.LookupResult{}, err
	}
	if !placed {
		return model.LookupResult{Unavailable: true, Reason: lookupOrderReason}, nil
	}
	if !found {
		return model.LookupResult{}, nil
	}
	return firstLookedUp([]map[string]any{t.row(position)}, request), nil
}

// numberingReason is why the demo does not say where a row of a view is.
const numberingReason = "the demo numbers the rows of a large table only in its own order, without search, filters or unique rows, and finds the first match"

// lookupPosition is a lookup that says where the row is too, counted from 1 in
// the order of the view's pages.
func (provider Provider) lookupPosition(ctx context.Context, spec model.QuerySpec, request model.LookupRequest) (model.LookupResult, error) {
	small, err := isSmallTable(spec.Source)
	if err != nil {
		return model.LookupResult{}, err
	}
	plain := request
	plain.Position, plain.Last = false, false
	if small {
		if spec.Unique {
			return model.LookupResult{Unavailable: true, Reason: numberingReason}, nil
		}
		t, err := tableIn(spec.Source, spec.CalculatedColumns)
		if err != nil {
			return model.LookupResult{}, err
		}
		matching := t.fixedMatching(spec)
		for step := range matching {
			index := step
			if request.Last {
				index = len(matching) - 1 - step
			}
			if model.LookupMatches(matching[index].row[request.Column], request.Value) {
				result := firstLookedUp([]map[string]any{matching[index].row}, plain)
				result.Position = int64(index) + 1
				return result, nil
			}
		}
		return model.LookupResult{}, nil
	}
	if request.Last || spec.Unique || spec.Search != "" || len(spec.Filters) > 0 || (spec.Sort != "" && spec.Sort != "order_id") {
		return model.LookupResult{Unavailable: true, Reason: numberingReason}, nil
	}
	t, err := tableIn(spec.Source, spec.CalculatedColumns)
	if err != nil {
		return model.LookupResult{}, err
	}
	for _, column := range append([]string{request.Column}, request.Returns...) {
		if !t.has(column) {
			return model.LookupResult{Unavailable: true}, nil
		}
	}
	var position int64
	if request.Column == "order_id" {
		text, _ := request.Value.(string)
		number, err := strconv.ParseInt(strings.TrimPrefix(strings.ToUpper(strings.TrimSpace(text)), "ORD-"), 10, 64)
		if err != nil || number < 1 || number > RowCount {
			return model.LookupResult{}, nil
		}
		position = number - 1
	} else {
		if t.readsOrderID(request.Column) {
			return model.LookupResult{Unavailable: true, Reason: lookupFormulaReason}, nil
		}
		at, found, placed := t.firstWhere(spec, func(row map[string]any) bool {
			return model.LookupMatches(row[request.Column], request.Value)
		})
		if err := ctx.Err(); err != nil {
			return model.LookupResult{}, err
		}
		if !placed {
			return model.LookupResult{Unavailable: true, Reason: lookupOrderReason}, nil
		}
		if !found {
			return model.LookupResult{}, nil
		}
		position = at
	}
	result := firstLookedUp([]map[string]any{t.row(position)}, plain)
	result.Position = position + 1
	if spec.Sort == "order_id" && spec.Direction == "desc" {
		result.Position = RowCount - position
	}
	return result, nil
}

// firstLookedUp is the first of the rows whose column equals the value.
func firstLookedUp(rows []map[string]any, request model.LookupRequest) model.LookupResult {
	for _, row := range rows {
		if !model.LookupMatches(row[request.Column], request.Value) {
			continue
		}
		values := make([]any, len(request.Returns))
		for position, column := range request.Returns {
			values[position] = row[column]
		}
		return model.LookupResult{Found: true, Values: values}
	}
	return model.LookupResult{}
}

// firstWhere is the table row (from 0) of the first row of a view, in its
// order, that `wanted` keeps; wanted reads no column worked out from the order
// ID. placed is false for a view the demo cannot lay over the whole table.
func (t table) firstWhere(spec model.QuerySpec, wanted func(row map[string]any) bool) (position int64, found, placed bool) {
	if spec.Sort != "" && spec.Sort != "order_id" {
		if !t.sortsAsAWhole(spec) {
			return 0, false, false
		}
		order := t.sortedCycle(spec)
		for _, run := range order.ties {
			// Ties are in order ID order, so the run's first wanted copy, or
			// its last, is the answer.
			for _, index := range run.indexes {
				weight := order.matches.weight(index)
				if weight == 0 || !wanted(t.row(index)) {
					continue
				}
				copyAt := int64(0)
				if order.descending {
					copyAt = weight - 1
				}
				at := order.matches.copies(index, copyAt, copyAt+1)[0]
				if !found || (at > position) == order.descending {
					position, found = at, true
				}
			}
			if found {
				return position, true, true
			}
		}
		if order.ties != nil {
			return 0, false, true
		}
		for _, index := range order.indexes {
			if order.matches.weight(index) > 0 && wanted(t.row(index)) {
				return order.matches.copies(index, 0, 1)[0], true, true
			}
		}
		return 0, false, true
	}
	// In the table's own order, or its reverse: the wanted rows are a view of
	// their own, and the answer is its first or last row.
	view, ok := t.viewConditionsOf(spec.Search, spec.SearchColumns, spec.Filters, nil)
	if !ok || len(view.rows) == maximumConditions {
		return 0, false, false
	}
	bit := len(view.rows)
	keeps := view.keeps
	view.rows = append(view.rows, wanted)
	view.keeps = func(ids, rows uint64) bool { return rows&(1<<bit) != 0 && keeps(ids, rows) }
	matches, ok := t.matchesOf(view)
	if !ok {
		return 0, false, false
	}
	if matches.rows == 0 {
		return 0, false, true
	}
	if spec.Sort == "order_id" && spec.Direction == "desc" {
		return matches.tablePosition(matches.rows - 1), true, true
	}
	return matches.tablePosition(0), true, true
}
