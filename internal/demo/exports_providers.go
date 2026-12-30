package demo

import (
	"context"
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
	// started and placed say whether the matching rows were looked for and
	// found; positions are those still to write.
	started, placed bool
	positions       []int64
}

func (provider Provider) ValidateExport(_ context.Context, spec model.QuerySpec) error {
	spec, _, err := provider.ruled(spec)
	if err != nil {
		return err
	}
	if small, err := isSmallTable(spec.Source); err == nil && small {
		_, err := smallTableExport(spec, 1)
		return err
	}
	_, err = provider.openDemoExport(spec, 1)
	return err
}

func (provider Provider) OpenExport(_ context.Context, spec model.QuerySpec, limit int64) (model.ExportStream, error) {
	spec, _, err := provider.ruled(spec)
	if err != nil {
		return nil, err
	}
	if small, err := isSmallTable(spec.Source); err == nil && small {
		return smallTableExport(spec, min(limit, ExportCap))
	}
	return provider.openDemoExport(spec, min(limit, ExportCap))
}

// smallTableExport writes a small demo table (Sales targets): its matching
// rows, sorted and with the chosen columns, as a page of the grid reads
// them. It has a handful of rows, so one exact page holds them all.
func smallTableExport(spec model.QuerySpec, limit int64) (model.ExportStream, error) {
	t, err := tableIn(spec.Source, spec.CalculatedColumns)
	if err != nil {
		return nil, err
	}
	spec.Cursor = ""
	spec.Limit = int(max(1, limit))
	page, err := t.fixedQuery(spec)
	if err != nil {
		return nil, err
	}
	header := make([]model.ExportColumn, len(page.Columns))
	for index, column := range page.Columns {
		header[index] = model.ExportColumn{Header: column.Key, Label: column.Label, Type: column.Type}
		if column.Calculated {
			header[index].Header = column.Label
		}
	}
	rows := make([][]any, len(page.Rows))
	for at, row := range page.Rows {
		rows[at] = make([]any, len(page.Columns))
		for index, column := range page.Columns {
			rows[at][index] = row[column.Key]
		}
	}
	return &model.SliceExportStream{Header: header, Rows: rows, Cut: page.NextCursor != "", QueryText: page.QueryID}, nil
}

func (Provider) openDemoExport(spec model.QuerySpec, limit int64) (*demoExport, error) {
	if small, err := isSmallTable(spec.Source); err != nil || small {
		return nil, smallTableError(err)
	}
	if spec.Unique {
		return nil, model.ShownError{Message: "The demo exports source rows only; unique rows export from Snowflake tables"}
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
		columns[index] = model.ExportColumn{Header: header, Label: column.Label, Type: column.Type}
	}
	return columns
}

func (export *demoExport) Next() ([]any, bool, error) {
	if export.done {
		return nil, false, nil
	}
	if !export.started {
		// Start at the first match: order ORD-0999999999 is a billion rows in.
		export.started = true
		if matches, placed := export.table.matchingRows(export.spec.Search, export.spec.SearchColumns, export.spec.Filters); placed && matches.byID != nil {
			export.placed = true
			// One row more than the limit, to tell a cut from an end.
			matches.walk(0, export.limit+1, func(position int64) bool {
				export.positions = append(export.positions, position)
				return true
			})
		}
	}
	for export.scan < RowCount {
		if export.placed {
			if len(export.positions) == 0 {
				break
			}
			export.scan, export.positions = export.positions[0], export.positions[1:]
		}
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
