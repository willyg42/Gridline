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
}

func (provider *Provider) Aggregate(parent context.Context, spec model.AggregateSpec) (model.AggregateResult, error) {
	if err := model.ValidateAggregateSpec(&spec); err != nil {
		return model.AggregateResult{}, err
	}
	scoped, err := provider.providerForSource(parent, spec.Source)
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
	// Spans are reported by the pivot query itself, never by a separate aggregate.
	if len(spec.Spans) > 0 {
		return aggregateQueryPlan{}, errors.New("date spans are reported only with a pivot")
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
	return aggregateQueryPlan{SQL: query, Args: args, ResultColumns: resultColumns}, nil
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
	for rows.Next() {
		values, err := scanRowValues(rows, len(plan.ResultColumns))
		if err != nil {
			return model.AggregateResult{}, err
		}
		row := make(map[string]any, len(values))
		for index, value := range values {
			row[plan.ResultColumns[index].Key] = normalizeSnowflakeDimensionValue(value, plan.ResultColumns[index].Format)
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
	return model.AggregateResult{Columns: plan.ResultColumns, Rows: resultRows, Source: provider.sourceMetadata, QueryID: queryID, SQL: displaySQL(plan.SQL, plan.Args), ElapsedMS: time.Since(started).Milliseconds(), Warehouse: provider.warehouse, Truncated: truncated, Dimensions: spec.Dimensions, Measures: spec.Measures}, nil
}
