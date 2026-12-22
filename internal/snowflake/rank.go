package snowflake

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/snowflakedb/gosnowflake/v2"
	"github.com/willyg42/gridline/internal/model"
)

// Rank answers conditional formatting's ranking rules over the session's
// whole result, with its filters and search: one query, a part per rule. A
// range is the lowest and highest value; top or bottom N is the Nth value from
// that end, read from the N highest or lowest rows only.
func (provider *Provider) Rank(parent context.Context, spec model.QuerySpec, request model.RankRequest) (model.RankResult, error) {
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err != nil {
		return model.RankResult{}, err
	}
	if spec.Search != "" && len(scoped.searchColumns) == 0 {
		return model.RankResult{}, model.ErrSearchDisabled
	}
	query, args, err := scoped.rankQuery(spec, request.Rules)
	if err != nil {
		return model.RankResult{}, err
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	rows, err := scoped.db.QueryContext(gosnowflake.WithQueryIDChan(ctx, queryIDs), query, args...)
	if err != nil {
		return model.RankResult{}, fmt.Errorf("rank the columns in Snowflake: %w", err)
	}
	defer rows.Close()
	result := model.RankResult{Rules: make([]model.RankAnswer, len(request.Rules))}
	for rows.Next() {
		var index int
		var low, high sql.NullString
		if err := rows.Scan(&index, &low, &high); err != nil {
			return model.RankResult{}, fmt.Errorf("read the ranks from Snowflake: %w", err)
		}
		if index < 0 || index >= len(result.Rules) || (!low.Valid && !high.Valid) {
			continue
		}
		answer := model.RankAnswer{Available: true}
		if low.Valid {
			answer.Low = low.String
		}
		if high.Valid {
			answer.High = high.String
		}
		result.Rules[index] = answer
	}
	if err := rows.Err(); err != nil {
		return model.RankResult{}, fmt.Errorf("read the ranks from Snowflake: %w", err)
	}
	result.QueryID = receivedQueryID(queryIDs)
	return result, nil
}

// rankQuery builds one part per rule, joined with UNION ALL. Each part reads
// the column in its own type: dates as dates, everything else as a number,
// as the browser compares cells.
func (provider *Provider) rankQuery(spec model.QuerySpec, rules []model.RankRule) (string, []any, error) {
	plan, err := provider.buildOffsetQueryPlan(spec)
	if err != nil {
		return "", nil, err
	}
	resolve, err := provider.columnExpressions(spec)
	if err != nil {
		return "", nil, err
	}
	parts := make([]string, len(rules))
	var args []any
	for index, rule := range rules {
		expression, columnType, expressionArgs, err := resolve(rule.Column)
		if err != nil {
			return "", nil, err
		}
		value := fmt.Sprintf("TRY_TO_DOUBLE(TO_VARCHAR(%s))", expression)
		if columnType == "date" {
			value = fmt.Sprintf("TRY_TO_DATE(TO_VARCHAR(%s))", expression)
		}
		values := fmt.Sprintf("SELECT V FROM (SELECT %s AS V\n%s) WHERE V IS NOT NULL", value, plan.baseSQL)
		switch rule.Kind {
		case "range":
			parts[index] = fmt.Sprintf("SELECT %d, TO_VARCHAR(MIN(V)), TO_VARCHAR(MAX(V)) FROM (%s)", index, values)
		case "top":
			parts[index] = fmt.Sprintf("SELECT %d, TO_VARCHAR(MIN(V)), NULL FROM (%s ORDER BY V DESC LIMIT %d)", index, values, rule.Count)
		case "bottom":
			parts[index] = fmt.Sprintf("SELECT %d, NULL, TO_VARCHAR(MAX(V)) FROM (%s ORDER BY V ASC LIMIT %d)", index, values, rule.Count)
		default:
			return "", nil, fmt.Errorf("unknown ranking rule %q", rule.Kind)
		}
		args = append(append(args, expressionArgs...), plan.whereArgs...)
	}
	return strings.Join(parts, "\nUNION ALL\n"), args, nil
}
