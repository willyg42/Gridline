package snowflake

import (
	"context"
	"fmt"
	"strings"

	"github.com/snowflakedb/gosnowflake/v2"
	"github.com/willyg42/gridline/internal/model"
)

// Lookup finds the first row of the session's result whose column equals the
// value, for XLOOKUP and VLOOKUP over whole columns, and reads that row's
// return columns. One query: the session's filters and search, the match, its
// ordering and LIMIT 1, so Snowflake stops at the first match once the rows
// are ordered, or at any match when they have no order.
func (provider *Provider) Lookup(parent context.Context, spec model.QuerySpec, request model.LookupRequest) (model.LookupResult, error) {
	scoped, spec, err := provider.providerForSpec(parent, spec)
	if err != nil {
		return model.LookupResult{}, err
	}
	if spec.Search != "" && len(scoped.searchColumns) == 0 {
		return model.LookupResult{}, model.ErrSearchDisabled
	}
	query, args, err := scoped.lookupQuery(spec, request)
	if err != nil {
		return model.LookupResult{}, err
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	rows, err := scoped.db.QueryContext(gosnowflake.WithQueryIDChan(ctx, queryIDs), query, args...)
	if err != nil {
		return model.LookupResult{}, fmt.Errorf("look the value up in Snowflake: %w", err)
	}
	defer rows.Close()
	result := model.LookupResult{}
	if rows.Next() {
		values, err := scanRowValues(rows, len(request.Returns))
		if err != nil {
			return model.LookupResult{}, err
		}
		for index, value := range values {
			values[index] = normalizeSnowflakeValue(value)
		}
		result = model.LookupResult{Found: true, Values: values}
	}
	if err := rows.Err(); err != nil {
		return model.LookupResult{}, fmt.Errorf("look the value up in Snowflake: %w", err)
	}
	result.QueryID = receivedQueryID(queryIDs)
	return result, nil
}

// lookupQuery builds the search. A number matches a cell read as the same
// number; text matches the cell's text, trimmed and ignoring case.
func (provider *Provider) lookupQuery(spec model.QuerySpec, request model.LookupRequest) (string, []any, error) {
	plan, err := provider.buildOffsetQueryPlan(spec)
	if err != nil {
		return "", nil, err
	}
	resolve, err := provider.columnExpressions(spec)
	if err != nil {
		return "", nil, err
	}
	selected := make([]string, len(request.Returns))
	var args []any
	for index, column := range request.Returns {
		expression, _, expressionArgs, err := resolve(column)
		if err != nil {
			return "", nil, err
		}
		selected[index] = fmt.Sprintf("%s AS C%d", expression, index)
		args = append(args, expressionArgs...)
	}
	expression, _, matchArgs, err := resolve(request.Column)
	if err != nil {
		return "", nil, err
	}
	text := fmt.Sprintf("TRIM(COALESCE(TO_VARCHAR(%s), ''))", expression)
	var match string
	var value any
	switch typed := request.Value.(type) {
	case float64:
		match, value = fmt.Sprintf("COALESCE(TRY_TO_DOUBLE(%s) = ?, FALSE)", text), typed
	default:
		match, value = fmt.Sprintf("LOWER(%s) = LOWER(?)", text), strings.TrimSpace(fmt.Sprint(typed))
	}
	order := ""
	if plan.windowOrder != "" {
		order = "\nORDER BY " + plan.windowOrder
	}
	query := "SELECT " + strings.Join(selected, ", ") + "\n" + plan.baseSQL + "\n  AND " + match + order + "\nLIMIT 1"
	args = append(append(append(append(args, plan.whereArgs...), matchArgs...), value), plan.windowArgs...)
	return query, args, nil
}
