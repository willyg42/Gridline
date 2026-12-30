package snowflake

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/snowflakedb/gosnowflake/v2"
	"github.com/willyg42/gridline/internal/model"
)

// Totals is the selection summary of whole columns over the session's result:
// one scan with its filters and search and no ordering. Each column is worked
// out once, in an inner query, then counted (filled cells, as the browser
// counts them) and, for number columns, summed.
func (provider *Provider) Totals(parent context.Context, spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	scoped, spec, err := provider.providerForSpec(parent, spec)
	if err != nil {
		return model.Totals{}, err
	}
	if spec.Search != "" && len(scoped.searchColumns) == 0 {
		return model.Totals{}, model.ErrSearchDisabled
	}
	if request.Rows != nil {
		// A stretch is only worth totalling when it is sure to be the rows the
		// grid shows at those positions.
		spec = scoped.inKeyOrder(spec)
		if spec.Sort == "" && len(scoped.stableTieTerms(spec)) == 0 {
			return model.Totals{Unavailable: true, Reason: model.UnfixedOrderReason}, nil
		}
	}
	if request.Nth != nil {
		return scoped.nthNumber(parent, spec, request)
	}
	if len(request.Each) > 0 {
		return scoped.totalsEach(parent, spec, request)
	}
	query, args, numeric, err := scoped.totalsQuery(spec, request)
	if err != nil {
		return model.Totals{}, err
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	var rows, distinct int64
	columns := make([]model.ColumnTotals, len(request.Columns))
	type numbers struct{ sum, minimum, maximum, variance sql.NullFloat64 }
	figures := make([]numbers, len(request.Columns))
	percentiles := make([]sql.NullFloat64, len(request.Percentiles))
	destinations := []any{&rows}
	for index := range request.Columns {
		destinations = append(destinations, &columns[index].Count)
		if numeric[index] {
			destinations = append(destinations, &columns[index].Numbers, &figures[index].sum, &figures[index].minimum, &figures[index].maximum)
			for at := range percentiles {
				destinations = append(destinations, &percentiles[at])
			}
			if request.Spread {
				destinations = append(destinations, &figures[index].variance)
			}
		}
	}
	if request.Distinct {
		destinations = append(destinations, &distinct)
	}
	if err := scoped.db.QueryRowContext(gosnowflake.WithQueryIDChan(ctx, queryIDs), query, args...).Scan(destinations...); err != nil {
		return model.Totals{}, fmt.Errorf("total the columns in Snowflake: %w", err)
	}
	for index := range columns {
		columns[index].Sum = nullableFloat(figures[index].sum)
		columns[index].Minimum = nullableFloat(figures[index].minimum)
		columns[index].Maximum = nullableFloat(figures[index].maximum)
		if figures[index].variance.Valid {
			deviations := figures[index].variance.Float64 * float64(columns[index].Numbers)
			columns[index].Deviations = &deviations
		}
	}
	totals := model.CombineTotals(rows, columns)
	for _, percentile := range percentiles {
		totals.Percentiles = append(totals.Percentiles, nullableFloat(percentile))
	}
	totals.PercentilesApproximate = len(percentiles) > 0
	if request.Distinct {
		totals.Distinct = &distinct
	}
	totals.QueryID = receivedQueryID(queryIDs)
	return totals, nil
}

func nullableFloat(value sql.NullFloat64) *float64 {
	if !value.Valid {
		return nil
	}
	number := value.Float64
	return &number
}

// nthNumber is the Nth largest or smallest number of one column: Snowflake
// keeps only that many rows as it reads, so the column is not sorted whole.
func (provider *Provider) nthNumber(parent context.Context, spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	query, args, numeric, err := provider.totalsQuery(spec, request)
	if err != nil || !numeric[0] {
		return model.Totals{}, err
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	var number sql.NullFloat64
	// No row means the column holds fewer numbers than that.
	err = provider.db.QueryRowContext(gosnowflake.WithQueryIDChan(ctx, queryIDs), query, args...).Scan(&number)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return model.Totals{}, fmt.Errorf("find the number in Snowflake: %w", err)
	}
	return model.Totals{NthNumber: nullableFloat(number), QueryID: receivedQueryID(queryIDs)}, nil
}

// totalsQuery builds the scan; numeric says which columns are summed. A
// median or percentile is Snowflake's estimate, as column statistics give it:
// an exact one would sort the whole column. With Nth the statement reads that
// one number instead.
func (provider *Provider) totalsQuery(spec model.QuerySpec, request model.TotalsRequest) (string, []any, []bool, error) {
	columns, when, rows := request.Columns, request.When, request.Rows
	plan, err := provider.buildOffsetQueryPlan(spec)
	if err != nil {
		return "", nil, nil, err
	}
	resolve, err := provider.columnExpressions(spec)
	if err != nil {
		return "", nil, nil, err
	}
	inner := make([]string, len(columns))
	outer := []string{"COUNT(*)"}
	numeric := make([]bool, len(columns))
	var args []any
	for index, column := range columns {
		expression, columnType, expressionArgs, err := resolve(column)
		if err != nil {
			return "", nil, nil, err
		}
		args = append(args, expressionArgs...)
		name := fmt.Sprintf("C%d", index)
		inner[index] = expression + " AS " + name
		// COUNT_IF is NULL over no rows, which a condition may leave.
		outer = append(outer, fmt.Sprintf("COALESCE(COUNT_IF(COALESCE(TO_VARCHAR(%s), '') <> ''), 0)", name))
		if model.NumberColumnType(columnType) {
			numeric[index] = true
			value := fmt.Sprintf("TRY_TO_DOUBLE(TO_VARCHAR(%s))", name)
			outer = append(outer, "COUNT("+value+")", "SUM("+value+")", "MIN("+value+")", "MAX("+value+")")
			for _, share := range request.Percentiles {
				// Snowflake takes the share as a constant; it is a number already checked.
				outer = append(outer, fmt.Sprintf("APPROX_PERCENTILE(%s, %s)", value, strconv.FormatFloat(share, 'f', -1, 64)))
			}
			if request.Spread {
				outer = append(outer, "VAR_POP("+value+")")
			}
		}
	}
	if request.Distinct {
		// Blank cells are left out, as they are of the count of filled cells.
		outer = append(outer, "COUNT(DISTINCT IFF(COALESCE(TO_VARCHAR(C0), '') <> '', C0, NULL))")
	}
	// Every condition must hold, as COUNTIFS requires.
	keep := ""
	if len(when) > 0 {
		conditions := make([]string, len(when))
		for index, condition := range when {
			expression, _, expressionArgs, err := resolve(condition.Column)
			if err != nil {
				return "", nil, nil, err
			}
			criterion, err := model.ParseCriterion(condition.Criterion)
			if err != nil {
				return "", nil, nil, err
			}
			sql, conditionArgs := criterionSQL(expression, criterion)
			conditions[index] = sql
			args = append(append(args, expressionArgs...), conditionArgs...)
		}
		inner = append(inner, "("+strings.Join(conditions, " AND ")+") AS GRIDLINE_KEEP")
		keep = "\nWHERE GRIDLINE_KEEP"
	}
	base, baseArgs := plan.baseSQL, plan.whereArgs
	if rows != nil {
		// A stretch of rows is the session's rows in its order, from one row
		// to another, as its pages count them: rows with equal sort values are
		// settled the same way, or the stretch could begin or end on others.
		order := provider.rowOrderSQL(plan, spec)
		if order == "" {
			return "", nil, nil, errors.New("these rows have no fixed order to count a stretch in")
		}
		order = "\nORDER BY " + order
		base = "FROM (SELECT *\n" + plan.baseSQL + order + "\nLIMIT ? OFFSET ?)"
		baseArgs = append(append(append([]any{}, plan.whereArgs...), plan.windowArgs...), rows.To-rows.From+1, rows.From-1)
	}
	source := fmt.Sprintf("FROM (SELECT %s\n%s)%s", strings.Join(inner, ", "), base, keep)
	query := "SELECT " + strings.Join(outer, ", ") + "\n" + source
	if request.Nth != nil {
		direction := "ASC"
		if request.Nth.Largest {
			direction = "DESC"
		}
		query = fmt.Sprintf("SELECT V\nFROM (SELECT TRY_TO_DOUBLE(TO_VARCHAR(C0)) AS V\n%s)\nWHERE V IS NOT NULL\nORDER BY V %s\nLIMIT 1 OFFSET %d", source, direction, request.Nth.Count-1)
	}
	return query, append(args, baseArgs...), numeric, nil
}

// columnExpressions resolves a session's column keys to SQL: a source column,
// or a calculated column worked out in the warehouse with its bound values.
func (provider *Provider) columnExpressions(spec model.QuerySpec) (func(string) (string, string, []any, error), error) {
	_, calculationLookup, err := provider.compileCalculations(spec.CalculatedColumns)
	if err != nil {
		return nil, err
	}
	return func(column string) (string, string, []any, error) {
		if calculation, found := calculationLookup[strings.ToLower(column)]; found {
			return "(" + calculation.expression.SQL + ")", calculation.column.Type, calculation.expression.Args, nil
		}
		if resolved, found := provider.resolveColumn(column); found {
			return quoteSnowflakeIdentifier(resolved.name), resolved.ui.Type, nil, nil
		}
		return "", "", nil, fmt.Errorf("unknown column %q", column)
	}, nil
}

// criterionSQL is a criterion as a condition on an expression, never NULL,
// meaning what model.Criterion.Matches means.
func criterionSQL(expression string, criterion model.Criterion) (string, []any) {
	text := fmt.Sprintf("COALESCE(TO_VARCHAR(%s), '')", expression)
	if criterion.Numeric {
		number := fmt.Sprintf("TRY_TO_DOUBLE(TRIM(%s))", text)
		if criterion.Operator == "<>" {
			return fmt.Sprintf("COALESCE(%s <> ?, TRUE)", number), []any{criterion.Number}
		}
		return fmt.Sprintf("COALESCE(%s %s ?, FALSE)", number, criterion.Operator), []any{criterion.Number}
	}
	switch criterion.Operator {
	case "=", "<>":
		match := fmt.Sprintf("(LOWER(%s) = LOWER(?))", text)
		value := any(criterion.Text)
		if criterion.Wildcard {
			match, value = fmt.Sprintf("(LOWER(%s) LIKE ? ESCAPE '\\\\')", text), criterion.LikePattern()
		}
		if criterion.Operator == "<>" {
			match = "NOT " + match
		}
		return match, []any{value}
	}
	return fmt.Sprintf("(%s <> '' AND LOWER(%s) %s LOWER(?))", text, text, criterion.Operator), []any{criterion.Text}
}
