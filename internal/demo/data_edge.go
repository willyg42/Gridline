package demo

import (
	"context"

	"github.com/willyg42/gridline/internal/model"
)

// DataEdge answers Ctrl with Up or Down beyond the loaded rows. The demo's
// columns are never blank, so the jump runs to the first or last row. A
// filtered or searched view has no cheap row count here, and calculated
// columns are worked out in the browser, so those stay with the loaded rows.
func (Provider) DataEdge(_ context.Context, spec model.QuerySpec, request model.DataEdgeRequest) (model.DataEdgeResult, error) {
	if spec.Unique || spec.Search != "" || len(spec.Filters) > 0 || !validDemoColumn(request.Column) {
		return model.DataEdgeResult{}, model.ErrDataEdgeUnsupported
	}
	result, _ := model.DataEdgeFromCounts(request, RowCount, 0)
	return result, nil
}
