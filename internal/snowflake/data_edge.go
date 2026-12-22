package snowflake

import (
	"context"
	"fmt"
	"strings"

	"github.com/snowflakedb/gosnowflake/v2"
	"github.com/willyg42/gridline/internal/model"
)

// DataEdge finds where Ctrl with Up or Down lands in one column of a session's
// result. One count, with no ordering, settles a column with no blanks or only
// blanks. Otherwise the column alone is read onward from the current row, at
// most model.DataEdgeScanLimit rows, through the same offset query as the
// session's pages, so the order is the pages' order (a sorted session reads
// from its saved, numbered result once it has one).
func (provider *Provider) DataEdge(parent context.Context, spec model.QuerySpec, request model.DataEdgeRequest) (model.DataEdgeResult, error) {
	scoped, spec, err := provider.providerForSpec(parent, spec)
	if err != nil {
		return model.DataEdgeResult{}, err
	}
	if spec.Search != "" && len(scoped.searchColumns) == 0 {
		return model.DataEdgeResult{}, model.ErrSearchDisabled
	}
	query, args, err := scoped.dataEdgeCountQuery(spec, request.Column)
	if err != nil {
		return model.DataEdgeResult{}, err
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	var rows, blanks int64
	if err := scoped.db.QueryRowContext(gosnowflake.WithQueryIDChan(ctx, queryIDs), query, args...).Scan(&rows, &blanks); err != nil {
		return model.DataEdgeResult{}, fmt.Errorf("count blanks in Snowflake: %w", err)
	}
	if result, ok := model.DataEdgeFromCounts(request, rows, blanks); ok {
		result.QueryID = receivedQueryID(queryIDs)
		return result, nil
	}
	offset, length, from := model.DataEdgeWindow(request, rows)
	narrowed := spec
	narrowed.Columns = []string{request.Column}
	narrowed.Limit = length
	page, err := scoped.queryAtCurrent(parent, narrowed, offset)
	if err != nil {
		return model.DataEdgeResult{}, err
	}
	if len(page.Columns) != 1 {
		return model.DataEdgeResult{}, fmt.Errorf("column %q cannot be read", request.Column)
	}
	// Each row holds the one column, under its Snowflake name.
	values := make([]any, len(page.Rows))
	for index, row := range page.Rows {
		for _, value := range row {
			values[index] = value
		}
	}
	if from >= len(values) {
		// The result changed under the session; stay where the browser is.
		return model.DataEdgeResult{Row: request.Row, Exact: true, Rows: rows, QueryID: page.QueryID}, nil
	}
	result := model.DataEdgeInWindow(request, rows, offset, values, from)
	result.QueryID = page.QueryID
	return result, nil
}

// dataEdgeCountQuery counts the session's rows and the blanks in one column,
// with its filters and search but no ordering. Blank is what the is-blank
// filter means: null, or empty once turned into text.
func (provider *Provider) dataEdgeCountQuery(spec model.QuerySpec, column string) (string, []any, error) {
	plan, err := provider.buildOffsetQueryPlan(spec)
	if err != nil {
		return "", nil, err
	}
	_, calculationLookup, err := provider.compileCalculations(spec.CalculatedColumns)
	if err != nil {
		return "", nil, err
	}
	expression, expressionArgs := "", []any(nil)
	if calculation, found := calculationLookup[strings.ToLower(column)]; found {
		expression, expressionArgs = "("+calculation.expression.SQL+")", calculation.expression.Args
	} else if resolved, found := provider.resolveColumn(column); found {
		expression = quoteSnowflakeIdentifier(resolved.name)
	} else {
		return "", nil, fmt.Errorf("unknown column %q", column)
	}
	query := fmt.Sprintf("SELECT COUNT(*), COUNT_IF(COALESCE(TO_VARCHAR(%s), '') = '')\n%s", expression, plan.baseSQL)
	return query, append(append([]any{}, expressionArgs...), plan.whereArgs...), nil
}
