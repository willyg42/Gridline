package snowflake

import (
	"context"
	"fmt"
	"strings"

	"github.com/snowflakedb/gosnowflake/v2"
	"github.com/willyg42/gridline/internal/model"
)

// findColumnKey names the calculated column FindNext adds for itself. It
// cannot clash with one of the person's: those keys are generated with a
// random suffix.
const findColumnKey = "__calculated__gridline_find"

// FindNext finds the next row with a cell that contains the text, for Enter in
// the find bar once the loaded rows hold no further match. Whether a row
// matches is worked out in Snowflake, as a calculated column over the columns
// on screen (CONTAINS, ignoring case, as the find bar matches). One count,
// with no ordering, settles a result with no match at all; otherwise that one
// column is read onward through the same offset query as the session's pages,
// at most model.FindScanLimit rows, so rows are counted in the pages' order.
func (provider *Provider) FindNext(parent context.Context, spec model.QuerySpec, request model.FindRequest) (model.FindResult, error) {
	scoped, spec, err := provider.providerForSpec(parent, spec)
	if err != nil {
		return model.FindResult{}, err
	}
	if spec.Search != "" && len(scoped.searchColumns) == 0 {
		return model.FindResult{}, model.ErrSearchDisabled
	}
	formula, ok := model.FindFormula(request.Text, request.Columns)
	if !ok {
		return model.FindResult{}, fmt.Errorf("none of these columns can be searched")
	}
	withFind := spec
	withFind.CalculatedColumns = append(append([]model.CalculatedColumnSpec{}, spec.CalculatedColumns...), model.CalculatedColumnSpec{
		Key: findColumnKey, Name: findColumnKey, Expression: formula, Type: "text",
	})
	query, args, err := scoped.findCountQuery(withFind)
	if err != nil {
		return model.FindResult{}, err
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	var rows, matching int64
	if err := scoped.db.QueryRowContext(gosnowflake.WithQueryIDChan(ctx, queryIDs), query, args...).Scan(&rows, &matching); err != nil {
		return model.FindResult{}, fmt.Errorf("count matches in Snowflake: %w", err)
	}
	offset, length := model.FindWindow(request, rows)
	if matching == 0 || length == 0 {
		return model.FindResult{Row: request.Row, Exact: true, Rows: rows, QueryID: receivedQueryID(queryIDs)}, nil
	}
	narrowed := withFind
	narrowed.Columns = []string{findColumnKey}
	narrowed.Limit = length
	page, err := scoped.queryAtCurrent(parent, narrowed, offset)
	if err != nil {
		return model.FindResult{}, err
	}
	matched := func(index int) bool {
		if index >= len(page.Rows) {
			return false
		}
		for _, value := range page.Rows[index] {
			switch typed := value.(type) {
			case bool:
				return typed
			case string:
				return strings.EqualFold(typed, "true")
			}
		}
		return false
	}
	result := model.FindInWindow(request, rows, offset, min(length, len(page.Rows)), matched)
	result.QueryID = page.QueryID
	return result, nil
}

// findCountQuery counts the session's rows and those that match, with its
// filters and search but no ordering.
func (provider *Provider) findCountQuery(spec model.QuerySpec) (string, []any, error) {
	plan, err := provider.buildOffsetQueryPlan(spec)
	if err != nil {
		return "", nil, err
	}
	_, calculationLookup, err := provider.compileCalculations(spec.CalculatedColumns)
	if err != nil {
		return "", nil, err
	}
	match := calculationLookup[strings.ToLower(findColumnKey)].expression
	query := fmt.Sprintf("SELECT COUNT(*), COUNT_IF(COALESCE((%s), FALSE))\n%s", match.SQL, plan.baseSQL)
	return query, append(append([]any{}, match.Args...), plan.whereArgs...), nil
}
