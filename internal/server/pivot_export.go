package server

import (
	"context"
	"errors"

	"github.com/willyg42/gridline/internal/model"
)

// Full pivot export: "Export full pivot" streams every leaf cell of the pivot,
// one line per combination of row and column fields with each value, instead of
// only the cells the grid shows. It uses the same tickets, limits and download
// route as the full filtered export.

var errPivotExportUnsupported = errors.New("pivot export is not enabled for this data provider")

// validatePivotExport checks a pivot definition and that the provider can
// export it, without running anything.
func validatePivotExport(provider any, spec *model.PivotSpec) error {
	if err := model.ValidatePivotSpec(spec); err != nil {
		return err
	}
	if _, ok := provider.(model.PivotExporter); ok {
		return nil
	}
	if _, ok := provider.(model.TableAggregator); ok {
		return nil
	}
	return errPivotExportUnsupported
}

// openPivotExport streams the pivot from a provider that can, or else builds it
// from grouped queries. That second path is a bounded adapter for providers
// without PivotExporter (the demo): it holds at most the largest pivot grid in
// memory and reports the export as cut short beyond that.
func (app application) openPivotExport(ctx context.Context, provider any, spec model.PivotSpec, limit int64) (model.ExportStream, error) {
	if exporter, ok := provider.(model.PivotExporter); ok {
		return exporter.OpenPivotExport(ctx, spec, limit)
	}
	if _, ok := provider.(model.TableAggregator); !ok {
		return nil, errPivotExportUnsupported
	}
	spec.Limit = int(min(limit, int64(model.MaximumPivotLeafCells)))
	result, err := app.pivotFromAggregates(ctx, spec)
	if err != nil {
		return nil, err
	}
	leaf := result.Leaf
	header := make([]model.ExportColumn, len(leaf.Columns))
	for index, column := range leaf.Columns {
		header[index] = model.ExportColumn{Header: column.Label, Type: column.Type}
	}
	rows := make([][]any, 0, len(leaf.Rows))
	for _, cell := range leaf.Rows {
		row := make([]any, len(leaf.Columns))
		for index, column := range leaf.Columns {
			row[index] = cell[column.Key]
		}
		rows = append(rows, row)
	}
	return &model.SliceExportStream{Header: header, Rows: rows, Cut: leaf.Truncated, QueryText: leaf.QueryID}, nil
}
