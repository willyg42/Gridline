package snowflake

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"

	"github.com/willyg42/gridline/internal/model"
)

// columnStatisticsPlan is the scoped row set both statistics queries read:
// the column's value V and, for numbers and dates, a number N to bucket.
type columnStatisticsPlan struct {
	kind      string
	format    string
	scopedSQL string
	args      []any
}

func (provider *Provider) ColumnStatistics(parent context.Context, spec model.ColumnStatisticsSpec) (model.ColumnStatistics, error) {
	if err := model.ValidateColumnStatisticsSpec(&spec); err != nil {
		return model.ColumnStatistics{}, err
	}
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err == nil {
		scoped, err = scoped.withWholeColumns(spec.CalculatedColumns)
	}
	if err != nil {
		return model.ColumnStatistics{}, err
	}
	plan, err := scoped.buildColumnStatisticsPlan(spec)
	if err != nil {
		return model.ColumnStatistics{}, err
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	// The summary query's ID is the one reported; the follow-up query reads
	// the same scoped rows.
	queryIDs := make(chan string, 1)
	summaryCtx := gosnowflake.WithQueryIDChan(ctx, queryIDs)
	started := time.Now()

	result := model.ColumnStatistics{Column: spec.Column, Kind: plan.kind, DistinctApproximate: true}
	var minimum, maximum, sum, average, median, lowerQuartile, upperQuartile any
	var low, high sql.NullFloat64
	// Totals are taken from the column itself, so decimals stay exact. The
	// median and the quartiles are estimates, so they need no sort of the whole
	// column and come from the same single read.
	totals := "NULL, NULL, NULL, NULL, NULL"
	if plan.kind == "number" {
		totals = "SUM(V), AVG(V), APPROX_PERCENTILE(N, 0.5), APPROX_PERCENTILE(N, 0.25), APPROX_PERCENTILE(N, 0.75)"
	}
	summary := plan.scopedSQL + "\nSELECT COUNT(*), COUNT_IF(V IS NULL OR TRIM(TO_VARCHAR(V)) = ''), APPROX_COUNT_DISTINCT(V), MIN(V), MAX(V), MIN(N), MAX(N), " + totals + "\nFROM scoped"
	if err := scoped.db.QueryRowContext(summaryCtx, summary, plan.args...).Scan(&result.Rows, &result.Blank, &result.Distinct, &minimum, &maximum, &low, &high, &sum, &average, &median, &lowerQuartile, &upperQuartile); err != nil {
		return model.ColumnStatistics{}, fmt.Errorf("query Snowflake column statistics: %w", err)
	}
	result.Minimum = normalizeSnowflakeDimensionValue(minimum, plan.format)
	result.Maximum = normalizeSnowflakeDimensionValue(maximum, plan.format)
	result.Sum, result.Average = normalizeSnowflakeValue(sum), normalizeSnowflakeValue(average)
	result.Median = normalizeSnowflakeValue(median)
	result.LowerQuartile, result.UpperQuartile = normalizeSnowflakeValue(lowerQuartile), normalizeSnowflakeValue(upperQuartile)
	result.MedianApproximate = median != nil
	result.QueryID = receivedQueryID(queryIDs)

	switch {
	case plan.kind == "text":
		result.TopValues, err = scoped.columnTopValues(ctx, plan)
	case low.Valid && high.Valid:
		result.Histogram, err = scoped.columnHistogram(ctx, plan, low.Float64, high.Float64)
	}
	if err != nil {
		return model.ColumnStatistics{}, err
	}
	result.ElapsedMS = time.Since(started).Milliseconds()
	return result, nil
}

func (provider *Provider) buildColumnStatisticsPlan(spec model.ColumnStatisticsSpec) (columnStatisticsPlan, error) {
	if spec.Search != "" && len(provider.searchColumns) == 0 {
		return columnStatisticsPlan{}, model.ErrSearchDisabled
	}
	_, calculationLookup, err := provider.compileCalculations(spec.CalculatedColumns)
	if err != nil {
		return columnStatisticsPlan{}, err
	}
	value := ""
	valueArgs := []any(nil)
	kind, format := "text", ""
	if column, found := provider.resolveColumn(spec.Column); found {
		value = quoteSnowflakeIdentifier(column.name)
		kind, format = model.StatisticsKind(column.ui.Type), column.ui.Format
		// A time of day has no date to place on a timeline.
		if strings.HasPrefix(strings.ToUpper(strings.TrimSpace(column.databaseType)), "TIME") && !strings.HasPrefix(strings.ToUpper(strings.TrimSpace(column.databaseType)), "TIMESTAMP") {
			kind = "text"
		}
	} else if calculation, found := calculationLookup[strings.ToLower(spec.Column)]; found {
		value = "(" + calculation.expression.SQL + ")"
		valueArgs = calculation.expression.Args
		kind = model.StatisticsKind(calculation.column.Type)
	} else {
		return columnStatisticsPlan{}, fmt.Errorf("unknown column %q", spec.Column)
	}
	numeric := "NULL::FLOAT"
	switch kind {
	case "number":
		numeric = "V::FLOAT"
	case "date":
		numeric = "DATE_PART(EPOCH_SECOND, V::TIMESTAMP_NTZ)::FLOAT"
	}
	filterSQL, filterArgs, err := provider.buildFilterPredicatesWithCalculations(spec.Filters, calculationLookup)
	if err != nil {
		return columnStatisticsPlan{}, err
	}
	// The value is projected once in an inner query so the outer one can name
	// it, and the numeric form is derived from that name.
	scopedSQL := fmt.Sprintf("WITH scoped_values AS (\nSELECT %s AS V\nFROM %s\nWHERE %s AND %s\n),\nscoped AS (SELECT V, %s AS N FROM scoped_values)", value, provider.source, searchPredicateSQL(provider.searchColumnsFor(spec.SearchColumns)), filterSQL, numeric)
	args := append([]any(nil), valueArgs...)
	args = append(args, searchArgs(spec.Search, len(provider.searchColumnsFor(spec.SearchColumns)))...)
	args = append(args, filterArgs...)
	return columnStatisticsPlan{kind: kind, format: format, scopedSQL: scopedSQL, args: args}, nil
}

func (provider *Provider) columnHistogram(ctx context.Context, plan columnStatisticsPlan, low, high float64) ([]model.HistogramBucket, error) {
	width := model.HistogramWidth(low, high)
	query := plan.scopedSQL + fmt.Sprintf("\nSELECT LEAST(GREATEST(FLOOR((N - ?) / ?), 0), %d)::INTEGER AS BUCKET, COUNT(*)\nFROM scoped\nWHERE N IS NOT NULL\nGROUP BY 1", model.ColumnStatisticsBuckets-1)
	args := append(append([]any(nil), plan.args...), low, width)
	rows, err := provider.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("query Snowflake column histogram: %w", err)
	}
	defer rows.Close()
	counts := make(map[int]int64, model.ColumnStatisticsBuckets)
	for rows.Next() {
		var bucket int
		var count int64
		if err := rows.Scan(&bucket, &count); err != nil {
			return nil, fmt.Errorf("scan Snowflake column histogram: %w", err)
		}
		counts[bucket] = count
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read Snowflake column histogram: %w", err)
	}
	return model.Histogram(low, high, counts), nil
}

func (provider *Provider) columnTopValues(ctx context.Context, plan columnStatisticsPlan) ([]model.DistinctValue, error) {
	query := plan.scopedSQL + "\nSELECT TO_VARCHAR(V), COUNT(*)\nFROM scoped\nWHERE V IS NOT NULL AND TRIM(TO_VARCHAR(V)) <> ''\nGROUP BY 1\nORDER BY 2 DESC, 1\nLIMIT ?"
	args := append(append([]any(nil), plan.args...), model.ColumnStatisticsTopValues)
	rows, err := provider.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("query Snowflake column top values: %w", err)
	}
	defer rows.Close()
	values := make([]model.DistinctValue, 0, model.ColumnStatisticsTopValues)
	for rows.Next() {
		var value any
		var count int64
		if err := rows.Scan(&value, &count); err != nil {
			return nil, fmt.Errorf("scan Snowflake column top value: %w", err)
		}
		values = append(values, model.DistinctValue{Value: normalizeSnowflakeValue(value), Count: count})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read Snowflake column top values: %w", err)
	}
	return values, nil
}
