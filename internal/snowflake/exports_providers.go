package snowflake

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/snowflakedb/gosnowflake/v2"

	"github.com/willyg42/gridline/internal/model"
)

// ---- Snowflake provider --------------------------------------------------

type snowflakeExport struct {
	rows      *sql.Rows
	cancel    context.CancelFunc
	plan      offsetQueryPlan
	columns   []model.ExportColumn
	limit     int64
	emitted   int64
	truncated bool
	done      bool
	queryIDs  <-chan string
}

// exportSpec checks an export's row limit against its ceiling (streamed
// exports and large exports have different ones) and fixes its order.
func (provider *Provider) exportSpec(spec model.QuerySpec, limit, ceiling int64) (model.QuerySpec, error) {
	if limit < 1 || limit > ceiling {
		return model.QuerySpec{}, fmt.Errorf("an export is limited to %d rows", ceiling)
	}
	spec.Cursor = ""
	spec.Limit = int(limit)
	// A fixed order keeps the file reproducible when the grid has no sort.
	if spec.Sort == "" && len(provider.cursorColumns) > 0 {
		spec.Sort = provider.cursorColumns[0].name
	}
	return spec, nil
}

func (provider *Provider) ValidateExport(parent context.Context, spec model.QuerySpec) error {
	scoped, spec, err := provider.providerForSpec(parent, spec)
	if err != nil {
		return err
	}
	planSpec, err := scoped.exportSpec(spec, 1, model.MaxExportRowLimit)
	if err != nil {
		return err
	}
	_, err = scoped.buildOffsetQueryPlan(planSpec)
	return err
}

func (provider *Provider) OpenExport(parent context.Context, spec model.QuerySpec, limit int64) (model.ExportStream, error) {
	scoped, spec, err := provider.providerForSpec(parent, spec)
	if err != nil {
		return nil, err
	}
	planSpec, err := scoped.exportSpec(spec, limit, model.MaxExportRowLimit)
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
	columns := make([]model.ExportColumn, 0, len(plan.Projections))
	for _, projection := range plan.Projections {
		if projection.returned {
			columns = append(columns, exportColumn(projection.column))
		}
	}
	return &snowflakeExport{rows: rows, cancel: cancel, plan: plan, columns: columns, limit: limit, queryIDs: queryIDs}, nil
}

// exportColumn is a column as an export's file has it: a calculated column's
// key says nothing, so it goes by its name everywhere.
func exportColumn(column model.Column) model.ExportColumn {
	header := column.Key
	if column.Calculated {
		header = column.Label
	}
	return model.ExportColumn{Header: header, Label: column.Label, Type: column.Type}
}

func (export *snowflakeExport) Columns() []model.ExportColumn { return export.columns }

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
