package main

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/snowflakedb/gosnowflake/v2"
)

// ---- Demo provider -------------------------------------------------------

// demoExportCap keeps the demo quick: it generates rows on demand.
const demoExportCap = 5000

type demoExport struct {
	columns   []Column
	spec      QuerySpec
	limit     int64
	scan      int64
	emitted   int64
	truncated bool
	done      bool
}

func (provider DemoProvider) ValidateExport(_ context.Context, spec QuerySpec) error {
	_, err := provider.openDemoExport(spec, 1)
	return err
}

func (provider DemoProvider) OpenExport(_ context.Context, spec QuerySpec, limit int64) (ExportStream, error) {
	return provider.openDemoExport(spec, min(limit, demoExportCap))
}

func (DemoProvider) openDemoExport(spec QuerySpec, limit int64) (*demoExport, error) {
	if spec.Source != "" && spec.Source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return nil, errors.New("unknown demo source")
	}
	for _, filter := range spec.Filters {
		column, ok := demoColumn(filter.Column)
		if !ok {
			return nil, fmt.Errorf("unknown filter column %q", filter.Column)
		}
		if err := validateFilter(column, filter); err != nil {
			return nil, err
		}
	}
	selected, err := selectDemoColumns(spec.Columns)
	if err != nil {
		return nil, err
	}
	// The demo exports in order-id order; other sort orders apply to the live
	// provider.
	return &demoExport{columns: selected, spec: spec, limit: limit}, nil
}

func (export *demoExport) Columns() []ExportColumn {
	columns := make([]ExportColumn, len(export.columns))
	for index, column := range export.columns {
		columns[index] = ExportColumn{Header: column.Key, Type: column.Type}
	}
	return columns
}

func (export *demoExport) Next() ([]any, bool, error) {
	if export.done {
		return nil, false, nil
	}
	for export.scan < demoRowCount {
		row := demoRow(export.scan)
		export.scan++
		if (export.spec.Search != "" && !rowMatches(row, export.spec.Search)) || !rowMatchesFilters(row, export.spec.Filters) {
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
func (export *demoExport) Close() error    { return nil }

// ---- Snowflake provider --------------------------------------------------

type snowflakeExport struct {
	rows      *sql.Rows
	cancel    context.CancelFunc
	plan      offsetQueryPlan
	columns   []ExportColumn
	limit     int64
	emitted   int64
	truncated bool
	done      bool
	queryIDs  <-chan string
}

func (provider *SnowflakeProvider) exportSpec(spec QuerySpec, limit int64) (QuerySpec, error) {
	if limit < 1 || limit > maxExportRowLimit {
		return QuerySpec{}, fmt.Errorf("an export is limited to %d rows", maxExportRowLimit)
	}
	spec.Cursor = ""
	spec.Limit = int(limit)
	// A fixed order keeps the file reproducible when the grid has no sort.
	if spec.Sort == "" && len(provider.cursorColumns) > 0 {
		spec.Sort = provider.cursorColumns[0].name
	}
	return spec, nil
}

func (provider *SnowflakeProvider) ValidateExport(parent context.Context, spec QuerySpec) error {
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err != nil {
		return err
	}
	planSpec, err := scoped.exportSpec(spec, 1)
	if err != nil {
		return err
	}
	_, err = scoped.buildOffsetQueryPlan(planSpec)
	return err
}

func (provider *SnowflakeProvider) OpenExport(parent context.Context, spec QuerySpec, limit int64) (ExportStream, error) {
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err != nil {
		return nil, err
	}
	planSpec, err := scoped.exportSpec(spec, limit)
	if err != nil {
		return nil, err
	}
	plan, err := scoped.buildOffsetQueryPlan(planSpec)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(parent)
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	rows, err := scoped.db.QueryContext(ctx, plan.SQL, plan.Args...)
	if err != nil {
		cancel()
		return nil, fmt.Errorf("export from Snowflake: %w", err)
	}
	columns := make([]ExportColumn, 0, len(plan.Projections))
	for _, projection := range plan.Projections {
		if projection.returned {
			header := projection.column.Key
			if projection.column.Calculated {
				header = projection.column.Label
			}
			columns = append(columns, ExportColumn{Header: header, Type: projection.column.Type})
		}
	}
	return &snowflakeExport{rows: rows, cancel: cancel, plan: plan, columns: columns, limit: limit, queryIDs: queryIDs}, nil
}

func (export *snowflakeExport) Columns() []ExportColumn { return export.columns }

func (export *snowflakeExport) Next() ([]any, bool, error) {
	if export.done {
		return nil, false, nil
	}
	if !export.rows.Next() {
		export.done = true
		if err := export.rows.Err(); err != nil {
			return nil, false, fmt.Errorf("read Snowflake rows: %w", err)
		}
		return nil, false, nil
	}
	// The plan asks for one row more than the limit, so seeing it means the
	// result was cut short.
	if export.emitted >= export.limit {
		export.truncated, export.done = true, true
		return nil, false, nil
	}
	values, err := scanRowValues(export.rows, len(export.plan.Projections))
	if err != nil {
		return nil, false, err
	}
	row := make([]any, 0, len(export.columns))
	for index, value := range values {
		projection := export.plan.Projections[index]
		if projection.returned {
			row = append(row, normalizeSnowflakeDisplayValue(value, projection.column.Format))
		}
	}
	export.emitted++
	return row, true, nil
}

func (export *snowflakeExport) Truncated() bool { return export.truncated }

func (export *snowflakeExport) QueryID() string { return receivedQueryID(export.queryIDs) }

func (export *snowflakeExport) Close() error {
	err := export.rows.Close()
	export.cancel()
	return err
}
