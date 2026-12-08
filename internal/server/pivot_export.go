package server

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/willyg42/gridline/internal/model"
)

// Full pivot export: "Export full pivot" streams every leaf cell of the pivot,
// one line per combination of row and column fields with each value, instead of
// only the cells the grid shows. It uses the same tickets, limits and download
// route as the full filtered export.

var errPivotExportUnsupported = errors.New("pivot export is not enabled for this data provider")

const maximumMeasureNameLength = 80

// measureHeaders checks the custom value names sent with a pivot export: at
// most one per value, each trimmed and at most 80 characters. "" keeps the
// value's own name.
func measureHeaders(names []string, measures int) ([]string, error) {
	if len(names) > measures {
		return nil, errors.New("there are more value names than values")
	}
	cleaned := make([]string, len(names))
	for index, name := range names {
		name = strings.TrimSpace(name)
		if utf8.RuneCountInString(name) > maximumMeasureNameLength {
			return nil, fmt.Errorf("a value name may be at most %d characters", maximumMeasureNameLength)
		}
		cleaned[index] = name
	}
	return cleaned, nil
}

// namedExport replaces the headers of the value columns, which are the last
// columns of a pivot export, with the names the person gave them.
type namedExport struct {
	model.ExportStream
	columns []model.ExportColumn
}

func (export namedExport) Columns() []model.ExportColumn { return export.columns }

func withMeasureHeaders(stream model.ExportStream, names []string, measures int) model.ExportStream {
	columns := append([]model.ExportColumn(nil), stream.Columns()...)
	first := len(columns) - measures
	if first < 0 || !slices.ContainsFunc(names, func(name string) bool { return name != "" }) {
		return stream
	}
	for index, name := range names {
		if name != "" {
			columns[first+index].Header = name
		}
	}
	return namedExport{ExportStream: stream, columns: columns}
}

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
