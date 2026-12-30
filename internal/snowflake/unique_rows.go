package snowflake

import (
	"context"
	"fmt"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// providerForSpec is providerForSource for a query definition. A definition
// that asks for unique rows reads a grouped source instead: one row for each
// combination of the visible columns, with how many rows it stands for.
func (provider *Provider) providerForSpec(parent context.Context, spec model.QuerySpec) (*Provider, model.QuerySpec, error) {
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err == nil {
		spec, err = scoped.ruledSpec(spec)
	}
	if err == nil {
		scoped, err = scoped.withWholeColumns(spec.CalculatedColumns)
	}
	if err != nil || !spec.Unique {
		return scoped, spec, err
	}
	return scoped.uniqueRows(spec)
}

// uniqueRows groups the rows the definition's search and filters select by
// its visible columns, calculated ones included, in Snowflake:
//
//	(SELECT cols, COUNT(*) AS "GRIDLINE_ROWS" FROM source WHERE … GROUP BY ALL)
//
// The returned provider reads that as its source, with the grouped columns
// and the count as its columns and the grouping's values as source arguments,
// so pages, sorting, find, totals, ranks and exports all work on it unchanged.
// Filters on the count apply to the groups; every other filter, and the
// search, applies to the rows before they are grouped.
func (provider *Provider) uniqueRows(spec model.QuerySpec) (*Provider, model.QuerySpec, error) {
	if provider.grouped {
		return nil, spec, fmt.Errorf("unique rows are already grouped")
	}
	if spec.Search != "" && len(provider.searchColumns) == 0 {
		return nil, spec, model.ErrSearchDisabled
	}
	calculations, lookup, err := provider.compileCalculations(spec.CalculatedColumns)
	if err != nil {
		return nil, spec, err
	}
	var visible []string
	for _, key := range spec.Columns {
		if !strings.EqualFold(key, model.UniqueRowsColumn) {
			visible = append(visible, key)
		}
	}
	projections, err := provider.queryProjections(visible, calculations, lookup)
	if err != nil {
		return nil, spec, err
	}
	var before, after []model.Filter
	for _, filter := range spec.Filters {
		if strings.EqualFold(filter.Column, model.UniqueRowsColumn) {
			after = append(after, filter)
		} else {
			before = append(before, filter)
		}
	}
	filterSQL, filterArgs, err := provider.buildFilterPredicatesWithCalculations(before, lookup)
	if err != nil {
		return nil, spec, err
	}
	searchColumns := provider.searchColumnsFor(spec.SearchColumns)
	selects := make([]string, 0, len(projections)+1)
	var args []any
	columns := make([]snowflakeColumn, 0, len(projections)+1)
	for _, projection := range projections {
		selects = append(selects, projection.sql)
		args = append(args, projection.args...)
		databaseType := "VARCHAR"
		if column, found := provider.resolveColumn(projection.key); found {
			databaseType = column.databaseType
		} else if projection.column.Type == "number" {
			databaseType = "NUMBER"
		} else if projection.column.Type == "date" {
			databaseType = "DATE"
		}
		ui := projection.column
		ui.Sortable = isSnowflakeSortable(databaseType)
		columns = append(columns, snowflakeColumn{name: projection.key, databaseType: databaseType, ui: ui})
	}
	selects = append(selects, "COUNT(*) AS "+quoteSnowflakeIdentifier(model.UniqueRowsColumn))
	columns = append(columns, snowflakeColumn{name: model.UniqueRowsColumn, databaseType: "NUMBER(18,0)", ui: model.Column{
		Key: model.UniqueRowsColumn, Label: "Rows", Type: "number", Format: "number", Width: 124, Sortable: true,
	}})
	args = append(append(args, searchArgs(spec.Search, len(searchColumns))...), filterArgs...)
	source := fmt.Sprintf("(SELECT %s\nFROM %s\nWHERE %s\n  AND %s\nGROUP BY ALL)", strings.Join(selects, ", "), provider.source, searchPredicateSQL(searchColumns), filterSQL)
	grouped := &Provider{
		db: provider.db, source: source, sourceArgs: args, sourceMetadata: provider.sourceMetadata, asOf: provider.asOf,
		warehouse: provider.warehouse, countMode: provider.countMode,
		database: provider.database, schema: provider.schema,
		columns: columns, searchColumns: nil, queries: provider.queries, grouped: true,
		available: append(provider.uiColumns(), calculatedUIColumns(calculations)...),
	}
	provider.inherit(grouped)
	keys := make([]string, len(columns))
	for index, column := range columns {
		keys[index] = column.name
	}
	outer := spec
	outer.Unique, outer.Search, outer.SearchColumns, outer.CalculatedColumns = false, "", nil, nil
	outer.Filters, outer.Columns = after, keys
	return grouped, outer, nil
}
