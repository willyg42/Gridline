package snowflake

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/snowflakedb/gosnowflake/v2"
	"github.com/willyg42/gridline/internal/model"
)

// totalsEach totals the same columns under several sets of conditions in one
// scan, as the SUMIFS of a report that differ only in their criteria ask.
func (provider *Provider) totalsEach(parent context.Context, spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	query, args, numeric, err := provider.totalsEachQuery(spec, request)
	if err != nil {
		return model.Totals{}, err
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	type figures struct{ sum, minimum, maximum sql.NullFloat64 }
	rows := make([]int64, len(request.Each))
	columns := make([][]model.ColumnTotals, len(request.Each))
	numbers := make([][]figures, len(request.Each))
	var destinations []any
	for at := range request.Each {
		columns[at] = make([]model.ColumnTotals, len(request.Columns))
		numbers[at] = make([]figures, len(request.Columns))
		destinations = append(destinations, &rows[at])
		for index := range request.Columns {
			destinations = append(destinations, &columns[at][index].Count)
			if numeric[index] {
				destinations = append(destinations, &columns[at][index].Numbers, &numbers[at][index].sum, &numbers[at][index].minimum, &numbers[at][index].maximum)
			}
		}
	}
	if err := provider.db.QueryRowContext(gosnowflake.WithQueryIDChan(ctx, queryIDs), query, args...).Scan(destinations...); err != nil {
		return model.Totals{}, fmt.Errorf("total the columns in Snowflake: %w", err)
	}
	result := model.Totals{Each: make([]model.Totals, len(request.Each)), QueryID: receivedQueryID(queryIDs)}
	for at := range request.Each {
		for index := range columns[at] {
			columns[at][index].Sum = nullableFloat(numbers[at][index].sum)
			columns[at][index].Minimum = nullableFloat(numbers[at][index].minimum)
			columns[at][index].Maximum = nullableFloat(numbers[at][index].maximum)
		}
		result.Each[at] = model.CombineTotals(rows[at], columns[at])
	}
	return result, nil
}

// totalsEachQuery builds that scan. Each different condition is worked out
// once for a row (D0, D1, ...), then which sets of them the row meets (K0, K1,
// ...), and each set's figures are aggregates over the rows that meet it. Rows
// that meet none are dropped first.
func (provider *Provider) totalsEachQuery(spec model.QuerySpec, request model.TotalsRequest) (string, []any, []bool, error) {
	plan, err := provider.buildOffsetQueryPlan(spec)
	if err != nil {
		return "", nil, nil, err
	}
	resolve, err := provider.columnExpressions(spec)
	if err != nil {
		return "", nil, nil, err
	}
	var read, worked, args = []string{}, []string{}, []any{}
	numeric := make([]bool, len(request.Columns))
	for index, column := range request.Columns {
		expression, columnType, expressionArgs, err := resolve(column)
		if err != nil {
			return "", nil, nil, err
		}
		args = append(args, expressionArgs...)
		numeric[index] = model.NumberColumnType(columnType)
		read = append(read, fmt.Sprintf("%s AS C%d", expression, index))
		worked = append(worked, fmt.Sprintf("COALESCE(TO_VARCHAR(C%d), '') <> '' AS F%d", index, index))
		if numeric[index] {
			worked = append(worked, fmt.Sprintf("TRY_TO_DOUBLE(TO_VARCHAR(C%d)) AS V%d", index, index))
		}
	}
	names := map[model.TotalsCondition]string{}
	keeps := make([]string, len(request.Each))
	var figures []string
	for at, when := range request.Each {
		met := make([]string, 0, len(when))
		for _, condition := range when {
			name, known := names[condition]
			if !known {
				expression, _, expressionArgs, err := resolve(condition.Column)
				if err != nil {
					return "", nil, nil, err
				}
				criterion, err := model.ParseCriterion(condition.Criterion)
				if err != nil {
					return "", nil, nil, err
				}
				sql, conditionArgs := criterionSQL(expression, criterion)
				args = append(append(args, expressionArgs...), conditionArgs...)
				name = fmt.Sprintf("D%d", len(names))
				names[condition] = name
				read = append(read, sql+" AS "+name)
			}
			met = append(met, name)
		}
		if len(met) == 0 {
			met = []string{"TRUE"}
		}
		keep := fmt.Sprintf("K%d", at)
		keeps[at] = keep
		worked = append(worked, "("+strings.Join(met, " AND ")+") AS "+keep)
		// COUNT_IF is NULL over no rows.
		figures = append(figures, fmt.Sprintf("COALESCE(COUNT_IF(%s), 0)", keep))
		for index := range request.Columns {
			figures = append(figures, fmt.Sprintf("COALESCE(COUNT_IF(%s AND F%d), 0)", keep, index))
			if numeric[index] {
				value := fmt.Sprintf("(IFF(%s, V%d, NULL))", keep, index)
				figures = append(figures, "COUNT"+value, "SUM"+value, "MIN"+value, "MAX"+value)
			}
		}
	}
	query := fmt.Sprintf("SELECT %s\nFROM (SELECT %s\nFROM (SELECT %s\n%s))\nWHERE %s",
		strings.Join(figures, ", "), strings.Join(worked, ", "), strings.Join(read, ", "), plan.baseSQL, strings.Join(keeps, " OR "))
	return query, append(args, plan.whereArgs...), numeric, nil
}
