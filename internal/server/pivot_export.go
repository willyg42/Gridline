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

var (
	errExportUnsupported = errors.New("export is not enabled for this data provider")
	// errNoWholePeriod is an export that leaves partial periods out of data
	// with no whole period at all.
	errNoWholePeriod = errors.New("leaving partial periods out leaves nothing")
)

// openTicketStream opens what a ticket exports: its rows, or its pivot as
// the pivot is shown. notes are lines for the file's record that are known
// only now (the whole periods kept).
func (app application) openTicketStream(ctx context.Context, provider any, ticket model.ExportTicket) (model.ExportStream, [][2]string, error) {
	if ticket.Pivot == nil {
		exporter, ok := provider.(model.RowExporter)
		if !ok {
			return nil, nil, errExportUnsupported
		}
		stream, err := exporter.OpenExport(ctx, ticket.Spec, ticket.RowLimit)
		return stream, nil, err
	}
	spec := *ticket.Pivot
	var notes [][2]string
	if ticket.PivotOptions.WholePeriods {
		periods, err := wholePeriodsOf(ctx, provider, spec)
		if err != nil {
			return nil, nil, err
		}
		if periods.None {
			return nil, nil, fmt.Errorf("%w: the data covers no whole %s", errNoWholePeriod, periods.Period)
		}
		spec.PivotFilters = append(append([]model.Filter(nil), spec.PivotFilters...), periods.Filters()...)
		if err := model.ValidatePivotSpec(&spec); err != nil {
			return nil, nil, err
		}
		notes = append(notes, [2]string{"Partial periods", wholePeriodsText(periods)})
	}
	stream, err := app.openPivotExport(ctx, provider, spec, ticket.RowLimit)
	if err != nil {
		return nil, nil, err
	}
	stream = withMeasureHeaders(stream, ticket.MeasureNames, len(spec.Measures))
	return withValueColumns(stream, ticket.PivotOptions.Values, len(spec.Measures)), notes, nil
}

// wholePeriodsOf works out, from the first and last date of the rows the
// pivot reads, which of its weeks, months, quarters or years are whole. It
// asks the warehouse for the dates with a one-row total, as the pivot on
// screen learns them from its grand total.
func wholePeriodsOf(ctx context.Context, provider any, spec model.PivotSpec) (model.WholePeriods, error) {
	spans := model.PivotSpans(spec)
	if len(spans) == 0 {
		return model.WholePeriods{}, nil
	}
	aggregator, ok := provider.(model.TableAggregator)
	if !ok {
		return model.WholePeriods{}, errExportUnsupported
	}
	result, err := aggregator.Aggregate(ctx, model.AggregateSpec{
		Source: spec.Source, Search: spec.Search, SearchColumns: spec.SearchColumns, Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns,
		Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 1, Spans: spans,
	})
	if err != nil {
		return model.WholePeriods{}, err
	}
	return model.WholePeriodsOf(append(append([]string(nil), spec.Rows...), spec.Columns...), result.Spans), nil
}

// wholePeriodsText says what an export that leaves partial periods out
// covers: "left out: whole months only, 2025-11-01 to 2026-09-30".
func wholePeriodsText(periods model.WholePeriods) string {
	if len(periods.Kept) == 0 {
		return "left out (there were none)"
	}
	parts := make([]string, 0, len(periods.Kept))
	for _, period := range periods.Kept {
		parts = append(parts, fmt.Sprintf("whole %ss only, %s to %s", period.Period, period.First, period.Last))
	}
	return "left out: " + strings.Join(parts, "; ")
}

// valueColumnsExport writes the value columns a pivot shows instead of the
// summaries the warehouse returns: a summary may appear twice, under its own
// name, or shown against another summary of the same line (a difference, a
// % difference, a % of it). The summaries are the last columns of a pivot
// export.
type valueColumnsExport struct {
	model.ExportStream
	values  []model.PivotExportValue
	first   int
	columns []model.ExportColumn
	row     []any
}

func withValueColumns(stream model.ExportStream, values []model.PivotExportValue, measures int) model.ExportStream {
	source := stream.Columns()
	first := len(source) - measures
	if first < 0 || len(values) == 0 {
		return stream
	}
	columns := append([]model.ExportColumn(nil), source[:first]...)
	for _, value := range values {
		column := source[first+value.Measure]
		if value.Name != "" {
			column.Header = value.Name
		}
		if value.Kind != "" {
			column.Type = "number"
		}
		columns = append(columns, column)
	}
	return &valueColumnsExport{ExportStream: stream, values: values, first: first, columns: columns, row: make([]any, len(columns))}
}

func (export *valueColumnsExport) Columns() []model.ExportColumn { return export.columns }

func (export *valueColumnsExport) Next() ([]any, bool, error) {
	source, ok, err := export.ExportStream.Next()
	if !ok || err != nil {
		return source, ok, err
	}
	if len(source) < export.first+1 {
		return nil, false, errors.New("a pivot export line is shorter than its columns")
	}
	copy(export.row, source[:export.first])
	summaries := source[export.first:]
	for index, value := range export.values {
		if value.Measure >= len(summaries) || value.CompareTo >= len(summaries) {
			return nil, false, errors.New("a pivot export line is shorter than its columns")
		}
		if value.Kind == "" {
			export.row[export.first+index] = summaries[value.Measure]
			continue
		}
		number, numberOK := numericValue(summaries[value.Measure])
		other, otherOK := numericValue(summaries[value.CompareTo])
		export.row[export.first+index] = model.ShownValue(value.Kind, number, other, numberOK, otherOK)
	}
	return export.row, true, nil
}
