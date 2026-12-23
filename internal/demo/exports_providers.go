package demo

import (
	"context"
	"errors"
	"fmt"

	"github.com/willyg42/gridline/internal/model"
)

// ---- Demo provider -------------------------------------------------------

// ExportCap keeps the demo quick: it generates rows on demand.
const ExportCap = 5000

type demoExport struct {
	table     table
	columns   []model.Column
	spec      model.QuerySpec
	limit     int64
	scan      int64
	emitted   int64
	truncated bool
	done      bool
}

func (provider Provider) ValidateExport(_ context.Context, spec model.QuerySpec) error {
	_, err := provider.openDemoExport(spec, 1)
	return err
}

func (provider Provider) OpenExport(_ context.Context, spec model.QuerySpec, limit int64) (model.ExportStream, error) {
	return provider.openDemoExport(spec, min(limit, ExportCap))
}

func (Provider) openDemoExport(spec model.QuerySpec, limit int64) (*demoExport, error) {
	if spec.Source != "" && spec.Source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return nil, errors.New("unknown demo source")
	}
	if spec.Unique {
		return nil, errors.New("The demo exports source rows only; unique rows export from Snowflake tables")
	}
	t, err := tableFor(spec.CalculatedColumns)
	if err != nil {
		return nil, err
	}
	for _, filter := range spec.Filters {
		column, ok := t.column(filter.Column)
		if !ok {
			return nil, fmt.Errorf("unknown filter column %q", filter.Column)
		}
		if err := model.ValidateFilter(column, filter); err != nil {
			return nil, err
		}
	}
	selected, err := t.selectColumns(spec.Columns)
	if err != nil {
		return nil, err
	}
	// The demo exports in order-id order; other sort orders apply to the live
	// provider.
	return &demoExport{table: t, columns: selected, spec: spec, limit: limit}, nil
}

func (export *demoExport) Columns() []model.ExportColumn {
	columns := make([]model.ExportColumn, len(export.columns))
	for index, column := range export.columns {
		header := column.Key
		if column.Calculated {
			header = column.Label
		}
		columns[index] = model.ExportColumn{Header: header, Type: column.Type}
	}
	return columns
}

func (export *demoExport) Next() ([]any, bool, error) {
	if export.done {
		return nil, false, nil
	}
	for export.scan < RowCount {
		row := export.table.row(export.scan)
		export.scan++
		if (export.spec.Search != "" && !rowMatches(row, export.spec.Search, export.spec.SearchColumns)) || !RowMatchesFilters(row, export.spec.Filters) {
			continue
		}
		if export.emitted >= export.limit {
			export.truncated, export.done = true, true
			return nil, false, nil
		}
		export.emitted++
		values := make([]any, len(export.columns))
		for index, column := range export.columns {
			values[index] = row[column.Key]
		}
		return values, true, nil
	}
	export.done = true
	return nil, false, nil
}

func (export *demoExport) Truncated() bool { return export.truncated }

func (export *demoExport) QueryID() string { return "demo-export" }

func (export *demoExport) Close() error { return nil }
