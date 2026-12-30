package server

import (
	"context"
	"fmt"
	"math"
	"slices"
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

// reportRestricted is a figure that may not be sent: one that would use a
// restricted column, or (hidden) a condition on a table whose small groups are
// hidden. It is not an error a formula may catch: everything worked out from it
// is withheld too.
type reportRestricted struct{ hidden bool }

const restrictedMark, hiddenMark = "restricted", "hidden"

func (withheld reportRestricted) mark() string {
	if withheld.hidden {
		return hiddenMark
	}
	return restrictedMark
}

// The most one run does: the text one value holds (a spreadsheet cell's), the
// cells its formulas visit, and the text they join.
const (
	maximumReportValue  = 32767
	maximumReportVisits = 2_000_000
	maximumReportJoined = 4 << 20
)

// reportLimit is a sheet too large to work out; its words are the run's.
type reportLimit string

func (limit reportLimit) Error() string { return string(limit) }

// reportBlank is an empty cell.
type reportBlank struct{}

// reportRun works one report out. Its values are float64, string, bool,
// reportError, reportRestricted or reportBlank.
type reportRun struct {
	ctx      context.Context
	provider model.TotalsProvider
	// pages reads list formulas' rows, and readPivot the pivots.
	pages     model.TableProvider
	readPivot pivotReader
	// readFigure reads a figure out of a pivot that hides small groups
	// (shown_figures.go), and found holds what lookups answered.
	readFigure figureReader
	found      map[string]model.LookupResult
	// why is why the cell being worked out is hidden, and whys that of each.
	why     string
	whys    map[reportPlace]string
	plan    *sheetPlan
	values  map[reportPlace]any
	working map[reportPlace]bool
	answers map[string]model.Totals
	lists   map[string]listRead
	types   map[string]map[string]string
	pivots  map[string]*reportPivotRun
	// placed are the lists spilled, spills the cells they fill, and cuts those
	// of lists cut to their first rows, named in cutLists.
	placed      map[reportPlace]*placedList
	spills      map[reportPlace]spilled
	cuts        []reportExtent
	cutLists    []string
	approximate bool
	queryIDs    []string
	// left names the restricted columns that left a figure out.
	left []string
	// hidden are the worksheets whose small groups left a figure out.
	hidden []string
	// visits and joined count what the formulas have read and written.
	visits, joined int
	// failed is a warehouse problem: the run fails, and sends no figures.
	failed      error
	failedPlace reportPlace
}

// spilled is a cell a list fills: its value and number format.
type spilled struct {
	value any
	code  string
}

// workOut works out every filled cell of the plan.
func workOut(ctx context.Context, provider model.TotalsProvider, plan *sheetPlan) (*reportRun, error) {
	return workOutWith(ctx, provider, plan, nil, nil)
}

func workOutWith(ctx context.Context, provider model.TotalsProvider, plan *sheetPlan, readPivot pivotReader, readFigure figureReader) (*reportRun, error) {
	run := &reportRun{ctx: protectingOnce(ctx), readFigure: readFigure, found: map[string]model.LookupResult{}, whys: map[reportPlace]string{}, provider: provider, readPivot: readPivot, plan: plan, values: map[reportPlace]any{}, working: map[reportPlace]bool{}, answers: map[string]model.Totals{},
		lists: map[string]listRead{}, types: map[string]map[string]string{}, pivots: map[string]*reportPivotRun{}, placed: map[reportPlace]*placedList{}, spills: map[reportPlace]spilled{}}
	run.pages, _ = provider.(model.TableProvider)
	for _, place := range plan.lists {
		run.placeList(place)
		if run.failed != nil {
			return run, fmt.Errorf("cell %s: %w", run.failedPlace.name(), run.failed)
		}
	}
	// A formula worked out on the way may have read cells before a list filled them.
	for place := range run.values {
		if _, list := run.placed[place]; !list {
			delete(run.values, place)
		}
	}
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
		if spill, known := run.spills[place]; known {
			return spill.value
		}
		return reportBlank{}
	case cell.Text != nil:
		// The sheet reads text beginning # as an error, as it does its own.
		if strings.HasPrefix(*cell.Text, "#") {
			return reportError(*cell.Text)
		}
		return *cell.Text
	case cell.Number != nil:
		return *cell.Number
	}
	if slices.Contains(run.plan.lists, place) {
		return run.placeList(place).value
	}
	if run.working[place] {
		return reportError("#CYCLE!")
	}
	run.working[place] = true
	outer := run.why
	run.why = ""
	value := run.eval(run.plan.formulas[place])
	if withheld, ok := value.(reportRestricted); ok && withheld.hidden {
		run.whys[place] = firstNonEmpty(run.why, "it is worked out from a hidden figure")
	}
	run.why = outer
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

// visit counts cells read, and stops a run that was cancelled or reads too much.
func (run *reportRun) visit(cells int) bool {
	before := run.visits
	run.visits += cells
	if run.failed == nil && run.visits > maximumReportVisits {
		run.failed = reportLimit("the formulas read more cells than a scheduled sheet may")
	}
	if run.failed == nil && before/1024 != run.visits/1024 {
		run.failed = run.ctx.Err()
	}
	return run.failed == nil
}

// join appends one value's text to another, within the bounds of a run.
func (run *reportRun) join(out *strings.Builder, text string) bool {
	run.joined += len(text)
	switch {
	case run.failed != nil:
	case out.Len()+len(text) > maximumReportValue:
		run.failed = reportLimit(fmt.Sprintf("a formula joins more than %d characters of text", maximumReportValue))
	case run.joined > maximumReportJoined:
		run.failed = reportLimit("the formulas join more text than a scheduled sheet may")
	default:
		run.failed = run.ctx.Err()
	}
	if run.failed != nil {
		return false
	}
	out.WriteString(text)
	return true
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
	if !run.visit(1) {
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
		if pivot := run.plan.pivotOf(ref); pivot != nil {
			cell := pivot.Cells[reportPlace{ref.FromRow, ref.FromColumn}.name()]
			var asked []string
			wanted := map[string]any{}
			for _, key := range cell.Path {
				asked = append(asked, key.Dimension)
				wanted[key.Dimension] = key.Value
			}
			return run.pivotData(pivot, cell.Value, asked, func(dimension string, label any) bool { return labelMatches(label, wanted[dimension]) })
		}
		return run.cell(reportPlace{row: ref.FromRow, column: ref.FromColumn})
	case "spill":
		return reportError("#VALUE!")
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
			var out strings.Builder
			if !run.join(&out, textOf(left)) || !run.join(&out, textOf(right)) {
				return reportError("#VALUE!")
			}
			return out.String()
		case "+", "-", "*", "/", "^":
			return arithmetic(node.Op, left, right)
		}
		return compareValues(node.Op, left, right)
	}
	if child := distinctArgument(node); child != nil {
		return run.distinct(child)
	}
	switch {
	case node.Op == "GETPIVOTDATA":
		return run.getPivotData(node)
	case aggregateFunctions[node.Op]:
		return run.aggregate(node)
	case placeFunctions[node.Op]:
		return run.place(node)
	case lookupReportFunctions[node.Op]:
		return run.lookup(node)
	case conditionalReportFunctions[node.Op]:
		return run.conditional(node)
	}
	return run.scalar(node)
}

func (run *reportRun) getPivotData(node *reportExpr) any {
	pivot := run.plan.pivotOf(node.Children[1].Ref)
	var written []any
	for index, child := range node.Children {
		if index != 1 {
			written = append(written, run.eval(child))
		}
	}
	if bad := spoiled(written...); bad != nil {
		return bad
	}
	at := pivot.valueNamed(textOf(written[0]))
	if at < 0 {
		return reportError("#REF!")
	}
	var asked []string
	items := map[string]string{}
	for index := 1; index+1 < len(written); index += 2 {
		dimension := pivot.dimensionNamed(textOf(written[index]))
		if _, twice := items[dimension]; twice || dimension == "" {
			return reportError("#REF!")
		}
		asked = append(asked, dimension)
		items[dimension] = textOf(written[index+1])
	}
	return run.pivotData(pivot, at, asked, func(dimension string, label any) bool { return itemMatches(label, dimension, items[dimension]) })
}

func (run *reportRun) scalar(node *reportExpr) any {
	name := node.Op
	if name == "CONCAT" {
		var out strings.Builder
		var bad any
		for _, child := range node.Children {
			for _, value := range run.listOf(child) {
				// Every value is read, so that a withheld one is never passed over.
				bad = spoiled(bad, value)
				if bad == nil && !run.join(&out, textOf(value)) {
					return reportError("#VALUE!")
				}
			}
		}
		if bad != nil {
			return bad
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

// roundReport rounds a number as the sheet's ROUND, ROUNDUP and ROUNDDOWN do
// (web/formula-engine.js), in the same binary arithmetic, so that a figure sent
// is the figure shown: ROUND(8.575,2) is 8.57 in both.
func roundReport(name string, number float64, digits int) any {
	power := func(exponent int) float64 {
		value, _ := strconv.ParseFloat("1e"+strconv.Itoa(exponent), 64)
		return value
	}
	sign := 1.0
	if number < 0 {
		sign = -1
	}
	magnitude := math.Abs(number)
	var result float64
	if name == "ROUND" {
		factor := power(digits)
		result = sign * math.Round(float64(magnitude+0x1p-52)*factor) / factor
	} else {
		scaled := magnitude * power(digits)
		if digits < 0 {
			scaled = magnitude / power(-digits)
		}
		// Past 2^53 a double holds no digits at that place.
		if scaled >= 1<<53-1 {
			return number
		}
		if nearest := math.Round(scaled); nearest != 0 && math.Abs(scaled-nearest) <= 4*0x1p-52*scaled {
			scaled = nearest
		}
		whole := math.Floor(scaled)
		if name == "ROUNDUP" {
			whole = math.Ceil(scaled)
		}
		if digits >= 0 {
			result = sign * (whole / power(digits))
		} else {
			result = sign * (whole * power(-digits))
		}
		if number == 0 {
			result = 0
		}
	}
	if math.IsNaN(result) || math.IsInf(result, 0) {
		return reportError("#NUM!")
	}
	return result
}

// listOf is the values of a node that may be a range of the sheet's own cells.
func (run *reportRun) listOf(node *reportExpr) []any {
	if node.Kind != "ref" || !node.Ref.isRange || run.plan.pivotOf(node.Ref) != nil {
		return []any{run.eval(node)}
	}
	ref := node.Ref
	from, to := ref.FromRow, ref.ToRow
	if ref.Whole {
		from, to = 1, run.lastRow()
	}
	bottom := to
	if ref.Whole {
		bottom = math.MaxInt32
	}
	// A figure from a cut list read to its foot would pass for the whole.
	if run.cutRead(from, bottom, ref.FromColumn, ref.ToColumn) {
		return []any{reportError("#CALC!")}
	}
	var out []any
	if !run.visit(max(0, to-from+1) * max(0, ref.ToColumn-ref.FromColumn+1)) {
		return []any{reportError("#REF!")}
	}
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

// totals asks Snowflake for one set of totals of a table. A restriction
// answers before any question is asked.
func (run *reportRun) totals(table reportTable, request model.TotalsRequest, columns ...string) (model.Totals, any) {
	if bad := run.reached(table, columns); bad != nil {
		return model.Totals{}, bad
	}
	return run.ask(table.spec(), request)
}

func (run *reportRun) columnOf(ref *reportRef) (reportTable, string) {
	table := run.plan.tables[strings.ToLower(ref.Sheet)]
	return table, table.Columns[ref.FromColumn]
}

func (run *reportRun) aggregate(node *reportExpr) any {
	name := node.Op
	var numbers []float64
	var filled, counted, rows int64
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
	// The first error, or a withheld value, is the answer, once all are read.
	var spoil any
	take := func(totals model.Totals) {
		filled += totals.Count
		counted += totals.Numbers
		rows += totals.Rows
		if totals.Sum != nil {
			sum += *totals.Sum
		}
		if totals.Numbers > 0 && totals.Minimum != nil && totals.Maximum != nil {
			note(*totals.Minimum)
			note(*totals.Maximum)
		}
	}
	for _, child := range node.Children {
		var values []any
		switch {
		case child.Kind == "spill" || isListCall(child):
			totals, listed, height, bad := run.listFigure(child)
			if bad != nil {
				spoil = spoiled(spoil, bad)
				continue
			}
			if totals != nil {
				take(*totals)
				continue
			}
			values = listed
			rows += int64(height)
		case child.Kind == "ref" && child.Ref.hasSheet && run.plan.pivotOf(child.Ref) == nil:
			table, key := run.columnOf(child.Ref)
			totals, bad := run.totals(table, model.TotalsRequest{Columns: []string{key}}, key)
			if bad == nil && tooSmall(table, totals) {
				bad = run.hide(table)
			}
			if bad != nil {
				spoil = spoiled(spoil, bad)
				continue
			}
			take(totals)
			continue
		default:
			values = run.listOf(child)
			if child.Kind == "ref" {
				from, to := child.Ref.FromRow, child.Ref.ToRow
				if child.Ref.Whole {
					from, to = 1, run.lastRow()
				}
				rows += int64(to - from + 1)
			} else {
				rows++
			}
		}
		for _, value := range values {
			// An error in a range is the answer, COUNT's and COUNTA's too, as on screen.
			if bad := spoiled(value); bad != nil {
				spoil = spoiled(spoil, bad)
				continue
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
	if spoil != nil {
		return spoil
	}
	for _, number := range numbers {
		sum += number
		note(number)
	}
	counted += int64(len(numbers))
	switch name {
	case "ROWS":
		return float64(rows)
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
	}
	// What may not be read answers before any criterion is worked out, so an
	// error in one cannot stand in its place.
	restrictions := table.restrictions()
	for _, key := range columns {
		if reached := restrictions.reached(key); len(reached) > 0 {
			run.left = appendNew(run.left, reached)
			return reportRestricted{}
		}
	}
	var bad any
	for at, condition := range parts.conditions {
		criterion := run.eval(condition[1])
		bad = spoiled(bad, criterion)
		request.When = append(request.When, model.TotalsCondition{Column: columns[at+1], Criterion: textOf(criterion)})
	}
	if table.hideLimit() > 0 {
		// Only what the pivot itself shows. A criterion that is an error or
		// withheld still leaves the figure hidden rather than say which.
		if bad != nil {
			return run.hide(table)
		}
		ask := figureAsk{Measure: parts.measure}
		if parts.measure != "count" {
			ask.Column = sumKey
		}
		for _, condition := range request.When {
			ask.Where = append(ask.Where, figureWhere{condition.Column, condition.Criterion})
		}
		return run.figure(table, ask)
	}
	if bad != nil {
		return bad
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
