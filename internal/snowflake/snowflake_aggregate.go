package snowflake

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"

	"github.com/willyg42/gridline/internal/model"
)

type aggregateQueryPlan struct {
	SQL           string
	Args          []any
	ResultColumns []model.Column
	// Spans are the date columns whose first and last dates follow the
	// result columns, two per column.
	Spans []string
}

func (provider *Provider) Aggregate(parent context.Context, spec model.AggregateSpec) (model.AggregateResult, error) {
	if err := model.ValidateAggregateSpec(&spec); err != nil {
		return model.AggregateResult{}, err
	}
	fields, conditions := aggregateReads(spec)
	scoped, err := provider.summarySource(parent, spec.Source, &spec.CalculatedColumns, conditions, fields...)
	if err != nil {
		return model.AggregateResult{}, err
	}
	plan, err := scoped.buildAggregateQueryPlan(spec)
	if err != nil {
		return model.AggregateResult{}, err
	}
	return scoped.executeAggregateQueryPlan(parent, spec, plan)
}

func (provider *Provider) buildAggregateQueryPlan(spec model.AggregateSpec) (aggregateQueryPlan, error) {
	if err := model.ValidateAggregateSpec(&spec); err != nil {
		return aggregateQueryPlan{}, err
	}
	if spec.Search != "" && len(provider.searchColumns) == 0 {
		return aggregateQueryPlan{}, model.ErrSearchDisabled
	}
	// Spans come with a total only (no dimensions): one row, so the first
	// and last dates are those of every row the filters keep.
	if len(spec.Spans) > 0 && len(spec.Dimensions) > 0 {
		return aggregateQueryPlan{}, errors.New("date spans are reported only for a total")
	}
	_, calculationLookup, err := provider.compileCalculations(spec.CalculatedColumns)
	if err != nil {
		return aggregateQueryPlan{}, err
	}
	filterSQL, filterArgs, err := provider.buildFilterPredicatesWithCalculations(spec.Filters, calculationLookup)
	if err != nil {
		return aggregateQueryPlan{}, err
	}
	projection := make([]string, 0, len(spec.Dimensions)+len(spec.Measures))
	groupSQL := make([]string, len(spec.Dimensions))
	resultColumns := make([]model.Column, 0, len(spec.Dimensions)+len(spec.Measures))
	for index, key := range spec.Dimensions {
		column, expression, err := provider.resolveDimension(key, nil)
		if err != nil {
			return aggregateQueryPlan{}, err
		}
		projection = append(projection, expression)
		groupSQL[index] = expression
		resultColumns = append(resultColumns, column)
	}
	var measureArgs []any
	windows := newMeasureWindows(groupSQL, [][]string{groupSQL}, nil)
	for index, measure := range spec.Measures {
		expression, expressionArgs, measureColumn, err := provider.aggregateMeasureExpression(measure, calculationLookup, windows, nil)
		if err != nil {
			return aggregateQueryPlan{}, err
		}
		measureArgs = append(measureArgs, expressionArgs...)
		projection = append(projection, expression+" AS "+quoteSnowflakeIdentifier(fmt.Sprintf("__measure_%d", index)))
		resultColumns = append(resultColumns, measureColumn)
	}
	for index, key := range spec.Spans {
		column, expression, err := provider.resolveDimension(key, nil)
		if err != nil {
			return aggregateQueryPlan{}, err
		}
		if column.Type != "date" {
			return aggregateQueryPlan{}, fmt.Errorf("column %q is not a date", key)
		}
		projection = append(projection,
			"TO_CHAR(TO_DATE(MIN("+expression+")), 'YYYY-MM-DD') AS "+quoteSnowflakeIdentifier(fmt.Sprintf("__first_%d", index)),
			"TO_CHAR(TO_DATE(MAX("+expression+")), 'YYYY-MM-DD') AS "+quoteSnowflakeIdentifier(fmt.Sprintf("__last_%d", index)),
			monthStartsSQL(expression)+" AS "+quoteSnowflakeIdentifier(fmt.Sprintf("__monthly_%d", index)))
	}
	searchSQL := searchPredicateSQL(provider.searchColumnsFor(spec.SearchColumns))
	groupClause := ""
	if len(groupSQL) > 0 {
		groupClause = "\nGROUP BY " + strings.Join(groupSQL, ", ") + "\nORDER BY " + strings.Join(groupSQL, ", ")
	}
	fromSQL, whereSearch, whereFilter := windows.from(provider.source, searchSQL, filterSQL)
	query := fmt.Sprintf("SELECT %s\nFROM %s\nWHERE %s AND %s%s\nLIMIT ?", strings.Join(projection, ", "), fromSQL, whereSearch, whereFilter, groupClause)
	args := append([]any(nil), measureArgs...)
	args = append(args, searchArgs(spec.Search, len(provider.searchColumnsFor(spec.SearchColumns)))...)
	args = append(args, filterArgs...)
	args = append(args, spec.Limit+1)
	return aggregateQueryPlan{SQL: query, Args: args, ResultColumns: resultColumns, Spans: spec.Spans}, nil
}

func (provider *Provider) executeAggregateQueryPlan(parent context.Context, spec model.AggregateSpec, plan aggregateQueryPlan) (model.AggregateResult, error) {
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	started := time.Now()
	rows, err := provider.db.QueryContext(ctx, plan.SQL, plan.Args...)
	if err != nil {
		return model.AggregateResult{}, fmt.Errorf("aggregate Snowflake data: %w", err)
	}
	defer rows.Close()
	resultRows := make([]map[string]any, 0, spec.Limit+1)
	var spans []model.DateSpan
	for rows.Next() {
		values, err := scanRowValues(rows, len(plan.ResultColumns)+3*len(plan.Spans))
		if err != nil {
			return model.AggregateResult{}, err
		}
		row := make(map[string]any, len(plan.ResultColumns))
		for index, column := range plan.ResultColumns {
			row[column.Key] = normalizeSnowflakeDimensionValue(values[index], column.Format)
		}
		if len(plan.Spans) > 0 {
			offset := len(plan.ResultColumns)
			spans = make([]model.DateSpan, len(plan.Spans))
			for index, column := range plan.Spans {
				spans[index] = readSpan(column, values[offset+3*index:offset+3*index+3])
			}
		}
		resultRows = append(resultRows, row)
	}
	if err := rows.Err(); err != nil {
		return model.AggregateResult{}, fmt.Errorf("read Snowflake aggregate rows: %w", err)
	}
	truncated := len(resultRows) > spec.Limit
	if truncated {
		resultRows = resultRows[:spec.Limit]
	}
	queryID := receivedQueryID(queryIDs)
	return model.AggregateResult{Columns: plan.ResultColumns, Rows: resultRows, Source: provider.sourceMetadata, QueryID: queryID, SQL: displaySQL(plan.SQL, plan.Args), ElapsedMS: time.Since(started).Milliseconds(), Warehouse: provider.warehouse, Truncated: truncated, Dimensions: spec.Dimensions, Measures: spec.Measures, Spans: spans}, nil
}

// monthStartsSQL is true when every date of expression falls on the first of
// a month (NULLs aside), read in the same pass as its first and last dates.
func monthStartsSQL(expression string) string {
	return "COALESCE(BOOLAND_AGG(DAYOFMONTH(TO_DATE(" + expression + ")) = 1), FALSE)"
}

// readSpan is a date span from its first, last and month-start columns.
func readSpan(column string, values []any) model.DateSpan {
	span := model.DateSpan{Column: column, First: spanText(values[0]), Last: spanText(values[1])}
	if monthly, ok := values[2].(bool); ok {
		span.MonthStarts = monthly
	} else if text := strings.ToLower(fmt.Sprint(values[2])); text == "true" || text == "1" {
		span.MonthStarts = true
	}
	return span
}
