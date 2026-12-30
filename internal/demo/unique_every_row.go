package demo

import (
	"context"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// A unique-rows view that shows a column whose values never repeat (Order
// ID) has one group per row, as it would in Snowflake: every row, each
// standing for one row. The demo serves it as the plain rows with a Rows
// count of 1, rather than grouping a billion rows.

// everyRowUnique says whether a unique-rows view shows such a column.
func everyRowUnique(spec model.QuerySpec) bool {
	if !spec.Unique {
		return false
	}
	for _, key := range spec.Columns {
		if key == model.UniqueRowsColumn || strings.HasPrefix(key, "__calculated__") {
			continue
		}
		if _, repeats := demoPeriods[key]; !repeats {
			if _, known := demoColumn(key); known {
				return true
			}
		}
	}
	return false
}

// rowsOfOne is the plain view behind such a view, and whether any row passes
// its filters on the Rows count, which every row meets with a count of 1.
func rowsOfOne(spec model.QuerySpec) (model.QuerySpec, bool) {
	plain := spec
	plain.Unique = false
	plain.Filters = nil
	countColumn := model.Column{Key: model.UniqueRowsColumn, Label: "Rows", Type: "number", Format: "number"}
	passes := true
	for _, filter := range spec.Filters {
		if filter.Column != model.UniqueRowsColumn {
			plain.Filters = append(plain.Filters, filter)
			continue
		}
		if model.ValidateFilter(countColumn, filter) != nil || !RowMatchesFilters(map[string]any{model.UniqueRowsColumn: int64(1)}, []model.Filter{filter}) {
			passes = false
		}
	}
	plain.Columns = nil
	for _, key := range spec.Columns {
		if key != model.UniqueRowsColumn {
			plain.Columns = append(plain.Columns, key)
		}
	}
	// Every count is 1, so ordering by it leaves the rows as they are.
	if plain.Sort == model.UniqueRowsColumn {
		plain.Sort, plain.Direction = "", ""
	}
	plain.ThenBy = nil
	for _, key := range spec.ThenBy {
		if key.Column != model.UniqueRowsColumn {
			plain.ThenBy = append(plain.ThenBy, key)
		}
	}
	if plain.Sort == "" && len(plain.ThenBy) > 0 {
		plain.Sort, plain.Direction = plain.ThenBy[0].Column, plain.ThenBy[0].Direction
		plain.ThenBy = plain.ThenBy[1:]
	}
	return plain, passes
}

var rowsCountColumn = model.Column{Key: model.UniqueRowsColumn, Label: "Rows", Type: "number", Format: "number", Width: 124, Sortable: true}

// everyRowQuery is a page of such a view.
func (provider Provider) everyRowQuery(ctx context.Context, spec model.QuerySpec) (model.QueryPage, error) {
	plain, passes := rowsOfOne(spec)
	if !passes {
		// No row stands for more than one: a "duplicates only" view is empty.
		plain.Filters = append(plain.Filters, model.Filter{Column: "order_id", Operator: "is_blank"})
	}
	page, err := provider.Query(ctx, plain)
	if err != nil {
		return model.QueryPage{}, err
	}
	page.Columns = append(append([]model.Column{}, page.Columns...), rowsCountColumn)
	for _, row := range page.Rows {
		row[model.UniqueRowsColumn] = int64(1)
	}
	return page, nil
}

// everyRowTotals totals such a view: its rows, and a Rows count of 1 each.
func (provider Provider) everyRowTotals(ctx context.Context, spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	plain, passes := rowsOfOne(spec)
	if !passes {
		plain.Filters = append(plain.Filters, model.Filter{Column: "order_id", Operator: "is_blank"})
	}
	var columns []string
	counted := false
	for _, key := range request.Columns {
		if key == model.UniqueRowsColumn {
			counted = true
			continue
		}
		columns = append(columns, key)
	}
	if counted && readsEachNumber(request) {
		return model.Totals{Unavailable: true}, nil
	}
	totals, err := provider.Totals(ctx, plain, model.TotalsRequest{Columns: columns, Rows: request.Rows, Percentiles: request.Percentiles, Spread: request.Spread, Nth: request.Nth, Distinct: request.Distinct})
	if err != nil || !counted || totals.Unavailable {
		return totals, err
	}
	// The other columns' summary, with the Rows count added: 1 on each row.
	rest := model.ColumnTotals{Count: totals.Count, Numbers: totals.Numbers, Sum: totals.Sum, Minimum: totals.Minimum, Maximum: totals.Maximum}
	if len(columns) == 0 {
		rest = model.ColumnTotals{}
	}
	count := model.ColumnTotals{Count: totals.Rows, Numbers: totals.Rows}
	if totals.Rows > 0 {
		rows, one := float64(totals.Rows), 1.0
		count.Sum, count.Minimum, count.Maximum = &rows, &one, &one
	}
	combined := model.CombineTotals(totals.Rows, []model.ColumnTotals{rest, count})
	combined.QueryID = totals.QueryID
	return combined, nil
}
