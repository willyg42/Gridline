package snowflake

import (
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/willyg42/gridline/internal/formula"
	"github.com/willyg42/gridline/internal/model"
)

// wholeColumnPrefix names the columns a provider reading whole-column
// functions adds to its source: __GRIDLINE_WHOLE_1, _2 and so on.
const wholeColumnPrefix = "__GRIDLINE_WHOLE_"

// maximumWholeColumns bounds the whole-column calls of one request.
const maximumWholeColumns = 16

// errWholeColumnsUnread is a whole-column function met by a provider that was
// not given the request's calculated columns first (withWholeColumns).
var errWholeColumnsUnread = errors.New("whole-column functions such as RANK([Pay]) can't be used here")

// withWholeColumns is the provider for a request whose calculated columns use
// whole-column functions (RANK([Pay]), [Pay] / SUM([Pay]), WITHIN(…)): it reads
// the source with each call worked out once as a window over the whole table,
//
//	(SELECT *, RANK() OVER (…) AS "__GRIDLINE_WHOLE_1" FROM source)
//
// so pages, sorting, filters, totals, pivots and exports read those columns
// like the source's own, and agree. Without such a function it is the provider
// itself. The windows read every row of the table, whatever the sheet's search
// and filters, as a spreadsheet's formula over a column does.
func (provider *Provider) withWholeColumns(specs []model.CalculatedColumnSpec) (*Provider, error) {
	if provider.wholeColumns != nil {
		return provider, nil
	}
	var calls []formula.WholeColumn
	seen := map[string]bool{}
	var plain []model.CalculatedColumnSpec
	whole := map[string]bool{}
	for _, spec := range specs {
		node, err := formula.Parse(spec.Expression)
		if err != nil || !formula.UsesWholeColumns(node) {
			// A formula that does not parse is reported when it is compiled.
			plain = append(plain, spec)
			continue
		}
		whole[strings.ToLower(strings.TrimSpace(spec.Key))] = true
		whole[strings.ToLower(strings.TrimSpace(spec.Name))] = true
		if _, err := formula.ReplaceWholeColumns(node, func(call formula.WholeColumn) (*formula.Node, error) {
			if !seen[call.Key()] {
				seen[call.Key()] = true
				calls = append(calls, call)
			}
			return &formula.Node{Kind: "number", Value: "0"}, nil
		}); err != nil {
			return nil, fmt.Errorf("calculated column %q: %w", spec.Name, err)
		}
	}
	if len(calls) == 0 {
		return provider, nil
	}
	if len(calls) > maximumWholeColumns {
		return nil, fmt.Errorf("a sheet can use up to %d different whole-column functions", maximumWholeColumns)
	}
	// A whole-column function reads a table column, or a calculated column
	// that uses none itself.
	_, lookup, err := provider.compileCalculations(plain)
	if err != nil {
		return nil, err
	}
	resolve := func(name string) (sqlExpression, error) {
		if column, found := provider.resolveColumn(name); found {
			return sqlExpression{SQL: quoteSnowflakeIdentifier(column.name)}, nil
		}
		key := strings.ToLower(strings.TrimSpace(name))
		if calculation, found := lookup[key]; found {
			if len(calculation.expression.Args) > 0 {
				return sqlExpression{}, fmt.Errorf("a whole-column function reads a table column, or a calculated column with no text or number in its formula, not [%s]", name)
			}
			return calculation.expression, nil
		}
		if whole[key] {
			return sqlExpression{}, fmt.Errorf("a whole-column function can't read [%s], which uses one itself", name)
		}
		return sqlExpression{}, fmt.Errorf("unknown column [%s]", name)
	}
	names := make(map[string]string, len(calls))
	projections := make([]string, 0, len(calls))
	// A criterion's value (SUMIF's "Active") is a bind argument. The windows
	// come before the source in the SQL, so their arguments come before its own.
	var projectionArgs []any
	for index, call := range calls {
		windowSQL, args, err := wholeColumnSQL(call, resolve)
		if err != nil {
			return nil, err
		}
		name := wholeColumnPrefix + strconv.Itoa(index+1)
		names[call.Key()] = name
		projections = append(projections, windowSQL+" AS "+quoteSnowflakeIdentifier(name))
		projectionArgs = append(projectionArgs, args...)
	}
	return provider.inherit(&Provider{
		db: provider.db, source: fmt.Sprintf("(SELECT *, %s\nFROM %s)", strings.Join(projections, ", "), provider.source),
		sourceArgs: append(projectionArgs, provider.sourceArgs...), sourceMetadata: provider.sourceMetadata, asOf: provider.asOf,
		approximateRows: provider.approximateRows, warehouse: provider.warehouse, countMode: provider.countMode,
		database: provider.database, schema: provider.schema, cursorConfig: provider.cursorConfig, searchConfig: provider.searchConfig,
		columns: provider.columns, cursorColumns: provider.cursorColumns, searchColumns: provider.searchColumns,
		queries: provider.queries, lookupInfoFor: provider.lookupInfoFor, runSaved: provider.runSaved,
		grouped: provider.grouped, available: provider.available, wholeColumns: names, withholding: provider.withholding,
	}), nil
}

// replaceWholeColumns puts the provider's whole columns in place of a
// formula's whole-column calls.
func (provider *Provider) replaceWholeColumns(node *formula.Node) (*formula.Node, error) {
	return formula.ReplaceWholeColumns(node, func(call formula.WholeColumn) (*formula.Node, error) {
		name, found := provider.wholeColumns[call.Key()]
		if !found {
			return nil, errWholeColumnsUnread
		}
		return &formula.Node{Kind: "raw", Raw: &sqlExpression{SQL: quoteSnowflakeIdentifier(name)}}, nil
	})
}

// wholeColumnSQL is one whole-column call as a window over the whole table,
// with the arguments its SQL binds. RANK and PERCENTRANK leave a blank value
// blank and rank the others among themselves; the summaries skip blanks, as
// Snowflake's aggregates do.
func wholeColumnSQL(call formula.WholeColumn, resolve func(string) (sqlExpression, error)) (string, []any, error) {
	value, err := resolve(call.Column)
	if err != nil {
		return "", nil, err
	}
	if len(value.Args) > 0 {
		return "", nil, fmt.Errorf("a whole-column function reads a table column, or a calculated column with no text or number in its formula, not [%s]", call.Column)
	}
	partition := make([]string, 0, len(call.Groups)+1)
	for _, group := range call.Groups {
		expression, err := resolve(group)
		if err != nil {
			return "", nil, err
		}
		if len(expression.Args) > 0 {
			return "", nil, fmt.Errorf("WITHIN groups by a table column, or a calculated column with no text or number in its formula, not [%s]", group)
		}
		partition = append(partition, expression.SQL)
	}
	over := func(order string) string {
		clauses := make([]string, 0, 2)
		if len(partition) > 0 {
			clauses = append(clauses, "PARTITION BY "+strings.Join(partition, ", "))
		}
		if order != "" {
			clauses = append(clauses, "ORDER BY "+order)
		}
		return "OVER (" + strings.Join(clauses, " ") + ")"
	}
	v := value.SQL
	var args []any
	if call.Criteria != nil {
		// SUMIF and its kin: the value counts only on the rows that meet the
		// criterion; a total of none is 0, as in a spreadsheet.
		condition, conditionArgs, err := criteriaSQL(*call.Criteria, resolve)
		if err != nil {
			return "", nil, err
		}
		args = conditionArgs
		for _, further := range call.And {
			next, nextArgs, err := criteriaSQL(further, resolve)
			if err != nil {
				return "", nil, err
			}
			condition = "(" + condition + ") AND (" + next + ")"
			args = append(args, nextArgs...)
		}
		switch call.Function {
		case "SUMIF":
			return "COALESCE(SUM(IFF(" + condition + ", " + v + ", NULL)) " + over("") + ", 0)", args, nil
		case "COUNTIF":
			return "COUNT(IFF(" + condition + ", 1, NULL)) " + over(""), args, nil
		case "AVERAGEIF":
			return "AVG(IFF(" + condition + ", " + v + ", NULL)) " + over(""), args, nil
		}
	}
	switch call.Function {
	case "NTILE":
		// The group of each row's place in order, from its rank: equal values
		// share a group, and every read of a page gives the same groups, which
		// NTILE's own dealing of ties does not promise. Blank values stay out.
		partition = append(partition, "("+v+" IS NULL)")
		return fmt.Sprintf("IFF(%s IS NULL, NULL, FLOOR((RANK() %s - 1) * %d / COUNT(%s) %s) + 1)", v, over(v+" ASC"), call.Buckets, v, over("")), nil, nil
	case "RANK", "PERCENTRANK":
		// Blank values rank apart, so they neither take a rank nor move the others'.
		partition = append(partition, "("+v+" IS NULL)")
		if call.Function == "RANK" {
			direction := "DESC"
			if call.Order == "asc" {
				direction = "ASC"
			}
			return fmt.Sprintf("IFF(%s IS NULL, NULL, RANK() %s)", v, over(v+" "+direction)), nil, nil
		}
		return fmt.Sprintf("IFF(%s IS NULL, NULL, PERCENT_RANK() %s)", v, over(v+" ASC")), nil, nil
	case "SUM":
		return "SUM(" + v + ") " + over(""), nil, nil
	case "AVERAGE":
		return "AVG(" + v + ") " + over(""), nil, nil
	case "COUNT":
		return "COUNT(" + v + ") " + over(""), nil, nil
	case "MEDIAN":
		return "MEDIAN(" + v + ") " + over(""), nil, nil
	case "PERCENTILE", "QUARTILE":
		// The fraction is a number the formula parser read, written out here.
		return fmt.Sprintf("PERCENTILE_CONT(%s) WITHIN GROUP (ORDER BY %s) %s", strconv.FormatFloat(call.Fraction, 'f', -1, 64), v, over("")), nil, nil
	}
	return "", nil, fmt.Errorf("function %s is not a whole-column function", call.Function)
}

// criteriaSQL is a criterion as a condition on its column, its value bound:
// a number compares as a number (text that is not one never matches, except
// with <>), other text without case, and "" is a blank cell.
func criteriaSQL(criteria formula.Criteria, resolve func(string) (sqlExpression, error)) (string, []any, error) {
	column, err := resolve(criteria.Column)
	if err != nil {
		return "", nil, err
	}
	if len(column.Args) > 0 {
		return "", nil, fmt.Errorf("a criterion reads a table column, or a calculated column with no text or number in its formula, not [%s]", criteria.Column)
	}
	c := column.SQL
	operators := map[string]string{"=": "=", "<>": "<>", ">": ">", ">=": ">=", "<": "<", "<=": "<="}
	op, known := operators[criteria.Op]
	if !known {
		return "", nil, fmt.Errorf("unknown comparison %q in a criterion", criteria.Op)
	}
	blank := "(" + c + " IS NULL OR TRIM(TO_VARCHAR(" + c + ")) = '')"
	if criteria.Blank() {
		if op == "=" {
			return blank, nil, nil
		}
		return "NOT " + blank, nil, nil
	}
	if criteria.Numeric {
		number := "TRY_TO_DOUBLE(TRIM(TO_VARCHAR(" + c + ")))"
		if op == "<>" {
			return "(" + number + " IS NULL OR " + number + " <> ?)", []any{criteria.Number}, nil
		}
		return number + " " + op + " ?", []any{criteria.Number}, nil
	}
	text := "LOWER(TRIM(TO_VARCHAR(" + c + ")))"
	if op == "<>" {
		return "(" + c + " IS NULL OR " + text + " <> LOWER(?))", []any{criteria.Text}, nil
	}
	return text + " " + op + " LOWER(?)", []any{criteria.Text}, nil
}
