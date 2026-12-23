package demo

import (
	"context"

	"github.com/willyg42/gridline/internal/model"
)

// DataEdge answers Ctrl with Up or Down beyond the loaded rows. The demo's
// columns are never blank, so the jump runs to the first or last row of the
// view, counted over the whole table (see cycle.go). Calculated columns are
// worked out in the browser, so those stay with the loaded rows.
func (Provider) DataEdge(_ context.Context, spec model.QuerySpec, request model.DataEdgeRequest) (model.DataEdgeResult, error) {
	if spec.Unique || !validDemoColumn(request.Column) {
		return model.DataEdgeResult{}, model.ErrDataEdgeUnsupported
	}
	rows := RowCount
	if spec.Search != "" || len(spec.Filters) > 0 {
		if dependsOnOrderID(spec.Search, spec.SearchColumns, spec.Filters) {
			return model.DataEdgeResult{}, model.ErrDataEdgeUnsupported
		}
		rows = matchingRowsInCycle(spec.Search, spec.SearchColumns, spec.Filters).rows
	}
	result, _ := model.DataEdgeFromCounts(request, rows, 0)
	return result, nil
}
