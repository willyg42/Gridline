package snowflake

import (
	"context"
	"database/sql"
	"fmt"

	"github.com/snowflakedb/gosnowflake/v2"

	"github.com/willyg42/gridline/internal/model"
)

// pivotExport streams every leaf cell of a pivot: one line per combination of
// row and column fields, with each value. It runs the same grouping-sets query
// as the pivot grid, so its filters, ranking and totals agree with what the grid
// shows, but returns only the leaf cells and is bounded by the export row limit
// instead of the grid's cell limit.
type pivotExport struct {
	rows       *sql.Rows
	cancel     context.CancelFunc
	columns    []model.ExportColumn
	dimensions []snowflakeColumn
	measures   int
	limit      int64
	emitted    int64
	truncated  bool
	done       bool
	queryIDs   <-chan string
	// counted says each line also carries how many rows a Top N or value
	// filter left out; others is that count, once a line is read.
	counted bool
	others  *int64
	// tieCounted says each line also carries how many of those tie with the
	// last one a Top N keeps; tied is that count.
	tieCounted bool
	tied       *int64
	// groupOthers are the same counts of each group, when the pivot asks for
	// each group's Other row.
	groupOthers groupOtherCounts
}

func (provider *Provider) OpenPivotExport(parent context.Context, spec model.PivotSpec, limit int64) (model.ExportStream, error) {
	if limit < 1 || limit > model.MaxExportRowLimit {
		return nil, fmt.Errorf("an export is limited to %d rows", model.MaxExportRowLimit)
	}
	if err := model.ValidatePivotSpec(&spec); err != nil {
		return nil, err
	}
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err == nil {
		scoped, err = scoped.withWholeColumns(spec.CalculatedColumns)
	}
	if err != nil {
		return nil, err
	}
	plan, err := scoped.pivotQueryPlanFor(spec, true, int(limit)+1)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(parent)
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	rows, err := scoped.db.QueryContext(ctx, plan.SQL, plan.Args...)
	if err != nil {
		cancel()
		return nil, fmt.Errorf("export pivot from Snowflake: %w", err)
	}
	columns := make([]model.ExportColumn, 0, len(plan.DimensionColumns)+len(plan.MeasureColumns))
	for _, column := range plan.DimensionColumns {
		columns = append(columns, model.ExportColumn{Header: column.ui.Label, Type: column.ui.Type})
	}
	for _, column := range plan.MeasureColumns {
		columns = append(columns, model.ExportColumn{Header: column.Label, Type: column.Type})
	}
	return &pivotExport{rows: rows, cancel: cancel, columns: columns, dimensions: plan.DimensionColumns, measures: len(plan.MeasureColumns), limit: limit, queryIDs: queryIDs, counted: plan.OtherGroups, tieCounted: plan.TiedPastLimit, groupOthers: groupOtherCounts{fields: plan.OtherLevel}}, nil
}

func (export *pivotExport) Columns() []model.ExportColumn { return export.columns }

func (export *pivotExport) Next() ([]any, bool, error) {
	if export.done {
		return nil, false, nil
	}
	if !export.rows.Next() {
		export.done = true
		if err := export.rows.Err(); err != nil {
			return nil, false, fmt.Errorf("read Snowflake pivot rows: %w", err)
		}
		return nil, false, nil
	}
	// The query asks for one cell more than the limit, so seeing it means the
	// result was cut short.
	if export.emitted >= export.limit {
		export.truncated, export.done = true, true
		return nil, false, nil
	}
	// Each row is the dimensions, the measures, the count of rows a rule left
	// out and of those tied with the last one kept (each when it is read) and the
	// grouping id, which is dropped.
	extra := 1
	if export.counted || export.groupOthers.fields > 0 {
		extra = 2
	}
	if export.tieCounted {
		extra++
	}
	values, err := scanRowValues(export.rows, len(export.columns)+extra)
	if err != nil {
		return nil, false, err
	}
	if export.counted && export.others == nil {
		if count, err := pivotGroupingID(values[len(export.columns)]); err == nil && count >= 0 {
			export.others = &count
		}
	}
	if export.tieCounted && export.tied == nil {
		if count, err := pivotGroupingID(values[len(export.columns)+1]); err == nil && count >= 0 {
			export.tied = &count
		}
	}
	row := make([]any, len(export.columns))
	for index := range export.columns {
		format := ""
		if index < len(export.dimensions) {
			format = export.dimensions[index].ui.Format
		}
		row[index] = normalizeSnowflakeDisplayValue(values[index], format)
	}
	if fields := export.groupOthers.fields; fields > 0 {
		export.groupOthers.add(append([]any(nil), row[:fields]...), values[len(export.columns)])
	}
	export.emitted++
	return row, true, nil
}

func (export *pivotExport) Truncated() bool { return export.truncated }

// OtherGroups is how many rows the pivot's Top N or value filter left out,
// when the query counted them (a rule with no parent field).
func (export *pivotExport) OtherGroups() (int64, bool) {
	if export.others == nil {
		return 0, false
	}
	return *export.others, true
}

// TiedPastLimit is how many of those tie with the last row a Top N kept, when
// the query counted them.
func (export *pivotExport) TiedPastLimit() (int64, bool) {
	if export.tied == nil {
		return 0, false
	}
	return *export.tied, true
}

// OthersByGroup is how many members of each group a Top N inside it left out,
// when the pivot asks for each group's Other row.
func (export *pivotExport) OthersByGroup() []model.PivotGroupOther { return export.groupOthers.counts }

func (export *pivotExport) QueryID() string { return receivedQueryID(export.queryIDs) }

func (export *pivotExport) Close() error {
	err := export.rows.Close()
	export.cancel()
	return err
}
