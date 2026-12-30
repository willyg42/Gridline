package server

import (
	"fmt"
	"math"
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// The formulas of a report sheet that read several cells of the sheet as
// values: a conditional total whose criterion is a range or a list
// (=SUMIFS(E:E, C:C, A2:A7) or C1#), which spills one figure for each, and
// MATCH or XMATCH over the sheet's own cells.

// maximumReportCriteria is the most criteria one range or list may hold, as on
// screen (web/formula-engine.js).
const maximumReportCriteria = 500

// severalCriteria says whether a criterion is many values: a range of more than
// one of the sheet's cells, or a list named by its first cell.
func severalCriteria(node *reportExpr) bool {
	if node.Kind == "spill" {
		return true
	}
	return node.Kind == "ref" && !node.Ref.hasSheet && node.Ref.isRange && !node.Ref.Whole &&
		(node.Ref.FromRow != node.Ref.ToRow || node.Ref.FromColumn != node.Ref.ToColumn)
}

// isEachTotal says whether a node is a conditional total with many criteria.
func isEachTotal(node *reportExpr) bool {
	if node.Kind != "call" || !conditionalReportFunctions[node.Op] {
		return false
	}
	parts, err := conditionalPartsOf(node)
	return err == nil && slices.ContainsFunc(parts.conditions, func(each [2]*reportExpr) bool { return severalCriteria(each[1]) })
}

// checkEach checks a conditional total with many criteria. Its totals are asked
// together, a hundred at a time.
func (plan *sheetPlan) checkEach(node *reportExpr, questions, reads *int) error {
	parts, err := conditionalPartsOf(node)
	if err != nil {
		return err
	}
	var many *reportExpr
	checked := *node
	checked.Children = slices.Clone(node.Children)
	for _, condition := range parts.conditions {
		if !severalCriteria(condition[1]) {
			continue
		}
		if many != nil {
			return fmt.Errorf("gives %s more than one criterion that is a range or list of values; give it one", node.Op)
		}
		many = condition[1]
		// The rest is checked as a total of one criterion is.
		checked.Children[slices.Index(node.Children, many)] = &reportExpr{Kind: "text"}
	}
	asked := 1
	if many.Kind == "ref" {
		if err := plan.check(many, true, questions, reads); err != nil {
			return err
		}
		size := (many.Ref.ToRow - many.Ref.FromRow + 1) * (many.Ref.ToColumn - many.Ref.FromColumn + 1)
		if size > maximumReportCriteria {
			return fmt.Errorf("gives %s a criterion of more than %d values", node.Op, maximumReportCriteria)
		}
		asked = (size + model.MaximumTotalsEach - 1) / model.MaximumTotalsEach
	} else {
		// How long a list is shows only when it is read, so it counts as the
		// longest one taken.
		asked = (maximumReportCriteria + model.MaximumTotalsEach - 1) / model.MaximumTotalsEach
		place := reportPlace{many.Ref.FromRow, many.Ref.FromColumn}
		if !listStart.MatchString(plan.cells[place].Formula) && !plan.each[place] {
			return fmt.Errorf("asks for the list at %s, and no list formula is there", place.name())
		}
	}
	if err := plan.checkConditional(&checked, questions, reads); err != nil {
		return err
	}
	*questions += asked - 1
	return nil
}

// eachFigures are the figures of a conditional total with many criteria, laid
// out as its criteria are.
type eachFigures struct {
	values []any
	width  int
}

func (figures eachFigures) read() listRead {
	read := listRead{columns: make([]model.Column, figures.width)}
	for at := 0; at < len(figures.values); at += figures.width {
		read.rows = append(read.rows, figures.values[at:min(at+figures.width, len(figures.values))])
	}
	return read
}

// placeAbove spills the lists that may reach into a block of cells ending at
// bottom and right, before it is read while lists are still being placed.
func (run *reportRun) placeAbove(bottom, right int) {
	for _, place := range run.plan.lists {
		if place.row <= bottom && place.column <= right && !run.working[place] {
			run.placeList(place)
		}
	}
}

// spillValues are every value of the list whose formula is at place, row by
// row, and how many columns it has: all of it or nothing.
func (run *reportRun) spillValues(place reportPlace) ([]any, int, any) {
	placed := run.placeList(place)
	if placed.rows == 0 {
		if bad := spoiled(placed.value); bad != nil {
			return nil, 0, bad
		}
		return []any{placed.value}, 1, nil
	}
	if placed.cut || placed.short {
		return nil, 0, reportError("#CALC!")
	}
	if !run.visit(placed.rows * placed.columns) {
		return nil, 0, reportError("#REF!")
	}
	var values []any
	for row := range placed.rows {
		for column := range placed.columns {
			at := reportPlace{place.row + row, place.column + column}
			if at == place {
				values = append(values, placed.value)
			} else if spill, filled := run.spills[at]; filled {
				values = append(values, spill.value)
			}
		}
	}
	return values, placed.columns, nil
}

// cellValues are the values of a range of the sheet's cells or of a list (A1#),
// with its width. A cut list, or a value that is withheld, takes the whole.
func (run *reportRun) cellValues(node *reportExpr) ([]any, int, any) {
	var values []any
	var width int
	if node.Kind == "spill" {
		var bad any
		if values, width, bad = run.spillValues(reportPlace{node.Ref.FromRow, node.Ref.FromColumn}); bad != nil {
			return nil, 0, bad
		}
	} else {
		ref := node.Ref
		bottom := ref.ToRow
		if ref.Whole {
			bottom = math.MaxInt32
		}
		run.placeAbove(bottom, ref.ToColumn)
		if run.cutRead(ref.FromRow, bottom, ref.FromColumn, ref.ToColumn) {
			return nil, 0, reportError("#CALC!")
		}
		values, width = run.listOf(node), ref.ToColumn-ref.FromColumn+1
	}
	for _, value := range values {
		if withheld, ok := value.(reportRestricted); ok {
			return nil, 0, withheld
		}
	}
	return values, width, nil
}

// eachTotals works out a conditional total with many criteria.
func (run *reportRun) eachTotals(node *reportExpr) (eachFigures, any) {
	none := eachFigures{}
	parts, err := conditionalPartsOf(node)
	if err != nil {
		return none, reportError("#VALUE!")
	}
	table, columns, bad := run.conditionalTable(parts)
	if bad != nil {
		return none, bad
	}
	var criteria []any
	width, at := 1, -1
	fixed := make([]string, len(parts.conditions))
	for index, condition := range parts.conditions {
		if severalCriteria(condition[1]) && at < 0 {
			at = index
			if criteria, width, bad = run.cellValues(condition[1]); bad != nil {
				return none, bad
			}
			continue
		}
		criterion := run.eval(condition[1])
		if bad := spoiled(criterion); bad != nil {
			return none, bad
		}
		fixed[index] = textOf(criterion)
	}
	if at < 0 || len(criteria) > maximumReportCriteria {
		return none, reportError("#VALUE!")
	}
	figures := eachFigures{values: make([]any, len(criteria)), width: max(1, width)}
	var asked []int
	var each [][]model.TotalsCondition
	for index, criterion := range criteria {
		if bad := spoiled(criterion); bad != nil {
			figures.values[index] = bad
			continue
		}
		when := make([]model.TotalsCondition, len(parts.conditions))
		for condition := range when {
			text := fixed[condition]
			if condition == at {
				text = textOf(criterion)
			}
			when[condition] = model.TotalsCondition{Column: columns[condition+1], Criterion: text}
		}
		if slices.ContainsFunc(when, func(each model.TotalsCondition) bool {
			_, err := model.ParseCriterion(each.Criterion)
			return err != nil
		}) {
			figures.values[index] = reportError("#VALUE!")
			continue
		}
		asked, each = append(asked, index), append(each, when)
	}
	for from := 0; from < len(each); from += model.MaximumTotalsEach {
		to := min(from+model.MaximumTotalsEach, len(each))
		totals, bad := run.ask(table.spec(), model.TotalsRequest{Columns: columns[:1], Each: each[from:to]})
		if bad == nil && len(totals.Each) != to-from {
			run.failed = reportLimit("these rows cannot be totalled on the server")
			bad = reportError("#REF!")
		}
		if bad != nil {
			return none, bad
		}
		for index, answer := range totals.Each {
			figures.values[asked[from+index]] = conditionalFigure(parts.measure, answer)
		}
	}
	return figures, nil
}

// matchCells is MATCH or XMATCH over the sheet's own cells, exactly: two values
// that both read as numbers are equal as numbers, any others as text, ignoring
// case.
func (run *reportRun) matchCells(lookup *reportLookup) any {
	value := run.eval(lookup.value)
	if bad := spoiled(value); bad != nil {
		return bad
	}
	cells, width, bad := run.cellValues(lookup.local)
	if bad != nil {
		return bad
	}
	// One row or one column only.
	if width != 1 && width != len(cells) {
		return reportError("#N/A")
	}
	number := func(value any) (float64, bool) {
		if textOf(value) == "" {
			return 0, false
		}
		if typed, ok := value.(bool); ok {
			converted, _ := numberOf(typed)
			return converted, true
		}
		return looseNumber(textOf(value))
	}
	wanted, numeric := number(value)
	found := 0
	for at, cell := range cells {
		if _, failed := cell.(reportError); failed {
			continue
		}
		other, is := number(cell)
		if numeric && is && wanted == other || !(numeric && is) && strings.EqualFold(textOf(cell), textOf(value)) {
			found = at + 1
			if !lookup.last {
				break
			}
		}
	}
	if found == 0 {
		return reportError("#N/A")
	}
	return float64(found)
}
