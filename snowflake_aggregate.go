package main

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"
)

type aggregateQueryPlan struct {
	SQL           string
	Args          []any
	ResultColumns []Column
}

func (provider *SnowflakeProvider) Aggregate(parent context.Context, spec AggregateSpec) (AggregateResult, error) {
	if err := validateAggregateSpec(&spec); err != nil {
		return AggregateResult{}, err
	}
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err != nil {
		return AggregateResult{}, err
	}
	plan, err := scoped.buildAggregateQueryPlan(spec)
	if err != nil {
		return AggregateResult{}, err
	}
	return scoped.executeAggregateQueryPlan(parent, spec, plan)
}

func (provider *SnowflakeProvider) buildAggregateQueryPlan(spec AggregateSpec) (aggregateQueryPlan, error) {
	if err := validateAggregateSpec(&spec); err != nil {
		return aggregateQueryPlan{}, err
	}
	if spec.Search != "" && len(provider.searchColumns) == 0 {
		return aggregateQueryPlan{}, errors.New("search is disabled for this source; configure SNOWFLAKE_SEARCH_COLUMNS with optimized fields")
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
	resultColumns := make([]Column, 0, len(spec.Dimensions)+len(spec.Measures))
	for index, key := range spec.Dimensions {
		column, expression, err := provider.resolveDimension(key)
		if err != nil {
			return aggregateQueryPlan{}, err
		}
		projection = append(projection, expression)
		groupSQL[index] = expression
		resultColumns = append(resultColumns, column)
	}
	for index, measure := range spec.Measures {
		expression, measureColumn, err := provider.aggregateMeasureExpression(measure)
		if err != nil {
			return aggregateQueryPlan{}, err
		}
		projection = append(projection, expression+" AS "+quoteSnowflakeIdentifier(fmt.Sprintf("__measure_%d", index)))
		resultColumns = append(resultColumns, measureColumn)
	}
	searchSQL := searchPredicateSQL(provider.searchColumns)
	groupClause := ""
	if len(groupSQL) > 0 {
		groupClause = "\nGROUP BY " + strings.Join(groupSQL, ", ") + "\nORDER BY " + strings.Join(groupSQL, ", ")
	}
	query := fmt.Sprintf("SELECT %s\nFROM %s\nWHERE %s AND %s%s\nLIMIT ?", strings.Join(projection, ", "), provider.source, searchSQL, filterSQL, groupClause)
	args := searchArgs(spec.Search, len(provider.searchColumns))
	args = append(args, filterArgs...)
	args = append(args, spec.Limit+1)
	return aggregateQueryPlan{SQL: query, Args: args, ResultColumns: resultColumns}, nil
}

func (provider *SnowflakeProvider) executeAggregateQueryPlan(parent context.Context, spec AggregateSpec, plan aggregateQueryPlan) (AggregateResult, error) {
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	started := time.Now()
	rows, err := provider.db.QueryContext(ctx, plan.SQL, plan.Args...)
	if err != nil {
		return AggregateResult{}, fmt.Errorf("aggregate Snowflake data: %w", err)
	}
	defer rows.Close()
	resultRows := make([]map[string]any, 0, spec.Limit+1)
	for rows.Next() {
		values, err := scanRowValues(rows, len(plan.ResultColumns))
		if err != nil {
			return AggregateResult{}, err
		}
		row := make(map[string]any, len(values))
		for index, value := range values {
			row[plan.ResultColumns[index].Key] = normalizeSnowflakeValue(value)
		}
		resultRows = append(resultRows, row)
	}
	if err := rows.Err(); err != nil {
		return AggregateResult{}, fmt.Errorf("read Snowflake aggregate rows: %w", err)
	}
	truncated := len(resultRows) > spec.Limit
	if truncated {
		resultRows = resultRows[:spec.Limit]
	}
	queryID := receivedQueryID(queryIDs)
	return AggregateResult{Columns: plan.ResultColumns, Rows: resultRows, Source: provider.sourceMetadata, QueryID: queryID, SQL: displaySQL(plan.SQL, plan.Args), ElapsedMS: time.Since(started).Milliseconds(), Warehouse: provider.warehouse, Truncated: truncated, Dimensions: spec.Dimensions, Measures: spec.Measures}, nil
}
