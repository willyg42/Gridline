package demo

import (
	"context"
	"fmt"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// FindNext finds the next demo row with a cell that contains the text. The
// demo's rows are worked out from their number, so only its default order can
// be searched beyond the loaded rows; other views stay with the loaded rows.
func (provider Provider) FindNext(ctx context.Context, spec model.QuerySpec, request model.FindRequest) (model.FindResult, error) {
	spec, w, err := provider.ruled(spec)
	if err != nil {
		return model.FindResult{}, err
	}
	request.Columns = w.Keep(request.Columns)
	if small, err := isSmallTable(spec.Source); err != nil || small {
		return model.FindResult{}, smallTableError(err)
	}
	sorted := (spec.Sort != "" && spec.Sort != "order_id") || spec.Direction == "desc" || len(spec.ThenBy) > 0
	if sorted || spec.Unique || spec.Search != "" || len(spec.Filters) > 0 {
		return model.FindResult{}, model.ErrDataEdgeUnsupported
	}
	t, err := tableFor(spec.CalculatedColumns)
	if err != nil {
		return model.FindResult{}, err
	}
	columns := make([]string, 0, len(request.Columns))
	for _, column := range request.Columns {
		if t.has(column) {
			columns = append(columns, column)
		}
	}
	if len(columns) == 0 {
		return model.FindResult{}, model.ErrDataEdgeUnsupported
	}
	needle := strings.ToLower(request.Text)
	offset, length := model.FindWindow(request, RowCount)
	matched := func(index int) bool {
		row := t.row(offset + int64(index))
		for _, column := range columns {
			if strings.Contains(strings.ToLower(fmt.Sprint(row[column])), needle) {
				return true
			}
		}
		return false
	}
	if err := ctx.Err(); err != nil {
		return model.FindResult{}, err
	}
	return model.FindInWindow(request, RowCount, offset, length, matched), nil
}
