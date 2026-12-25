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
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err == nil {
		scoped, err = scoped.withWholeColumns(spec.CalculatedColumns)
	}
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
	identifier := ""
	expressionArgs := []any(nil)
	if column, found := scoped.resolveColumn(spec.Column); found {
		identifier = quoteSnowflakeIdentifier(column.name)
	} else if calculation, found := calculationLookup[strings.ToLower(spec.Column)]; found {
		identifier = "(" + calculation.expression.SQL + ")"
		expressionArgs = calculation.expression.Args
	} else {
		return model.DistinctValueResult{}, fmt.Errorf("unknown distinct-value column %q", spec.Column)
	}
	filterSQL, filterArgs, err := scoped.buildFilterPredicatesWithCalculations(spec.Filters, calculationLookup)
	if err != nil {
		return model.DistinctValueResult{}, err
	}
	searchSQL := "(? = '' OR " + ilikePredicate(identifier, "contains") + ")"
	rowSearchColumns := scoped.searchColumnsFor(spec.RowSearchColumns)
	query := fmt.Sprintf("SELECT TO_VARCHAR(%s) AS VALUE, COUNT(*) AS VALUE_COUNT\nFROM %s\nWHERE %s AND %s AND %s\nGROUP BY 1\nORDER BY 2 DESC, 1\nLIMIT ?", identifier, scoped.source, searchPredicateSQL(rowSearchColumns), filterSQL, searchSQL)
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
