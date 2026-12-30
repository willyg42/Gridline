package snowflake

import (
	"context"
	"fmt"
	"strings"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"

	"github.com/willyg42/gridline/internal/model"
)

func (provider *Provider) DistinctValues(parent context.Context, spec model.DistinctValueSpec) (model.DistinctValueResult, error) {
	if err := model.ValidateDistinctValueSpec(&spec); err != nil {
		return model.DistinctValueResult{}, err
	}
	scoped, err := provider.summarySource(parent, spec.Source, &spec.CalculatedColumns, append(append([]model.Filter{}, spec.Filters...), spec.PivotFilters...), spec.Column)
	if err != nil {
		return model.DistinctValueResult{}, err
	}
	if spec.RowSearch != "" && len(scoped.searchColumns) == 0 {
		return model.DistinctValueResult{}, model.ErrSearchDisabled
	}
	_, calculationLookup, err := scoped.compileCalculations(spec.CalculatedColumns)
	if err != nil {
		return model.DistinctValueResult{}, err
	}
	identifier, columnType := "", ""
	expressionArgs := []any(nil)
	if column, found := scoped.resolveColumn(spec.Column); found {
		identifier, columnType = quoteSnowflakeIdentifier(column.name), column.ui.Type
	} else if calculation, found := calculationLookup[strings.ToLower(spec.Column)]; found {
		identifier = "(" + calculation.expression.SQL + ")"
		expressionArgs, columnType = calculation.expression.Args, calculation.column.Type
	} else {
		return model.DistinctValueResult{}, fmt.Errorf("unknown distinct-value column %q", spec.Column)
	}
	shown, order := fmt.Sprintf("TO_VARCHAR(%s)", identifier), "2 DESC, 1"
	if spec.ByMonth {
		if columnType != "date" {
			return model.DistinctValueResult{}, fmt.Errorf("%q is not a date column", spec.Column)
		}
		shown, order = fmt.Sprintf("TO_VARCHAR(TO_DATE(%s), 'YYYY-MM')", identifier), "1 DESC NULLS LAST"
	}
	filterSQL, filterArgs, err := scoped.buildFilterPredicatesWithCalculations(spec.Filters, calculationLookup)
	if err != nil {
		return model.DistinctValueResult{}, err
	}
	searchSQL := "(? = '' OR " + ilikePredicate(identifier, "contains") + ")"
	rowSearchColumns := scoped.searchColumnsFor(spec.RowSearchColumns)
	query := fmt.Sprintf("SELECT %s AS VALUE, COUNT(*) AS VALUE_COUNT\nFROM %s\nWHERE %s AND %s AND %s\nGROUP BY 1\nORDER BY %s\nLIMIT ?", shown, scoped.source, searchPredicateSQL(rowSearchColumns), filterSQL, searchSQL, order)
	// Placeholders appear in this order in the SQL: the projected expression,
	// the row search, the filters, the search emptiness check, the expression
	// inside the search predicate, then the escaped search pattern and the limit.
	searchValues := searchArgs(spec.Search, 1)
	args := append([]any(nil), expressionArgs...)
	args = append(args, searchArgs(spec.RowSearch, len(rowSearchColumns))...)
	args = append(args, filterArgs...)
	args = append(args, searchValues[0])
	args = append(args, expressionArgs...)
	args = append(args, searchValues[1], spec.Limit+1)
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	started := time.Now()
	rows, err := scoped.db.QueryContext(ctx, query, args...)
	if err != nil {
		return model.DistinctValueResult{}, fmt.Errorf("query Snowflake distinct values: %w", err)
	}
	defer rows.Close()
	values := make([]model.DistinctValue, 0, spec.Limit+1)
	for rows.Next() {
		var value any
		var count int64
		if err := rows.Scan(&value, &count); err != nil {
			return model.DistinctValueResult{}, fmt.Errorf("scan Snowflake distinct value: %w", err)
		}
		values = append(values, model.DistinctValue{Value: normalizeSnowflakeValue(value), Count: count})
	}
	if err := rows.Err(); err != nil {
		return model.DistinctValueResult{}, fmt.Errorf("read Snowflake distinct values: %w", err)
	}
	truncated := len(values) > spec.Limit
	if truncated {
		values = values[:spec.Limit]
	}
	queryID := receivedQueryID(queryIDs)
	return model.DistinctValueResult{Values: values, QueryID: queryID, ElapsedMS: time.Since(started).Milliseconds(), Truncated: truncated}, nil
}
