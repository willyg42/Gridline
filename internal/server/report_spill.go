package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// Running the list formulas of a report sheet (report_lists.go): where their
// rows go, and the figures of a list named in an aggregate. Also the figures
// that pick a value by its place (MEDIAN, PERCENTILE, LARGE), and hiding of a
// small group's figures.

// placedList is a list as spilled: its value in the formula's own cell, and
// how far its rows reach.
type placedList struct {
	value         any
	rows, columns int
	cut           bool
}

// reportExtent is a block of cells a cut list fills.
type reportExtent struct{ top, bottom, left, right int }

// hideLimit is the fewest rows a figure of this table may be of when a pivot
// of it hides small groups, or 0.
func (table reportTable) hideLimit() int64 {
	if !table.HidesSmallGroups && table.HideBelow == 0 {
		return 0
	}
	return int64(max(table.HideBelow, model.SmallGroupRows))
}

func (run *reportRun) hide(table reportTable) any {
	run.why = firstNonEmpty(run.why, "it is of some of the table's rows, which the pivot does not show")
	run.hidden = appendNew(run.hidden, []string{table.Sheet})
	return reportRestricted{hidden: true}
}

// tooSmall says whether a figure of all of a table's rows is of too few to
// show where its small groups are hidden.
func tooSmall(table reportTable, totals model.Totals) bool {
	limit := table.hideLimit()
	return limit > 0 && totals.Rows < limit
}

// figureReader reads a figure out of the pivot that hides small groups, or
// says why it is not one the pivot shows.
type figureReader func(context.Context, []hidingPivot, model.QuerySpec, int, figureAsk) (float64, string, error)

// figure is a figure of a table that hides small groups: what its pivot shows,
// or hidden.
func (run *reportRun) figure(table reportTable, ask figureAsk) any {
	if run.readFigure == nil {
		return run.hide(table)
	}
	value, reason, err := run.readFigure(run.ctx, table.HidingPivots, table.spec(), int(table.hideLimit()), ask)
	if err != nil {
		run.failed = err
		return reportError("#REF!")
	}
	if reason != "" {
		run.why = reason
		return run.hide(table)
	}
	return value
}

// shownPlaces are the places (shares of the way up a column) a pivot can show.
var shownPlaces = map[float64]string{0.25: "p25", 0.5: "median", 0.75: "p75", 0.9: "p90"}

// reached answers restricted when a column of the table may not be read.
func (run *reportRun) reached(table reportTable, columns []string) any {
	restrictions := table.restrictions()
	for _, key := range columns {
		if reached := restrictions.reached(key); len(reached) > 0 {
			run.left = appendNew(run.left, reached)
			return reportRestricted{}
		}
	}
	return nil
}

// ask is one set of totals of a spec, asked once however many cells ask it.
func (run *reportRun) ask(spec model.QuerySpec, request model.TotalsRequest) (model.Totals, any) {
	asked, err := json.Marshal([]any{spec, request})
	if err != nil {
		run.failed = err
		return model.Totals{}, reportError("#REF!")
	}
	if answer, known := run.answers[string(asked)]; known {
		return answer, nil
	}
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
	run.noteQuery(answer.QueryID)
	if answer.PercentilesApproximate {
		run.approximate = true
	}
	run.answers[string(asked)] = answer
	return answer, nil
}

func (run *reportRun) noteQuery(id string) {
	if id != "" {
		run.queryIDs = appendNew(run.queryIDs, []string{id})
	}
}

// columnTypes are the types of a table's columns, from one small read of it.
func (run *reportRun) columnTypes(table reportTable) (map[string]string, error) {
	name := strings.ToLower(table.Sheet)
	if types, known := run.types[name]; known {
		return types, nil
	}
	if run.pages == nil {
		return nil, errNoTable
	}
	spec := table.spec()
	spec.Limit = 25
	if err := model.ValidateQuerySpec(&spec); err != nil {
		return nil, err
	}
	page, err := run.pages.Query(run.ctx, spec)
	if err != nil {
		// A warehouse problem fails the run rather than guess a column's kind.
		run.failed = err
		return nil, err
	}
	run.noteQuery(page.QueryID)
	types := map[string]string{}
	for _, column := range append(slices.Clone(page.AvailableColumns), page.Columns...) {
		types[column.Key] = column.Type
	}
	for _, column := range table.CalculatedColumns {
		types[column.Key] = firstNonEmpty(types[column.Key], column.Type)
	}
	run.types[name] = types
	return types, nil
}

func (run *reportRun) listReader(span []string) *listReader {
	return &listReader{plan: run.plan, span: span, value: run.eval, types: run.columnTypes}
}

// listOfFormula reads a list formula's tree. A value the formula writes that
// is withheld or an error takes its place.
func (run *reportRun) listOfFormula(node *reportExpr, span []string) (*listSpec, any) {
	spec, err := run.listReader(span).build(node)
	if err == nil {
		if bad := run.reached(spec.table, spec.read()); bad != nil {
			return nil, bad
		}
		return spec, nil
	}
	var withheld listWithheld
	var failed listFailed
	switch {
	case errors.As(err, &withheld):
		return nil, withheld.reportRestricted
	case errors.As(err, &failed):
		return nil, reportError(failed)
	case errors.Is(err, errNoTable):
		run.failed = err
		return nil, reportError("#REF!")
	}
	if run.failed == nil && run.ctx.Err() != nil {
		run.failed = run.ctx.Err()
	}
	return nil, reportError("#VALUE!")
}

// readList reads a list's rows, as many as it shows on screen at most.
func (run *reportRun) readList(spec *listSpec) (listRead, any) {
	query, err := spec.query()
	if err != nil {
		return listRead{}, reportError("#VALUE!")
	}
	rows := maximumListRows
	if spec.take > 0 {
		rows = min(spec.take, rows)
	}
	asked, err := json.Marshal([]any{query, rows})
	if err != nil {
		run.failed = err
		return listRead{}, reportError("#REF!")
	}
	if read, known := run.lists[string(asked)]; known {
		return read, nil
	}
	if run.pages == nil {
		run.failed = errNoTable
		return listRead{}, reportError("#REF!")
	}
	var read listRead
	var page model.QueryPage
	var all []map[string]any
	for count := 0; count < maximumListReads; count++ {
		if page, err = run.pages.Query(run.ctx, query); err != nil {
			run.failed = err
			return listRead{}, reportError("#REF!")
		}
		run.noteQuery(page.QueryID)
		all = append(all, page.Rows...)
		if len(all) >= rows || page.NextCursor == "" {
			break
		}
		query.Cursor = page.NextCursor
	}
	shown := map[string]model.Column{}
	for _, column := range page.Columns {
		shown[column.Key] = column
	}
	for _, key := range spec.columns {
		column := shown[key]
		column.Key = key
		read.columns = append(read.columns, column)
	}
	read.more = (spec.take == 0 || spec.take > maximumListRows) && (len(all) > rows || page.NextCursor != "")
	read.short = len(all) < rows && page.NextCursor != ""
	for _, row := range all[:min(rows, len(all))] {
		values := make([]any, len(spec.columns))
		for index, column := range read.columns {
			values[index] = pageValue(row[column.Key], column.Type)
		}
		if !run.visit(len(values)) {
			return listRead{}, reportError("#REF!")
		}
		read.rows = append(read.rows, values)
	}
	run.lists[string(asked)] = read
	return read, nil
}

// hiddenList says whether a list of a table that hides small groups may not be
// shown: all but the headings a pivot would have.
func (run *reportRun) hiddenList(spec *listSpec) any {
	if spec.table.hideLimit() == 0 {
		return nil
	}
	types, err := run.columnTypes(spec.table)
	if err != nil {
		run.failed = err
		return reportError("#REF!")
	}
	if !spec.labelsOnly(types) {
		return run.hide(spec.table)
	}
	return nil
}

func emptyList(spec *listSpec) any {
	if spec.hasIfEmpty {
		return spec.ifEmpty
	}
	return reportError("#CALC!")
}

// placeList spills the list formula at a place, once.
func (run *reportRun) placeList(place reportPlace) *placedList {
	if placed, known := run.placed[place]; known {
		return placed
	}
	if run.working[place] {
		return &placedList{value: reportError("#CYCLE!")}
	}
	run.working[place] = true
	defer delete(run.working, place)
	placed := &placedList{}
	finish := func(value any) *placedList {
		placed.value = value
		run.placed[place] = placed
		run.values[place] = value
		if run.failed != nil && run.failedPlace == (reportPlace{}) {
			run.failedPlace = place
		}
		return placed
	}
	cell := run.plan.cells[place]
	spec, bad := run.listOfFormula(run.plan.formulas[place], cell.Span)
	if bad != nil {
		return finish(bad)
	}
	if bad := run.hiddenList(spec); bad != nil {
		return finish(bad)
	}
	read, bad := run.readList(spec)
	if bad != nil {
		return finish(bad)
	}
	if len(read.rows) == 0 {
		return finish(emptyList(spec))
	}
	width, height := len(spec.columns), len(read.rows)
	if place.column+width > maximumSpillColumns || place.row+height-1 > maximumSpillRows {
		return finish(reportError("#SPILL!"))
	}
	for row := range height {
		for column := range width {
			at := reportPlace{place.row + row, place.column + column}
			if at == place {
				continue
			}
			if _, typed := run.plan.cells[at]; typed {
				return finish(reportError("#SPILL!"))
			}
			if _, taken := run.spills[at]; taken {
				return finish(reportError("#SPILL!"))
			}
		}
	}
	for row := range height {
		for column := range width {
			at := reportPlace{place.row + row, place.column + column}
			code := ""
			if column < len(cell.SpillCodes) {
				code = cell.SpillCodes[column]
			}
			if code == "" {
				code = typeCode(read.columns[column].Type)
			}
			run.spills[at] = spilled{value: read.rows[row][column], code: code}
		}
	}
	placed.rows, placed.columns, placed.cut = height, width, read.more
	if read.more {
		run.cuts = append(run.cuts, reportExtent{place.row, place.row + height - 1, place.column, place.column + width - 1})
		run.cutLists = append(run.cutLists, place.name())
	}
	return finish(run.spills[place].value)
}

// typeCode is how a spilled column shows its numbers without a format of its own.
func typeCode(columnType string) string {
	switch columnType {
	case "currency":
		return `"$"#,##0.00`
	case "percent":
		return "0.0%"
	}
	return ""
}

// listFigure is what an aggregate has of a list standing as its argument, for
// every row it lists: totals Snowflake works out, or the list's own values and
// how many rows they are.
func (run *reportRun) listFigure(node *reportExpr) (totals *model.Totals, values []any, height int, bad any) {
	var span []string
	if node.Kind == "spill" {
		place := reportPlace{node.Ref.FromRow, node.Ref.FromColumn}
		cell := run.plan.cells[place]
		node, span = run.plan.formulas[place], cell.Span
		if node == nil {
			return nil, nil, 0, reportError("#REF!")
		}
	}
	spec, bad := run.listOfFormula(node, span)
	if bad != nil {
		return nil, nil, 0, bad
	}
	empty := func() (*model.Totals, []any, int, any) {
		value := emptyList(spec)
		if failed, ok := value.(reportError); ok {
			return nil, nil, 0, failed
		}
		return nil, []any{value}, 1, nil
	}
	if !spec.unique && (spec.take == 0 || spec.take > maximumListRows && (len(spec.sorts) > 0 || len(spec.groups) > 0)) {
		if (len(spec.groups) > 0 || spec.take > 0) && spec.table.hideLimit() > 0 {
			return nil, nil, 0, run.hide(spec.table)
		}
		unordered := *spec
		if spec.take == 0 {
			unordered.sorts, unordered.table.Sort = nil, ""
		}
		query, err := unordered.query()
		if err != nil {
			return nil, nil, 0, reportError("#VALUE!")
		}
		query.Unique = false
		request := model.TotalsRequest{Columns: spec.columns}
		if spec.take > 0 {
			request.Rows = &model.RowRange{From: 1, To: int64(spec.take)}
		}
		answer, bad := run.ask(query, request)
		if bad != nil {
			return nil, nil, 0, bad
		}
		if tooSmall(spec.table, answer) {
			return nil, nil, 0, run.hide(spec.table)
		}
		if answer.Rows == 0 {
			return empty()
		}
		return &answer, nil, int(min(answer.Rows, math.MaxInt32)), nil
	}
	if bad := run.hiddenList(spec); bad != nil {
		return nil, nil, 0, bad
	}
	read, bad := run.readList(spec)
	if bad != nil {
		return nil, nil, 0, bad
	}
	if read.more || read.short {
		return nil, nil, 0, reportError("#CALC!")
	}
	if len(read.rows) == 0 {
		return empty()
	}
	for _, row := range read.rows {
		values = append(values, row...)
	}
	return nil, values, len(read.rows), nil
}

// cutRead says whether a block of cells takes in a cut list down to the last
// row it shows, so that a figure of it would pass for one of the whole list.
func (run *reportRun) cutRead(top, bottom, left, right int) bool {
	for _, cut := range run.cuts {
		if left <= cut.right && right >= cut.left && top <= cut.bottom && bottom >= cut.bottom {
			return true
		}
	}
	return false
}

// lastRow is the last row of the sheet with a cell typed or spilled.
func (run *reportRun) lastRow() int {
	rows := run.plan.rows
	for place := range run.spills {
		rows = max(rows, place.row)
	}
	return rows
}

// numbersAmong are the numbers in values, as the functions that pick one by
// its place read them: blanks, text and TRUE are left out.
func numbersAmong(values []any) []float64 {
	var numbers []float64
	for _, value := range values {
		switch typed := value.(type) {
		case float64:
			numbers = append(numbers, typed)
		case string:
			if number, ok := looseNumber(typed); ok && strings.TrimSpace(typed) != "" {
				numbers = append(numbers, number)
			}
		}
	}
	slices.Sort(numbers)
	return numbers
}

func percentileOf(numbers []float64, share float64) float64 {
	at := float64(len(numbers)-1) * share
	below := int(math.Floor(at))
	if below+1 < len(numbers) {
		return numbers[below] + (at-float64(below))*(numbers[below+1]-numbers[below])
	}
	return numbers[below]
}

var placeFunctions = map[string]bool{"MEDIAN": true, "PERCENTILE": true, "QUARTILE": true, "LARGE": true, "SMALL": true}

var functionAliases = map[string]string{"PERCENTILE.INC": "PERCENTILE", "QUARTILE.INC": "QUARTILE"}

// place works out MEDIAN, PERCENTILE, QUARTILE, LARGE and SMALL: of a table's
// whole column in Snowflake, of the sheet's own cells here.
func (run *reportRun) place(node *reportExpr) any {
	name, args := node.Op, node.Children
	// The place wanted: a share of the way up, or a count from an end.
	var share float64
	var nth *model.NthNumber
	if name != "MEDIAN" {
		value := run.eval(args[1])
		if bad := spoiled(value); bad != nil {
			return bad
		}
		number, bad := numberOf(value)
		if bad != nil {
			return bad
		}
		switch name {
		case "PERCENTILE":
			share = number
		case "QUARTILE":
			share = math.Trunc(number) / 4
		default:
			count := math.Ceil(number)
			if !(count >= 1 && count <= model.MaximumNth) {
				return reportError("#NUM!")
			}
			nth = &model.NthNumber{Count: int64(count), Largest: name == "LARGE"}
		}
	} else {
		share = 0.5
	}
	if nth == nil && !(share >= 0 && share <= 1) {
		return reportError("#NUM!")
	}
	if first := args[0]; first.Kind == "ref" && first.Ref.hasSheet {
		table, key := run.columnOf(first.Ref)
		if bad := run.reached(table, []string{key}); bad != nil {
			return bad
		}
		// Where small groups are hidden, a quartile of all the rows is given as
		// a total is, and another place only where the pivot shows it.
		if table.hideLimit() > 0 {
			if nth != nil || shownPlaces[share] == "" {
				return run.hide(table)
			}
			if share == 0.9 {
				return run.figure(table, figureAsk{Measure: shownPlaces[share], Column: key})
			}
		}
		request := model.TotalsRequest{Columns: []string{key}}
		if nth != nil {
			request.Nth = nth
		} else {
			request.Percentiles = []float64{share}
		}
		totals, bad := run.ask(table.spec(), request)
		if bad != nil {
			return bad
		}
		if nth == nil && tooSmall(table, totals) {
			return run.hide(table)
		}
		value := totals.NthNumber
		if nth == nil && len(totals.Percentiles) > 0 {
			value = totals.Percentiles[0]
		}
		if value == nil {
			return reportError("#NUM!")
		}
		return *value
	}
	if isListCall(args[0]) {
		return run.placeOfList(args[0], share, nth)
	}
	var values []any
	over := args[:1]
	if name == "MEDIAN" {
		over = args
	}
	var spoil any
	for _, child := range over {
		for _, value := range run.listOf(child) {
			spoil = spoiled(spoil, value)
			values = append(values, value)
		}
	}
	if spoil != nil {
		return spoil
	}
	return placeAmong(numbersAmong(values), share, nth)
}

// placeAmong is the number at a place among numbers, sorted.
func placeAmong(numbers []float64, share float64, nth *model.NthNumber) any {
	switch {
	case len(numbers) == 0:
		return reportError("#NUM!")
	case nth == nil:
		return percentileOf(numbers, share)
	case int(nth.Count) > len(numbers):
		return reportError("#NUM!")
	case nth.Largest:
		return numbers[len(numbers)-int(nth.Count)]
	}
	return numbers[nth.Count-1]
}

// placeOfList is the median, a percentile or the Nth number of one column of a
// list, such as MEDIAN(FILTER(...)): of every row it lists.
func (run *reportRun) placeOfList(node *reportExpr, share float64, nth *model.NthNumber) any {
	spec, bad := run.listOfFormula(node, nil)
	if bad != nil {
		return bad
	}
	if len(spec.columns) != 1 {
		return reportError("#VALUE!")
	}
	whole := !spec.unique && spec.take == 0
	if spec.table.hideLimit() > 0 {
		ask := figureAsk{Measure: shownPlaces[share], Column: spec.columns[0]}
		if nth != nil || !whole || ask.Measure == "" {
			return run.hide(spec.table)
		}
		for _, group := range spec.groups {
			// A choice of several, or a comparison, is no group of a pivot.
			value, ok := "", false
			if len(group) == 1 && group[0].operator == "equals" {
				value, ok = group[0].value.(string)
			}
			if !ok {
				run.why = figureCriterion
				return run.hide(spec.table)
			}
			ask.Where = append(ask.Where, figureWhere{group[0].column, "=" + value})
		}
		if len(ask.Where) > 0 || share == 0.9 {
			return run.figure(spec.table, ask)
		}
	}
	if !whole {
		_, values, _, bad := run.listFigure(node)
		if bad != nil {
			return bad
		}
		return placeAmong(numbersAmong(values), share, nth)
	}
	query, err := spec.query()
	if err != nil {
		return reportError("#VALUE!")
	}
	request := model.TotalsRequest{Columns: spec.columns}
	if nth != nil {
		request.Nth = nth
	} else {
		request.Percentiles = []float64{share}
	}
	totals, bad := run.ask(query, request)
	if bad != nil {
		return bad
	}
	value := totals.NthNumber
	if nth == nil && len(totals.Percentiles) > 0 {
		value = totals.Percentiles[0]
	}
	if nth == nil && tooSmall(spec.table, totals) {
		return run.hide(spec.table)
	}
	if value != nil {
		return *value
	}
	if nth == nil && totals.Rows == 0 {
		empty := emptyList(spec)
		if failed, ok := empty.(reportError); ok {
			return failed
		}
		return placeAmong(numbersAmong([]any{empty}), share, nth)
	}
	return reportError("#NUM!")
}

// distinctArgument is the range of COUNTA(UNIQUE(range)) or COUNTUNIQUE(range),
// or nil.
func distinctArgument(node *reportExpr) *reportExpr {
	if node.Kind != "call" || len(node.Children) != 1 {
		return nil
	}
	child := node.Children[0]
	if node.Op == "COUNTUNIQUE" && child.Kind == "ref" {
		return child
	}
	if node.Op == "COUNTA" && child.Kind == "call" && child.Op == "UNIQUE" && len(child.Children) == 1 && child.Children[0].Kind == "ref" {
		return child.Children[0]
	}
	return nil
}

// distinct counts the different values of a column, or of the sheet's cells.
func (run *reportRun) distinct(ref *reportExpr) any {
	if ref.Ref.hasSheet {
		table, key := run.columnOf(ref.Ref)
		if bad := run.reached(table, []string{key}); bad != nil {
			return bad
		}
		totals, bad := run.ask(table.spec(), model.TotalsRequest{Columns: []string{key}, Distinct: true})
		if bad != nil {
			return bad
		}
		if tooSmall(table, totals) {
			return run.hide(table)
		}
		if totals.Distinct == nil {
			run.failed = fmt.Errorf("the different values of %s could not be counted", key)
			return reportError("#REF!")
		}
		return float64(*totals.Distinct)
	}
	seen := map[string]bool{}
	var spoil any
	for _, value := range run.listOf(ref) {
		spoil = spoiled(spoil, value)
		if value != "" {
			seen[fmt.Sprintf("%T %s", value, strings.ToLower(textOf(value)))] = true
		}
	}
	if spoil != nil {
		return spoil
	}
	return float64(len(seen))
}
