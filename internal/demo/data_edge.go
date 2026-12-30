package demo

import (
	"context"

	"github.com/willyg42/gridline/internal/model"
)

// DataEdge answers Ctrl with Up or Down beyond the loaded rows. The demo's
// columns are never blank, so the jump runs to the first or last row of the
// view, counted over the whole table (see cycle.go). A calculated column can
// be blank, so a jump along one stays with the loaded rows.
func (provider Provider) DataEdge(_ context.Context, spec model.QuerySpec, request model.DataEdgeRequest) (model.DataEdgeResult, error) {
	spec, w, err := provider.ruled(spec)
	if err == nil {
		err = w.Check(request.Column)
	}
	if err != nil {
		return model.DataEdgeResult{}, err
	}
	if small, err := isSmallTable(spec.Source); err != nil || small {
		return model.DataEdgeResult{}, smallTableError(err)
	}
	if _, generated := demoColumn(request.Column); spec.Unique || !generated {
		return model.DataEdgeResult{}, model.ErrDataEdgeUnsupported
	}
	rows := RowCount
	if spec.Search != "" || len(spec.Filters) > 0 {
		t, err := tableFor(spec.CalculatedColumns)
		if err != nil {
			return model.DataEdgeResult{}, err
		}
		matches, placed := t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters)
		if !placed {
			return model.DataEdgeResult{}, model.ErrDataEdgeUnsupported
		}
		rows = matches.rows
	}
	result, _ := model.DataEdgeFromCounts(request, rows, 0)
	return result, nil
}
