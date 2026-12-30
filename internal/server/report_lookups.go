package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// The lookups of a report sheet, over whole columns of a table's worksheet, as
// the screen works them out: XLOOKUP, VLOOKUP, MATCH, XMATCH, and INDEX with a
// MATCH. A run asks Snowflake for the first row (MATCH, XMATCH: or the last),
// in the order that sheet shows, whose column equals the value, among every row
// of the table. Exact matches only; the rest is refused, with why. Where the
// table's small groups are hidden a lookup is one row's figure, so it reads
// hidden.

var lookupReportFunctions = map[string]bool{"XLOOKUP": true, "VLOOKUP": true, "MATCH": true, "XMATCH": true, "INDEX": true}

// reportLookup is a lookup read from its formula's tree. position says the
// row's place is wanted, not a value.
type reportLookup struct {
	table            reportTable
	column, returned string
	value            *reportExpr
	missing          *reportExpr
	position, last   bool
	// local is the range of the sheet's own cells, or the list (A1#), that
	// MATCH and XMATCH look through; the table is then none.
	local *reportExpr
}

// literalNumber is a number written in the formula, or a fallback where the
// argument is left out.
func literalNumber(args []*reportExpr, at int, fallback float64) (float64, bool) {
	if at >= len(args) {
		return fallback, true
	}
	node, sign := args[at], 1.0
	if node.Kind == "unary" {
		if node.Op == "-" {
			sign = -1
		}
		node = node.Children[0]
	}
	switch {
	case node.Kind == "number":
		return sign * node.Number, true
	case node.Kind == "boolean":
		if node.Text == "TRUE" {
			return 1, true
		}
		return 0, true
	}
	return 0, false
}

// wholeRange is a table's whole column, or columns, as a lookup's range.
func (plan *sheetPlan) wholeRange(name string, node *reportExpr) (reportTable, *reportRef, error) {
	if node.Kind != "ref" || !node.Ref.hasSheet || !node.Ref.Whole || plan.pivotOf(node.Ref) != nil {
		return reportTable{}, nil, fmt.Errorf("gives %s a range that is not a table's whole column (such as Orders!C:C); on the server it looks in whole columns only", name)
	}
	table, known := plan.tables[strings.ToLower(node.Ref.Sheet)]
	if !known {
		return table, nil, fmt.Errorf("reads %s: a lookup looks in a table worksheet", node.Ref.written)
	}
	if node.Ref.ToColumn >= len(table.Columns) {
		return table, nil, fmt.Errorf("reads %s, but %s shows no column %s", node.Ref.written, table.Sheet, columnName(node.Ref.ToColumn))
	}
	return table, node.Ref, nil
}

func (plan *sheetPlan) oneColumn(name string, node *reportExpr) (reportTable, string, error) {
	table, ref, err := plan.wholeRange(name, node)
	if err == nil && ref.FromColumn != ref.ToColumn {
		err = fmt.Errorf("gives %s %s, where one column is needed", name, ref.written)
	}
	if err != nil {
		return table, "", err
	}
	return table, table.Columns[ref.FromColumn], nil
}

func (plan *sheetPlan) lookupOf(node *reportExpr) (*reportLookup, error) {
	name, args := node.Op, node.Children
	wrong := fmt.Errorf("gives %s the wrong number of values", name)
	exact := func() error {
		return fmt.Errorf("asks %s for the nearest value or a wildcard; a scheduled sheet finds exact matches only", name)
	}
	out := &reportLookup{}
	same := func(table reportTable) error {
		if !strings.EqualFold(table.Sheet, out.table.Sheet) {
			return fmt.Errorf("gives %s columns of two worksheets; both come from one table", name)
		}
		return nil
	}
	var err error
	switch name {
	case "XLOOKUP":
		if len(args) < 3 || len(args) > 6 {
			return nil, wrong
		}
		out.value = args[0]
		if out.table, out.column, err = plan.oneColumn(name, args[1]); err != nil {
			return nil, err
		}
		table, returned, err := plan.oneColumn(name, args[2])
		if err == nil {
			err = same(table)
		}
		if err != nil {
			return nil, err
		}
		out.returned = returned
		if len(args) > 3 {
			out.missing = args[3]
		}
		if mode, ok := literalNumber(args, 4, 0); !ok || mode != 0 {
			return nil, exact()
		}
		if direction, ok := literalNumber(args, 5, 1); !ok || direction != 1 {
			return nil, errors.New("asks XLOOKUP to search from the last row or by halving; on the server it finds the first match only")
		}
	case "VLOOKUP":
		if len(args) < 3 || len(args) > 4 {
			return nil, wrong
		}
		out.value = args[0]
		table, ref, err := plan.wholeRange(name, args[1])
		if err != nil {
			return nil, err
		}
		number, ok := literalNumber(args, 2, 0)
		offset := int(math.Trunc(number)) - 1
		if !ok || offset < 0 || ref.FromColumn+offset > ref.ToColumn {
			return nil, errors.New("needs VLOOKUP's column written as a number within its range")
		}
		if approximate, ok := literalNumber(args, 3, 1); !(ok && approximate == 0) && !(len(args) == 4 && args[3].Kind == "text" && strings.EqualFold(args[3].Text, "FALSE")) {
			return nil, errors.New("asks VLOOKUP for the nearest value; on the server it finds exact matches only: add FALSE as its last argument")
		}
		out.table, out.column, out.returned = table, table.Columns[ref.FromColumn], table.Columns[ref.FromColumn+offset]
	case "MATCH", "XMATCH":
		if len(args) < 2 || len(args) > 4 || name == "MATCH" && len(args) > 3 {
			return nil, wrong
		}
		out.value, out.position = args[0], true
		if own := args[1]; own.Kind == "spill" || own.Kind == "ref" && !own.Ref.hasSheet {
			out.local = own
		} else if out.table, out.column, err = plan.oneColumn(name, own); err != nil {
			return nil, err
		}
		fallback := 0.0
		if name == "MATCH" {
			fallback = 1
		}
		if mode, ok := literalNumber(args, 2, fallback); !ok || mode != 0 {
			return nil, exact()
		}
		if name == "XMATCH" {
			direction, ok := literalNumber(args, 3, 1)
			if !ok || direction != 1 && direction != -1 {
				return nil, errors.New("asks XMATCH for a binary search; it searches from the first row (1) or the last (-1)")
			}
			out.last = direction == -1
		}
		out.returned = out.column
	default: // INDEX
		if len(args) != 2 || args[1].Kind != "call" || args[1].Op != "MATCH" && args[1].Op != "XMATCH" {
			return nil, errors.New("takes INDEX of a whole column with MATCH or XMATCH as its row; a scheduled sheet does not look a row up by its number")
		}
		table, returned, err := plan.oneColumn(name, args[0])
		if err != nil {
			return nil, err
		}
		inner, err := plan.lookupOf(args[1])
		if err != nil {
			return nil, err
		}
		if inner.local != nil {
			return nil, errors.New("takes INDEX with a MATCH over the sheet's own cells; its MATCH looks in a table's whole column")
		}
		out.table, out.column, out.value = inner.table, inner.column, inner.value
		if err := same(table); err != nil {
			return nil, err
		}
		if inner.last {
			return nil, errors.New("takes INDEX of the last match; on the server it finds the first only")
		}
		out.returned = returned
	}
	return out, nil
}

func (plan *sheetPlan) checkLookup(node *reportExpr, questions, reads *int) error {
	lookup, err := plan.lookupOf(node)
	if err != nil {
		return err
	}
	if lookup.local != nil {
		if err := plan.check(lookup.value, false, questions, reads); err != nil {
			return err
		}
		if lookup.local.Kind == "ref" {
			return plan.check(lookup.local, true, questions, reads)
		}
		place := reportPlace{lookup.local.Ref.FromRow, lookup.local.Ref.FromColumn}
		if !listStart.MatchString(plan.cells[place].Formula) && !plan.each[place] {
			return fmt.Errorf("asks for the list at %s, and no list formula is there", place.name())
		}
		return nil
	}
	if plan.strict {
		restrictions := lookup.table.restrictions()
		for _, key := range []string{lookup.column, lookup.returned} {
			if reached := restrictions.reached(key); len(reached) > 0 {
				return fmt.Errorf("looks up a restricted column (%s)", strings.Join(reached, ", "))
			}
		}
	}
	for _, child := range []*reportExpr{lookup.value, lookup.missing} {
		if child == nil {
			continue
		}
		if err := plan.check(child, false, questions, reads); err != nil {
			return err
		}
	}
	*questions++
	*reads++
	return nil
}

func (run *reportRun) lookup(node *reportExpr) any {
	lookup, err := run.plan.lookupOf(node)
	if err != nil {
		return reportError("#VALUE!")
	}
	if lookup.local != nil {
		return run.matchCells(lookup)
	}
	if bad := run.reached(lookup.table, []string{lookup.column, lookup.returned}); bad != nil {
		return bad
	}
	if lookup.table.hideLimit() > 0 {
		return run.hide(lookup.table)
	}
	value := run.eval(lookup.value)
	if bad := spoiled(value); bad != nil {
		return bad
	}
	// A number, or text that is one, is compared as a number, as on screen.
	var wanted any = textOf(value)
	if number, ok := value.(float64); ok {
		wanted = number
	} else if text, ok := wanted.(string); ok && strings.TrimSpace(text) != "" {
		if number, ok := looseNumber(text); ok {
			wanted = number
		}
	}
	answer, bad := run.find(lookup, model.LookupRequest{Column: lookup.column, Value: wanted, Returns: []string{lookup.returned}, Position: lookup.position, Last: lookup.last})
	if bad != nil {
		return bad
	}
	if !answer.Found {
		if lookup.missing != nil {
			return run.eval(lookup.missing)
		}
		return reportError("#N/A")
	}
	if lookup.position {
		if answer.Position <= 0 {
			run.failed = reportLimit("the rows of " + lookup.table.Sheet + " cannot be numbered there, so MATCH cannot be worked out exactly")
			return reportError("#REF!")
		}
		return float64(answer.Position)
	}
	types, err := run.columnTypes(lookup.table)
	if err != nil {
		run.failed = err
		return reportError("#REF!")
	}
	if len(answer.Values) == 0 {
		return ""
	}
	return pageValue(answer.Values[0], types[lookup.returned])
}

// find asks a lookup once however many cells ask it, over every row of the
// table in the order its sheet shows.
func (run *reportRun) find(lookup *reportLookup, request model.LookupRequest) (model.LookupResult, any) {
	finder, ok := run.provider.(model.LookupFinder)
	if !ok {
		run.failed = reportLimit("this data cannot be searched on the server")
		return model.LookupResult{}, reportError("#REF!")
	}
	query, err := (&listSpec{table: lookup.table, columns: lookup.table.spec().Columns}).query()
	if err != nil {
		return model.LookupResult{}, reportError("#VALUE!")
	}
	if err := request.Validate(); err != nil {
		return model.LookupResult{}, reportError("#VALUE!")
	}
	asked, err := json.Marshal([]any{query, request})
	if err != nil {
		run.failed = err
		return model.LookupResult{}, reportError("#REF!")
	}
	if answer, known := run.found[string(asked)]; known {
		return answer, nil
	}
	answer, err := finder.Lookup(run.ctx, query, request)
	if err == nil && answer.Unavailable {
		err = reportLimit("these rows cannot be searched exactly on the server" + reasonText(answer.Reason))
	}
	if err != nil {
		run.failed = err
		return model.LookupResult{}, reportError("#REF!")
	}
	run.noteQuery(answer.QueryID)
	run.found[string(asked)] = answer
	return answer, nil
}

func reasonText(reason string) string {
	if reason == "" {
		return ""
	}
	return ": " + reason
}

// filterOfIf reads MEDIAN(IF(Orders!C:C="West", Orders!E:E)) and its kin as
// MEDIAN(FILTER(Orders!E:E, Orders!C:C="West")), which keeps the same rows. An
// IF that gives the other rows a value is refused: they would be counted.
func (plan *sheetPlan) filterOfIf(node *reportExpr) error {
	if len(node.Children) == 0 {
		return nil
	}
	call := node.Children[0]
	if call.Kind != "call" || call.Op != "IF" || len(call.Children) < 2 || len(call.Children) > 3 || !plan.comparesColumns(call.Children[0]) {
		return nil
	}
	if len(call.Children) == 3 {
		other := call.Children[2]
		if !(other.Kind == "text" && other.Text == "" || other.Kind == "boolean" && other.Text == "FALSE") {
			return fmt.Errorf("gives %s an IF with a value for the rows that do not match; leave IF's third argument out", node.Op)
		}
	}
	node.Children[0] = &reportExpr{Kind: "call", Op: "FILTER", Children: []*reportExpr{call.Children[1], call.Children[0], {Kind: "text"}}}
	return nil
}

// comparesColumns says whether a condition compares a table's whole columns.
func (plan *sheetPlan) comparesColumns(node *reportExpr) bool {
	if node.Kind == "ref" {
		return node.Ref.hasSheet && node.Ref.Whole && plan.pivotOf(node.Ref) == nil
	}
	if node.Kind != "binary" {
		return false
	}
	for _, child := range node.Children {
		if plan.comparesColumns(child) {
			return true
		}
	}
	return false
}
