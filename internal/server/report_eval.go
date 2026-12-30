package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/big"
	"strconv"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// Working a report sheet out on the server (report_sheet.go), as the browser's
// formulas do: a blank cell is zero in arithmetic, text in a range is left out
// of a total, comparisons ignore case.

// reportError is a formula's error value, such as #DIV/0!.
type reportError string

// reportRestricted is a figure that would use a restricted column. It is not an
// error a formula may catch: everything worked out from it is restricted too.
type reportRestricted struct{}

const restrictedMark = "restricted"

// reportBlank is an empty cell.
type reportBlank struct{}

// reportRun works one report out. Its values are float64, string, bool,
// reportError, reportRestricted or reportBlank.
type reportRun struct {
	ctx      context.Context
	provider model.TotalsProvider
	plan     *sheetPlan
	values   map[reportPlace]any
	working  map[reportPlace]bool
	answers  map[string]model.Totals
	queryIDs []string
	// left names the restricted columns that left a figure out.
	left []string
	// failed is a warehouse problem: the run fails, and sends no figures.
	failed      error
	failedPlace reportPlace
}

// workOut works out every filled cell of the plan.
func workOut(ctx context.Context, provider model.TotalsProvider, plan *sheetPlan) (*reportRun, error) {
	run := &reportRun{ctx: ctx, provider: provider, plan: plan, values: map[reportPlace]any{}, working: map[reportPlace]bool{}, answers: map[string]model.Totals{}}
	for _, place := range plan.order {
		run.cell(place)
		if run.failed != nil {
			return run, fmt.Errorf("cell %s: %w", run.failedPlace.name(), run.failed)
		}
	}
	return run, nil
}

func (run *reportRun) cell(place reportPlace) any {
	if value, known := run.values[place]; known {
		return value
	}
	cell, filled := run.plan.cells[place]
	switch {
	case !filled:
		return reportBlank{}
	case cell.Text != nil:
		return *cell.Text
	case cell.Number != nil:
		return *cell.Number
	}
	if run.working[place] {
		return reportError("#CYCLE!")
	}
	run.working[place] = true
	value := run.eval(run.plan.formulas[place])
	if run.failed != nil && run.failedPlace == (reportPlace{}) {
		run.failedPlace = place
	}
	delete(run.working, place)
	if _, blank := value.(reportBlank); blank {
		value = ""
	}
	run.values[place] = value
	return value
}

// spoiled is the value that takes over an operation: restricted before any
// error, or nil when all are plain.
func spoiled(values ...any) any {
	var first any
	for _, value := range values {
		switch value.(type) {
		case reportRestricted:
			return value
		case reportError:
			if first == nil {
				first = value
			}
		}
	}
	return first
}

// numberOf reads a value in arithmetic.
func numberOf(value any) (float64, any) {
	switch typed := value.(type) {
	case float64:
		return typed, nil
	case bool:
		if typed {
			return 1, nil
		}
		return 0, nil
	case reportBlank:
		return 0, nil
	case string:
		if typed == "" {
			return 0, nil
		}
		if number, ok := looseNumber(typed); ok {
			return number, nil
		}
		return 0, reportError("#VALUE!")
	case reportError, reportRestricted:
		return 0, typed
	}
	return 0, reportError("#VALUE!")
}

func looseNumber(text string) (float64, bool) {
	number, err := strconv.ParseFloat(strings.TrimSpace(text), 64)
	if strings.TrimSpace(text) == "" {
		return 0, true
	}
	return number, err == nil && !math.IsNaN(number) && !math.IsInf(number, 0)
}

// textOf writes a value as a formula joins it.
func textOf(value any) string {
	switch typed := value.(type) {
	case float64:
		return strconv.FormatFloat(fifteenDigits(typed), 'f', -1, 64)
	case bool:
		if typed {
			return "true"
		}
		return "false"
	case string:
		return typed
	}
	return ""
}

func dateDay(value any) (int64, bool) {
	text, ok := value.(string)
	if !ok || len(text) < 10 || (len(text) > 10 && text[10] != 'T' && text[10] != ' ') {
		return 0, false
	}
	at, err := time.Parse("2006-01-02", text[:10])
	return at.Unix() / 86400, err == nil
}

func dateText(day int64) string { return time.Unix(day*86400, 0).UTC().Format("2006-01-02") }

func arithmetic(operator string, left, right any) any {
	if bad := spoiled(left, right); bad != nil {
		return bad
	}
	if operator == "+" || operator == "-" {
		leftDay, leftIs := dateDay(left)
		rightDay, rightIs := dateDay(right)
		if leftIs || rightIs {
			if leftIs && rightIs {
				if operator == "-" {
					return float64(leftDay - rightDay)
				}
				return reportError("#VALUE!")
			}
			if leftIs {
				number, bad := numberOf(right)
				if bad != nil {
					return bad
				}
				if operator == "-" {
					number = -number
				}
				return dateText(leftDay + int64(math.Floor(number)))
			}
			if operator == "+" {
				number, bad := numberOf(left)
				if bad != nil {
					return bad
				}
				return dateText(rightDay + int64(math.Floor(number)))
			}
		}
	}
	a, bad := numberOf(left)
	if bad != nil {
		return bad
	}
	b, bad := numberOf(right)
	if bad != nil {
		return bad
	}
	var result float64
	switch operator {
	case "+":
		result = a + b
	case "-":
		result = a - b
	case "*":
		result = a * b
	case "/":
		if b == 0 {
			return reportError("#DIV/0!")
		}
		result = a / b
	default:
		result = math.Pow(a, b)
	}
	if math.IsNaN(result) || math.IsInf(result, 0) {
		return reportError("#NUM!")
	}
	return result
}

func compareValues(operator string, left, right any) any {
	if bad := spoiled(left, right); bad != nil {
		return bad
	}
	plain := func(value any) (string, float64, bool) {
		if _, blank := value.(reportBlank); blank {
			value = ""
		}
		switch typed := value.(type) {
		case float64:
			return textOf(typed), typed, true
		case bool:
			number, _ := numberOf(typed)
			return textOf(typed), number, true
		case string:
			number, ok := looseNumber(typed)
			return typed, number, ok && typed != ""
		}
		return "", 0, false
	}
	leftText, leftNumber, leftNumeric := plain(left)
	rightText, rightNumber, rightNumeric := plain(right)
	order := strings.Compare(strings.ToLower(leftText), strings.ToLower(rightText))
	if leftNumeric && rightNumeric {
		order = 0
		if leftNumber < rightNumber {
			order = -1
		} else if leftNumber > rightNumber {
			order = 1
		}
	}
	switch operator {
	case "=":
		return order == 0
	case "<>":
		return order != 0
	case "<":
		return order < 0
	case "<=":
		return order <= 0
	case ">":
		return order > 0
	}
	return order >= 0
}

func truthy(value any) bool {
	switch typed := value.(type) {
	case bool:
		return typed
	case float64:
		return typed != 0
	case string:
		return typed != ""
	}
	return false
}

func (run *reportRun) eval(node *reportExpr) any {
	if run.failed != nil {
		return reportError("#REF!")
	}
	switch node.Kind {
	case "number":
		return node.Number
	case "text":
		return node.Text
	case "boolean":
		return node.Text == "TRUE"
	case "ref":
		ref := node.Ref
		return run.cell(reportPlace{row: ref.FromRow, column: ref.FromColumn})
	case "unary":
		value := run.eval(node.Children[0])
		number, bad := numberOf(value)
		if bad != nil {
			return bad
		}
		if node.Op == "-" {
			return -number
		}
		return number
	case "binary":
		left, right := run.eval(node.Children[0]), run.eval(node.Children[1])
		switch node.Op {
		case "&":
			if bad := spoiled(left, right); bad != nil {
				return bad
			}
			return textOf(left) + textOf(right)
		case "+", "-", "*", "/", "^":
			return arithmetic(node.Op, left, right)
		}
		return compareValues(node.Op, left, right)
	}
	switch {
	case aggregateFunctions[node.Op]:
		return run.aggregate(node)
	case conditionalReportFunctions[node.Op]:
		return run.conditional(node)
	}
	return run.scalar(node)
}

func (run *reportRun) scalar(node *reportExpr) any {
	name := node.Op
	if name == "CONCAT" {
		var out strings.Builder
		for _, child := range node.Children {
			for _, value := range run.listOf(child) {
				if bad := spoiled(value); bad != nil {
					return bad
				}
				out.WriteString(textOf(value))
			}
		}
		return out.String()
	}
	args := make([]any, len(node.Children))
	for index, child := range node.Children {
		args[index] = run.eval(child)
	}
	if name == "IFERROR" {
		if _, failed := args[0].(reportError); failed {
			return args[1]
		}
		return args[0]
	}
	if bad := spoiled(args...); bad != nil {
		return bad
	}
	switch name {
	case "IF":
		if truthy(args[0]) {
			return args[1]
		}
		if len(args) > 2 {
			return args[2]
		}
		return false
	case "AND", "OR":
		all, any := true, false
		for _, value := range args {
			all, any = all && truthy(value), any || truthy(value)
		}
		if name == "AND" {
			return all
		}
		return any
	case "NOT":
		return !truthy(args[0])
	}
	number, bad := numberOf(args[0])
	if bad != nil {
		return bad
	}
	switch name {
	case "ABS":
		return math.Abs(number)
	case "INT":
		return math.Floor(number)
	}
	digits := 0.0
	if len(args) > 1 {
		if digits, bad = numberOf(args[1]); bad != nil {
			return bad
		}
	}
	return roundReport(name, number, int(math.Max(-30, math.Min(30, math.Trunc(digits)))))
}

// roundReport rounds a number as ROUND, ROUNDUP and ROUNDDOWN do, away from
// zero, on the decimal digits it is written with.
func roundReport(name string, value float64, digits int) any {
	exact, ok := new(big.Rat).SetString(strconv.FormatFloat(value, 'g', 15, 64))
	if !ok {
		return reportError("#NUM!")
	}
	size := digits
	if size < 0 {
		size = -size
	}
	scale := new(big.Rat).SetInt(new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(size)), nil))
	if digits >= 0 {
		exact.Mul(exact, scale)
	} else {
		exact.Quo(exact, scale)
	}
	negative := exact.Sign() < 0
	exact.Abs(exact)
	whole, remainder := new(big.Int).QuoRem(exact.Num(), exact.Denom(), new(big.Int))
	if (name == "ROUNDUP" && remainder.Sign() != 0) || (name == "ROUND" && new(big.Int).Mul(remainder, big.NewInt(2)).Cmp(exact.Denom()) >= 0) {
		whole.Add(whole, big.NewInt(1))
	}
	result := new(big.Rat).SetInt(whole)
	if digits >= 0 {
		result.Quo(result, scale)
	} else {
		result.Mul(result, scale)
	}
	if negative {
		result.Neg(result)
	}
	rounded, _ := result.Float64()
	return rounded
}

// listOf is the values of a node that may be a range of the sheet's own cells.
func (run *reportRun) listOf(node *reportExpr) []any {
	if node.Kind != "ref" || !node.Ref.isRange {
		return []any{run.eval(node)}
	}
	ref := node.Ref
	from, to := ref.FromRow, ref.ToRow
	if ref.Whole {
		from, to = 1, run.plan.rows
	}
	var out []any
	for row := from; row <= to; row++ {
		for column := ref.FromColumn; column <= ref.ToColumn; column++ {
			value := run.cell(reportPlace{row: row, column: column})
			if _, blank := value.(reportBlank); blank {
				value = ""
			}
			out = append(out, value)
		}
	}
	return out
}

// totals asks Snowflake for one set of totals of a table, once however many
// cells ask it. A restriction answers before any question is asked.
func (run *reportRun) totals(table reportTable, request model.TotalsRequest, columns ...string) (model.Totals, any) {
	restrictions := table.restrictions()
	for _, key := range columns {
		if reached := restrictions.reached(key); len(reached) > 0 {
			run.left = appendNew(run.left, reached)
			return model.Totals{}, reportRestricted{}
		}
	}
	asked, err := json.Marshal([]any{strings.ToLower(table.Sheet), request})
	if err != nil {
		run.failed = err
		return model.Totals{}, reportError("#REF!")
	}
	if answer, known := run.answers[string(asked)]; known {
		return answer, nil
	}
	spec := table.spec()
	if err := model.ValidateQuerySpec(&spec); err != nil {
		run.failed = err
		return model.Totals{}, reportError("#REF!")
	}
	if err := request.Validate(); err != nil {
		// A criterion the warehouse would not take, as the browser shows it.
		return model.Totals{}, reportError("#VALUE!")
	}
	totalled, request := request.Product(spec)
	answer, err := run.provider.Totals(run.ctx, totalled, request)
	if err == nil && answer.Unavailable {
		err = errors.New("these rows cannot be totalled on the server")
	}
	if err != nil {
		run.failed = err
		return model.Totals{}, reportError("#REF!")
	}
	if answer.QueryID != "" {
		run.queryIDs = appendNew(run.queryIDs, []string{answer.QueryID})
	}
	run.answers[string(asked)] = answer
	return answer, nil
}

func (run *reportRun) columnOf(ref *reportRef) (reportTable, string) {
	table := run.plan.tables[strings.ToLower(ref.Sheet)]
	return table, table.Columns[ref.FromColumn]
}

func (run *reportRun) aggregate(node *reportExpr) any {
	name := node.Op
	var numbers []float64
	var filled, counted int64
	var sum float64
	var low, high *float64
	note := func(value float64) {
		if low == nil || value < *low {
			low = &value
		}
		if high == nil || value > *high {
			high = &value
		}
	}
	for _, child := range node.Children {
		if child.Kind == "ref" && child.Ref.hasSheet {
			table, key := run.columnOf(child.Ref)
			totals, bad := run.totals(table, model.TotalsRequest{Columns: []string{key}}, key)
			if bad != nil {
				return bad
			}
			filled += totals.Count
			counted += totals.Numbers
			if totals.Sum != nil {
				sum += *totals.Sum
			}
			if totals.Numbers > 0 && totals.Minimum != nil && totals.Maximum != nil {
				note(*totals.Minimum)
				note(*totals.Maximum)
			}
			continue
		}
		inRange := child.Kind == "ref" && child.Ref.isRange
		for _, value := range run.listOf(child) {
			switch typed := value.(type) {
			case reportRestricted:
				return typed
			case reportError:
				// A range leaves an error out; a value given outright keeps it.
				if !inRange {
					return typed
				}
			}
			if value != "" {
				filled++
			}
			var number float64
			ok := false
			switch typed := value.(type) {
			case float64:
				number, ok = typed, true
			case bool:
				number, _ = numberOf(typed)
				ok = true
			case string:
				if typed != "" {
					number, ok = looseNumber(typed)
				}
			}
			if ok {
				numbers = append(numbers, number)
			}
		}
	}
	for _, number := range numbers {
		sum += number
		note(number)
	}
	counted += int64(len(numbers))
	switch name {
	case "COUNTA":
		return float64(filled)
	case "COUNT":
		return float64(counted)
	case "SUM":
		return sum
	}
	if counted == 0 {
		if name == "AVERAGE" {
			return reportError("#DIV/0!")
		}
		return reportError("#VALUE!")
	}
	switch name {
	case "AVERAGE":
		return sum / float64(counted)
	case "MIN":
		return *low
	}
	return *high
}

func (run *reportRun) conditional(node *reportExpr) any {
	parts, err := conditionalPartsOf(node)
	if err != nil {
		return reportError("#VALUE!")
	}
	table, sumKey := run.columnOf(parts.conditions[0][0].Ref)
	if parts.values != nil {
		table, sumKey = run.columnOf(parts.values.Ref)
	}
	request := model.TotalsRequest{Columns: []string{sumKey}}
	columns := []string{sumKey}
	for _, condition := range parts.conditions {
		_, key := run.columnOf(condition[0].Ref)
		columns = append(columns, key)
		criterion := run.eval(condition[1])
		if bad := spoiled(criterion); bad != nil {
			return bad
		}
		request.When = append(request.When, model.TotalsCondition{Column: key, Criterion: textOf(criterion)})
	}
	totals, bad := run.totals(table, request, columns...)
	if bad != nil {
		return bad
	}
	switch parts.measure {
	case "count":
		return float64(totals.Rows)
	case "sum":
		if totals.Sum == nil {
			return 0.0
		}
		return *totals.Sum
	case "max":
		if totals.Numbers == 0 || totals.Maximum == nil {
			return 0.0
		}
		return *totals.Maximum
	case "min":
		if totals.Numbers == 0 || totals.Minimum == nil {
			return 0.0
		}
		return *totals.Minimum
	}
	if totals.Numbers == 0 || totals.Sum == nil {
		return reportError("#DIV/0!")
	}
	return *totals.Sum / float64(totals.Numbers)
}
