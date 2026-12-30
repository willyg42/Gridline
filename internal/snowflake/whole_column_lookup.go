package snowflake

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/snowflakedb/gosnowflake/v2"
	"github.com/willyg42/gridline/internal/model"
)

// Lookup finds the first row of the session's result whose column equals the
// value, for XLOOKUP and VLOOKUP over whole columns, and reads that row's
// return columns. One query: the session's filters and search, the match, the
// order its pages are in and LIMIT 1. Rows with equal sort values are settled
// as the pages settle them, so the first match is the first one on screen; a
// table in no order at all gives any match.
func (provider *Provider) Lookup(parent context.Context, spec model.QuerySpec, request model.LookupRequest) (model.LookupResult, error) {
	scoped, spec, err := provider.providerForSpec(parent, spec)
	if err != nil {
		return model.LookupResult{}, err
	}
	if spec.Search != "" && len(scoped.searchColumns) == 0 {
		return model.LookupResult{}, model.ErrSearchDisabled
	}
	if len(request.Values) > 0 {
		return scoped.lookupEach(parent, scoped.inKeyOrder(spec), request)
	}
	return scoped.lookupOne(parent, scoped.inKeyOrder(spec), request)
}

// lookupOne looks up one value, over a definition inKeyOrder has been over.
func (provider *Provider) lookupOne(parent context.Context, spec model.QuerySpec, request model.LookupRequest) (model.LookupResult, error) {
	build, returned := provider.lookupQuery, len(request.Returns)
	if request.Position {
		// The place comes after the row's values.
		build, returned = provider.lookupPositionQuery, returned+1
	}
	query, args, err := build(spec, request)
	if errors.Is(err, errNoOrder) {
		return model.LookupResult{Unavailable: true, Reason: err.Error()}, nil
	}
	if err != nil {
		return model.LookupResult{}, err
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	rows, err := provider.db.QueryContext(gosnowflake.WithQueryIDChan(ctx, queryIDs), query, args...)
	if err != nil {
		return model.LookupResult{}, fmt.Errorf("look the value up in Snowflake: %w", err)
	}
	defer rows.Close()
	result := model.LookupResult{}
	if rows.Next() {
		values, err := scanRowValues(rows, returned)
		if err != nil {
			return model.LookupResult{}, err
		}
		for index, value := range values {
			values[index] = normalizeSnowflakeValue(value)
		}
		result = model.LookupResult{Found: true, Values: values}
		if request.Position {
			place, err := strconv.ParseInt(fmt.Sprint(values[returned-1]), 10, 64)
			if err != nil {
				return model.LookupResult{}, fmt.Errorf("read the row's place from Snowflake: %w", err)
			}
			result.Values, result.Position = values[:returned-1], place
		}
	}
	if err := rows.Err(); err != nil {
		return model.LookupResult{}, fmt.Errorf("look the value up in Snowflake: %w", err)
	}
	result.QueryID = receivedQueryID(queryIDs)
	return result, nil
}

// lookupQuery builds the search of a definition inKeyOrder has been over. A number matches a cell read as the same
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
	selected, args, err := lookupReturns(resolve, request.Returns)
	if err != nil {
		return "", nil, err
	}
	expression, _, matchArgs, err := resolve(request.Column)
	if err != nil {
		return "", nil, err
	}
	match, value := lookupMatch(expression, request.Value)
	order := provider.rowOrderSQL(plan, spec)
	if order != "" {
		order = "\nORDER BY " + order
	}
	query := "SELECT " + strings.Join(selected, ", ") + "\n" + plan.baseSQL + "\n  AND " + match + order + "\nLIMIT 1"
	args = append(append(append(append(args, plan.whereArgs...), matchArgs...), value), plan.windowArgs...)
	return query, args, nil
}

// lookupMatch is the condition that a cell equals a looked-up value.
func lookupMatch(expression string, wanted any) (string, any) {
	text := lookupText(expression)
	if number, ok := wanted.(float64); ok {
		return fmt.Sprintf("COALESCE(TRY_TO_DOUBLE(%s) = ?, FALSE)", text), number
	}
	return fmt.Sprintf("LOWER(%s) = LOWER(?)", text), strings.TrimSpace(fmt.Sprint(wanted))
}

// errNoOrder is why a row of a table in no order has no place.
var errNoOrder = errors.New("its rows are in no fixed order, so a row has no place among them; sort that sheet first")

// lookupPositionQuery finds the first matching row (or with Last, the last) and
// its place among all the rows of the view, numbered in the order of its pages.
// A view in no order has no place to give.
func (provider *Provider) lookupPositionQuery(spec model.QuerySpec, request model.LookupRequest) (string, []any, error) {
	plan, err := provider.buildOffsetQueryPlan(spec)
	if err != nil {
		return "", nil, err
	}
	order := provider.rowOrderSQL(plan, spec)
	if order == "" {
		return "", nil, errNoOrder
	}
	resolve, err := provider.columnExpressions(spec)
	if err != nil {
		return "", nil, err
	}
	selected, args, err := lookupReturns(resolve, request.Returns)
	if err != nil {
		return "", nil, err
	}
	expression, _, matchArgs, err := resolve(request.Column)
	if err != nil {
		return "", nil, err
	}
	match, value := lookupMatch(`GRIDLINE_KEY`, request.Value)
	outer := make([]string, len(request.Returns)+1)
	for index := range request.Returns {
		outer[index] = fmt.Sprintf("C%d", index)
	}
	outer[len(request.Returns)] = "GRIDLINE_ROW"
	direction := ""
	if request.Last {
		direction = " DESC"
	}
	query := "SELECT " + strings.Join(outer, ", ") + "\nFROM (\nSELECT " + strings.Join(selected, ", ") + ", " + expression + " AS GRIDLINE_KEY, ROW_NUMBER() OVER (ORDER BY " + order + ") AS GRIDLINE_ROW\n" +
		plan.baseSQL + "\n)\nWHERE " + match + "\nORDER BY GRIDLINE_ROW" + direction + "\nLIMIT 1"
	args = append(append(append(append(args, matchArgs...), plan.windowArgs...), plan.whereArgs...), value)
	return query, args, nil
}

// lookupText is a cell as a lookup compares it, before case is ignored.
func lookupText(expression string) string {
	return fmt.Sprintf("TRIM(COALESCE(TO_VARCHAR(%s), ''))", expression)
}

// lookupReturns selects a lookup's return columns as C0, C1 and so on.
func lookupReturns(resolve func(string) (string, string, []any, error), returns []string) ([]string, []any, error) {
	selected := make([]string, len(returns))
	var args []any
	for index, column := range returns {
		expression, _, expressionArgs, err := resolve(column)
		if err != nil {
			return nil, nil, err
		}
		selected[index] = fmt.Sprintf("%s AS C%d", expression, index)
		args = append(args, expressionArgs...)
	}
	return selected, args, nil
}

// lookupEach finds the first row for each of a list of values, as lookupOne
// does for one, in a single query.
func (provider *Provider) lookupEach(parent context.Context, spec model.QuerySpec, request model.LookupRequest) (model.LookupResult, error) {
	query, args, err := provider.lookupEachQuery(spec, request)
	if err != nil {
		return model.LookupResult{}, err
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	rows, err := provider.db.QueryContext(gosnowflake.WithQueryIDChan(ctx, queryIDs), query, args...)
	if err != nil {
		return model.LookupResult{}, fmt.Errorf("look the values up in Snowflake: %w", err)
	}
	defer rows.Close()
	result := model.LookupResult{Each: make([]model.LookupResult, len(request.Values))}
	unplaced := false
	for rows.Next() {
		values, err := scanRowValues(rows, len(request.Returns)+1)
		if err != nil {
			return model.LookupResult{}, err
		}
		for index, value := range values {
			values[index] = normalizeSnowflakeValue(value)
		}
		placed := false
		for index, value := range request.Values {
			if model.LookupMatches(values[0], value) {
				result.Each[index] = model.LookupResult{Found: true, Values: values[1:]}
				placed = true
			}
		}
		unplaced = unplaced || !placed
	}
	if err := rows.Err(); err != nil {
		return model.LookupResult{}, fmt.Errorf("look the values up in Snowflake: %w", err)
	}
	result.QueryID = receivedQueryID(queryIDs)
	if !unplaced {
		return result, nil
	}
	// Snowflake found a row for one of the values by letters it folds as Go does
	// not. The values without a row are looked up by themselves, so that none
	// in the table is said not to be there.
	for index, value := range request.Values {
		if result.Each[index].Found {
			continue
		}
		one, err := provider.lookupOne(parent, spec, request.One(value))
		if err != nil {
			return model.LookupResult{}, err
		}
		result.Each[index] = one
	}
	return result, nil
}

// lookupEachQuery builds that query: the rows whose column equals any of the
// values, and of those the first for each in the order of the pages, led by
// the column as it was compared.
func (provider *Provider) lookupEachQuery(spec model.QuerySpec, request model.LookupRequest) (string, []any, error) {
	plan, err := provider.buildOffsetQueryPlan(spec)
	if err != nil {
		return "", nil, err
	}
	resolve, err := provider.columnExpressions(spec)
	if err != nil {
		return "", nil, err
	}
	selected, returnArgs, err := lookupReturns(resolve, request.Returns)
	if err != nil {
		return "", nil, err
	}
	expression, _, keyArgs, err := resolve(request.Column)
	if err != nil {
		return "", nil, err
	}
	compared, bound := fmt.Sprintf("LOWER(%s)", lookupText(expression)), "LOWER(?)"
	if _, number := request.Values[0].(float64); number {
		compared, bound = fmt.Sprintf("TRY_TO_DOUBLE(%s)", lookupText(expression)), "?"
	}
	wanted := make([]string, len(request.Values))
	var args []any
	args = append(append(append(append(args, keyArgs...), returnArgs...), plan.whereArgs...), keyArgs...)
	for index, value := range request.Values {
		wanted[index] = bound
		if text, ok := value.(string); ok {
			value = strings.TrimSpace(text)
		}
		args = append(args, value)
	}
	args = append(args, keyArgs...)
	order := provider.rowOrderSQL(plan, spec)
	if order == "" {
		// A table in no order gives any of the matches.
		order = compared
		args = append(args, keyArgs...)
	} else {
		args = append(args, plan.windowArgs...)
	}
	query := "SELECT " + strings.Join(append([]string{compared + " AS GRIDLINE_MATCH"}, selected...), ", ") + "\n" + plan.baseSQL +
		"\n  AND " + compared + " IN (" + strings.Join(wanted, ", ") + ")" +
		"\nQUALIFY ROW_NUMBER() OVER (PARTITION BY " + compared + " ORDER BY " + order + ") = 1"
	return query, args, nil
}
