package snowflake

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/snowflakedb/gosnowflake/v2"
	"github.com/willyg42/gridline/internal/model"
)

// Totals is the selection summary of whole columns over the session's result:
// one scan with its filters and search and no ordering. Each column is worked
// out once, in an inner query, then counted (filled cells, as the browser
// counts them) and, for number columns, summed.
func (provider *Provider) Totals(parent context.Context, spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err != nil {
		return model.Totals{}, err
	}
	if spec.Search != "" && len(scoped.searchColumns) == 0 {
		return model.Totals{}, model.ErrSearchDisabled
	}
	query, args, numeric, err := scoped.totalsQuery(spec, request.Columns)
	if err != nil {
		return model.Totals{}, err
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	var rows int64
	columns := make([]model.ColumnTotals, len(request.Columns))
	type numbers struct{ sum, minimum, maximum sql.NullFloat64 }
	figures := make([]numbers, len(request.Columns))
	destinations := []any{&rows}
	for index := range request.Columns {
		destinations = append(destinations, &columns[index].Count)
		if numeric[index] {
			destinations = append(destinations, &columns[index].Numbers, &figures[index].sum, &figures[index].minimum, &figures[index].maximum)
		}
	}
	if err := scoped.db.QueryRowContext(gosnowflake.WithQueryIDChan(ctx, queryIDs), query, args...).Scan(destinations...); err != nil {
		return model.Totals{}, fmt.Errorf("total the columns in Snowflake: %w", err)
	}
	for index := range columns {
		columns[index].Sum = nullableFloat(figures[index].sum)
		columns[index].Minimum = nullableFloat(figures[index].minimum)
		columns[index].Maximum = nullableFloat(figures[index].maximum)
	}
	totals := model.CombineTotals(rows, columns)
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

// totalsQuery builds the scan; numeric says which columns are summed.
func (provider *Provider) totalsQuery(spec model.QuerySpec, columns []string) (string, []any, []bool, error) {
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
		outer = append(outer, fmt.Sprintf("COUNT_IF(COALESCE(TO_VARCHAR(%s), '') <> '')", name))
		if model.NumberColumnType(columnType) {
			numeric[index] = true
			value := fmt.Sprintf("TRY_TO_DOUBLE(TO_VARCHAR(%s))", name)
			outer = append(outer, "COUNT("+value+")", "SUM("+value+")", "MIN("+value+")", "MAX("+value+")")
		}
	}
	query := fmt.Sprintf("SELECT %s\nFROM (SELECT %s\n%s)", strings.Join(outer, ", "), strings.Join(inner, ", "), plan.baseSQL)
	return query, append(args, plan.whereArgs...), numeric, nil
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
