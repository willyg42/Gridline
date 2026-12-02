package main

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"
)

type pivotQueryPlan struct {
	SQL              string
	Args             []any
	DimensionColumns []snowflakeColumn
	MeasureColumns   []Column
	LeafMask         int64
	RowTotalMask     int64
	ColumnTotalMask  int64
	GrandTotalMask   int64
}

func (provider *SnowflakeProvider) Pivot(parent context.Context, spec PivotSpec) (PivotResult, error) {
	if err := validatePivotSpec(&spec); err != nil {
		return PivotResult{}, err
	}
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err != nil {
		return PivotResult{}, err
	}
	plan, err := scoped.buildPivotQueryPlan(spec)
	if err != nil {
		return PivotResult{}, err
	}
	return scoped.executePivotQueryPlan(parent, spec, plan)
}

func (provider *SnowflakeProvider) buildPivotQueryPlan(spec PivotSpec) (pivotQueryPlan, error) {
	if err := validatePivotSpec(&spec); err != nil {
		return pivotQueryPlan{}, err
	}
	if spec.Search != "" && len(provider.searchColumns) == 0 {
		return pivotQueryPlan{}, errors.New("search is disabled for this source; configure SNOWFLAKE_SEARCH_COLUMNS with optimized fields")
	}
	_, calculationLookup, err := provider.compileCalculations(spec.CalculatedColumns)
	if err != nil {
		return pivotQueryPlan{}, err
	}
	filterSQL, filterArgs, err := provider.buildFilterPredicatesWithCalculations(spec.Filters, calculationLookup)
	if err != nil {
		return pivotQueryPlan{}, err
	}

	dimensionKeys := append(append([]string(nil), spec.Rows...), spec.Columns...)
	dimensionColumns := make([]snowflakeColumn, len(dimensionKeys))
	dimensionSQL := make([]string, len(dimensionKeys))
	for index, key := range dimensionKeys {
		column, found := provider.resolveColumn(key)
		if !found {
			return pivotQueryPlan{}, fmt.Errorf("unknown pivot dimension %q", key)
		}
		dimensionColumns[index] = column
		dimensionSQL[index] = quoteSnowflakeIdentifier(column.name)
	}

	measureSQL := make([]string, len(spec.Measures))
	measureAliases := make([]string, len(spec.Measures))
	measureColumns := make([]Column, len(spec.Measures))
	for index, measure := range spec.Measures {
		expression, column, err := provider.aggregateMeasureExpression(measure)
		if err != nil {
			return pivotQueryPlan{}, err
		}
		alias := quoteSnowflakeIdentifier(fmt.Sprintf("__measure_%d", index))
		measureSQL[index] = expression + " AS " + alias
		measureAliases[index] = alias
		measureColumns[index] = column
	}

	searchPredicates := make([]string, len(provider.searchColumns))
	for index, column := range provider.searchColumns {
		searchPredicates[index] = fmt.Sprintf("TO_VARCHAR(%s) ILIKE '%%%%' || ? || '%%%%'", quoteSnowflakeIdentifier(column.name))
	}
	searchSQL := "(? = '')"
	if len(searchPredicates) > 0 {
		searchSQL = "(? = '' OR " + strings.Join(searchPredicates, " OR ") + ")"
	}

	rowSQL := dimensionSQL[:len(spec.Rows)]
	columnSQL := dimensionSQL[len(spec.Rows):]
	columnMask := int64((1 << len(spec.Columns)) - 1)
	rowMask := int64(((1 << len(spec.Rows)) - 1) << len(spec.Columns))
	groupingSets := []string{
		"(" + strings.Join(dimensionSQL, ", ") + ")",
		"(" + strings.Join(rowSQL, ", ") + ")",
		"(" + strings.Join(columnSQL, ", ") + ")",
		"()",
	}
	groupingAlias := quoteSnowflakeIdentifier("__grouping_id")
	innerProjection := append(append([]string(nil), dimensionSQL...), measureSQL...)
	innerProjection = append(innerProjection, "GROUPING_ID("+strings.Join(dimensionSQL, ", ")+") AS "+groupingAlias)
	outerProjection := append(append([]string(nil), dimensionSQL...), measureAliases...)
	outerProjection = append(outerProjection, groupingAlias)
	orderSQL := append([]string{groupingAlias}, dimensionSQL...)
	query := fmt.Sprintf(`WITH pivot_groups AS (
  SELECT %s
  FROM %s
  WHERE %s AND %s
  GROUP BY GROUPING SETS (%s)
)
SELECT %s
FROM pivot_groups
QUALIFY ROW_NUMBER() OVER (PARTITION BY %s ORDER BY %s) <= ?
ORDER BY %s`, strings.Join(innerProjection, ", "), provider.source, searchSQL, filterSQL, strings.Join(groupingSets, ", "), strings.Join(outerProjection, ", "), groupingAlias, strings.Join(dimensionSQL, ", "), strings.Join(orderSQL, ", "))
	args := []any{spec.Search}
	for range provider.searchColumns {
		args = append(args, spec.Search)
	}
	args = append(args, filterArgs...)
	if spec.RowRule != nil {
		rule := spec.RowRule
		measureAlias := measureAliases[rule.MeasureIndex]
		operatorSQL := map[string]string{"greater_than": ">", "greater_than_or_equal": ">=", "less_than": "<", "less_than_or_equal": "<="}[rule.Operator]
		valuePredicate := ""
		if operatorSQL != "" {
			valuePredicate = " AND " + measureAlias + " " + operatorSQL + " ?"
			args = append(args, rule.Value)
		}
		rankLimit := rule.Limit
		if rankLimit == 0 {
			rankLimit = maximumAggregateRows
		}
		args = append(args, rankLimit, maximumAggregateRows+1)
		eligibleProjection := append([]string(nil), rowSQL...)
		eligibleProjection = append(eligibleProjection, fmt.Sprintf("ROW_NUMBER() OVER (ORDER BY %s %s NULLS LAST, %s) AS %s", measureAlias, strings.ToUpper(rule.Direction), strings.Join(rowSQL, ", "), quoteSnowflakeIdentifier("__row_rank")))
		joins := make([]string, len(rowSQL))
		for index, identifier := range rowSQL {
			joins[index] = fmt.Sprintf("EQUAL_NULL(p.%s, e.%s)", identifier, identifier)
		}
		prefixedProjection := make([]string, 0, len(dimensionSQL)+len(measureAliases)+1)
		for _, identifier := range dimensionSQL {
			prefixedProjection = append(prefixedProjection, "p."+identifier)
		}
		for _, alias := range measureAliases {
			prefixedProjection = append(prefixedProjection, "p."+alias)
		}
		prefixedProjection = append(prefixedProjection, "p."+groupingAlias)
		prefixedDimensions := make([]string, len(dimensionSQL))
		for index, identifier := range dimensionSQL {
			prefixedDimensions[index] = "p." + identifier
		}
		query = fmt.Sprintf(`WITH pivot_groups AS (
  SELECT %s
  FROM %s
  WHERE %s AND %s
  GROUP BY GROUPING SETS (%s)
), eligible_rows AS (
  SELECT %s
  FROM pivot_groups
  WHERE %s = %d%s
  QUALIFY %s <= ?
)
SELECT %s
FROM pivot_groups p
LEFT JOIN eligible_rows e ON %s
WHERE p.%s IN (%d, %d) OR e.%s IS NOT NULL
QUALIFY ROW_NUMBER() OVER (PARTITION BY p.%s ORDER BY COALESCE(e.%s, 0), %s) <= ?
ORDER BY p.%s, COALESCE(e.%s, 0), %s`,
			strings.Join(innerProjection, ", "), provider.source, searchSQL, filterSQL, strings.Join(groupingSets, ", "),
			strings.Join(eligibleProjection, ", "), groupingAlias, columnMask, valuePredicate, quoteSnowflakeIdentifier("__row_rank"),
			strings.Join(prefixedProjection, ", "), strings.Join(joins, " AND "), groupingAlias, rowMask, rowMask|columnMask, quoteSnowflakeIdentifier("__row_rank"),
			groupingAlias, quoteSnowflakeIdentifier("__row_rank"), strings.Join(prefixedDimensions, ", "), groupingAlias, quoteSnowflakeIdentifier("__row_rank"), strings.Join(prefixedDimensions, ", "))
	} else {
		args = append(args, maximumAggregateRows+1)
	}
	return pivotQueryPlan{
		SQL: query, Args: args, DimensionColumns: dimensionColumns, MeasureColumns: measureColumns,
		LeafMask: 0, RowTotalMask: columnMask, ColumnTotalMask: rowMask, GrandTotalMask: columnMask | rowMask,
	}, nil
}

func (provider *SnowflakeProvider) aggregateMeasureExpression(measure AggregateMeasure) (string, Column, error) {
	function := strings.ToLower(measure.Function)
	expression := "COUNT(*)"
	metadata := Column{Label: "Rows", Type: "number", Width: 150}
	if function != "count" || strings.TrimSpace(measure.Column) != "" {
		column, found := provider.resolveColumn(measure.Column)
		if !found {
			return "", Column{}, fmt.Errorf("unknown measure column %q", measure.Column)
		}
		metadata = column.ui
		if function != "count" && metadata.Type != "number" && metadata.Type != "currency" && metadata.Type != "percent" {
			return "", Column{}, fmt.Errorf("measure column %q must be numeric", measure.Column)
		}
		identifier := quoteSnowflakeIdentifier(column.name)
		switch function {
		case "count":
			expression = "COUNT(" + identifier + ")"
		case "sum":
			expression = "SUM(TO_DOUBLE(" + identifier + "))"
		case "average":
			expression = "AVG(TO_DOUBLE(" + identifier + "))"
		case "min":
			expression = "MIN(TO_DOUBLE(" + identifier + "))"
		case "max":
			expression = "MAX(TO_DOUBLE(" + identifier + "))"
		}
	}
	resultType := metadata.Type
	if function == "count" {
		resultType = "number"
	}
	return expression, Column{Key: aggregateColumnKey(measure), Label: aggregateColumnLabel(measure, metadata), Type: resultType, Width: 150}, nil
}

func (provider *SnowflakeProvider) executePivotQueryPlan(parent context.Context, spec PivotSpec, plan pivotQueryPlan) (PivotResult, error) {
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	started := time.Now()
	rows, err := provider.db.QueryContext(ctx, plan.SQL, plan.Args...)
	if err != nil {
		return PivotResult{}, fmt.Errorf("query Snowflake pivot: %w", err)
	}
	defer rows.Close()
	groupedRows := make(map[int64][]map[string]any, 4)
	for rows.Next() {
		values := make([]any, len(plan.DimensionColumns)+len(plan.MeasureColumns)+1)
		destinations := make([]any, len(values))
		for index := range values {
			destinations[index] = &values[index]
		}
		if err := rows.Scan(destinations...); err != nil {
			return PivotResult{}, fmt.Errorf("scan Snowflake pivot row: %w", err)
		}
		groupingID, err := pivotGroupingID(values[len(values)-1])
		if err != nil {
			return PivotResult{}, err
		}
		row := make(map[string]any, len(values)-1)
		for index, column := range plan.DimensionColumns {
			row[column.ui.Key] = normalizeSnowflakeValue(values[index])
		}
		for index, column := range plan.MeasureColumns {
			row[column.Key] = normalizeSnowflakeValue(values[len(plan.DimensionColumns)+index])
		}
		groupedRows[groupingID] = append(groupedRows[groupingID], row)
	}
	if err := rows.Err(); err != nil {
		return PivotResult{}, fmt.Errorf("read Snowflake pivot rows: %w", err)
	}
	queryID := "unavailable"
	select {
	case received := <-queryIDs:
		if received != "" {
			queryID = received
		}
	default:
	}
	elapsed := time.Since(started).Milliseconds()
	buildResult := func(mask int64, dimensions []string, limit int) AggregateResult {
		resultRows := groupedRows[mask]
		truncated := len(resultRows) > limit
		if truncated {
			resultRows = resultRows[:limit]
		}
		columns := make([]Column, 0, len(dimensions)+len(plan.MeasureColumns))
		allowed := make(map[string]bool, len(dimensions))
		for _, dimension := range dimensions {
			allowed[strings.ToLower(dimension)] = true
		}
		for _, column := range plan.DimensionColumns {
			if allowed[strings.ToLower(column.ui.Key)] {
				columns = append(columns, column.ui)
			}
		}
		columns = append(columns, plan.MeasureColumns...)
		return AggregateResult{Columns: columns, Rows: resultRows, Source: provider.sourceMetadata, QueryID: queryID, ElapsedMS: elapsed, Warehouse: provider.warehouse, Truncated: truncated, Dimensions: dimensions, Measures: spec.Measures}
	}
	return PivotResult{
		Leaf:         buildResult(plan.LeafMask, append(append([]string(nil), spec.Rows...), spec.Columns...), spec.Limit),
		RowTotals:    buildResult(plan.RowTotalMask, spec.Rows, maximumAggregateRows),
		ColumnTotals: buildResult(plan.ColumnTotalMask, spec.Columns, maximumAggregateRows),
		GrandTotal:   buildResult(plan.GrandTotalMask, nil, 1),
		Rows:         spec.Rows, Columns: spec.Columns,
	}, nil
}

func pivotGroupingID(value any) (int64, error) {
	normalized := normalizeSnowflakeValue(value)
	groupingID, err := strconv.ParseInt(fmt.Sprint(normalized), 10, 64)
	if err != nil {
		return 0, fmt.Errorf("read Snowflake pivot grouping metadata: %w", err)
	}
	return groupingID, nil
}
