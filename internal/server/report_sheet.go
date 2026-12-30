package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/willyg42/gridline/internal/model"
)

// A scheduled report sheet: a blank sheet's typed cells and formulas, and the
// table sheets those formulas read. The browser sends it as a structured
// definition; at each run the server reads the tables' totals in Snowflake and
// works the formulas out itself, so a run never repeats a figure the browser
// had cached, and nothing restricted leaves.
//
// Only what the server works out as the browser does is taken (report_formula.go
// reads it): arithmetic, comparisons and text joining; the sheet's own cells and
// ranges; SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, MEDIAN, PERCENTILE, QUARTILE,
// LARGE and SMALL of them and of a table sheet's whole column; COUNTIF, SUMIF,
// AVERAGEIF, COUNTIFS, SUMIFS, AVERAGEIFS, MAXIFS and MINIFS of a table's
// whole columns; IF, IFERROR, AND, OR, NOT, ROUND, ROUNDUP, ROUNDDOWN, ABS,
// INT and CONCAT; the list formulas and totals of them (report_lists.go); the
// median and percentile of a FILTER or IF; XLOOKUP, VLOOKUP, MATCH, XMATCH and
// INDEX with a MATCH (report_lookups.go), MATCH and XMATCH over the sheet's
// own cells; GROUPBY and PIVOTBY (report_summary.go); a conditional total of
// several criteria, which spills one figure for each (report_each.go); and the
// values of pivots, by cell or GETPIVOTDATA (report_pivot.go). A table's single
// cells are not, so a schedule that needs one is refused, naming the cell.

const (
	maximumReportRows    = 500
	maximumReportColumns = 52
	maximumReportCells   = 1000
	maximumReportTables  = 5
	maximumReportText    = 2000
	// maximumReportQuestions bounds the totals one run asks Snowflake for.
	maximumReportQuestions = 100
)

type sheetReport struct {
	// Sheet is the report sheet's tab name.
	Sheet string       `json:"sheet,omitempty"`
	Cells []reportCell `json:"cells"`
	// Tables are the table sheets its formulas read, and Pivots the pivot sheets.
	Tables []reportTable `json:"tables"`
	Pivots []reportPivot `json:"pivots,omitempty"`
}

// reportCell is one filled cell: typed Text or Number, or a Formula.
type reportCell struct {
	Cell    string   `json:"cell"`
	Text    *string  `json:"text,omitempty"`
	Number  *float64 `json:"number,omitempty"`
	Formula string   `json:"formula,omitempty"`
	// Code is the number format code the cell shows its number with, and Bold
	// whether it is bold.
	Code string `json:"code,omitempty"`
	Bold bool   `json:"bold,omitempty"`
	// CutRows says a formula reads cells pasted from a list cut to its first
	// rows, so that its total is not one of all of it.
	CutRows int `json:"cutRows,omitempty"`
	// Span are the columns a list formula's range of several columns was
	// written over, kept though one is hidden since, and SpillCodes the number
	// format of each column of its list.
	Span       []string `json:"span,omitempty"`
	SpillCodes []string `json:"spillCodes,omitempty"`
}

// reportTable is a table sheet as the formulas read it: its columns in the
// order of the letters they were typed with (A first).
type reportTable struct {
	Sheet             string                       `json:"sheet"`
	Source            string                       `json:"source"`
	Columns           []string                     `json:"columns"`
	CalculatedColumns []model.CalculatedColumnSpec `json:"calculatedColumns,omitempty"`
	// Restricted are its columns restricted in the workbook, by key.
	Restricted []string `json:"restricted,omitempty"`
	// HidesSmallGroups says a pivot of the table hides small groups, so its
	// rows may not be counted or averaged by a condition here.
	HidesSmallGroups bool `json:"hidesSmallGroups,omitempty"`
	// HideBelow is that pivot's "Hide groups of fewer than".
	HideBelow int `json:"hideBelow,omitempty"`
	// Sort, Direction and ThenBy are the order its sheet shows, which a list
	// its formula does not sort comes in.
	Sort      string          `json:"sort,omitempty"`
	Direction string          `json:"direction,omitempty"`
	ThenBy    []model.SortKey `json:"thenBy,omitempty"`
	// SortOrders are the custom orders of its columns, such as Low, Mid, High,
	// which a list sorted by one of them follows.
	SortOrders []model.ValueOrder `json:"sortOrders,omitempty"`
	// PlainOrders are the columns set to sort as usual, which a grouped summary
	// does not put in the calendar's order.
	PlainOrders []string `json:"plainOrders,omitempty"`
}

// sortOrdersOf are the custom orders of the columns a query sorts by.
func (table reportTable) sortOrdersOf(sorts []model.SortKey) []model.ValueOrder {
	restrictions := table.restrictions()
	var orders []model.ValueOrder
	for _, key := range sorts {
		values, found := model.FindOrder(table.SortOrders, key.Column)
		if found && !restrictions.withheld(key.Column) && len(orders) < model.MaximumSortOrders {
			orders = append(orders, model.ValueOrder{Column: key.Column, Values: values})
		}
	}
	return orders
}

// checkSortOrders checks a table's custom orders as a request's are. It keeps
// one for each ordered column, of which there may be more than a request takes.
func (table reportTable) checkSortOrders() error {
	if len(table.SortOrders) > maximumReportColumns || len(table.PlainOrders) > maximumReportColumns {
		return fmt.Errorf("custom sort orders are supported for at most %d columns", maximumReportColumns)
	}
	seen := map[string]bool{}
	for _, order := range table.SortOrders {
		if _, err := model.ValidateSortOrders([]model.ValueOrder{order}, false); err != nil {
			return err
		}
		column := strings.ToLower(strings.TrimSpace(order.Column))
		if seen[column] {
			return fmt.Errorf("column %q has two custom sort orders", order.Column)
		}
		seen[column] = true
	}
	return nil
}

func (table reportTable) restrictions() restrictions {
	return newRestrictions(nil, table.Restricted, table.CalculatedColumns)
}

// spec is the query a table's totals are read with: every row, no filters.
func (table reportTable) spec() model.QuerySpec {
	columns := slices.DeleteFunc(slices.Clone(table.Columns), func(key string) bool { return slices.Contains(table.Restricted, key) })
	return model.QuerySpec{Source: table.Source, Columns: columns, CalculatedColumns: table.CalculatedColumns, Limit: 250}
}

// reportPlace is a cell's place: column from 0, row from 1.
type reportPlace struct{ row, column int }

func (place reportPlace) name() string { return columnName(place.column) + strconv.Itoa(place.row) }

func columnName(column int) string { return xlsxColumnName(column) }

// sheetPlan is a validated report: its cells by place, their formulas read,
// and the tables by lower-case sheet name.
type sheetPlan struct {
	report   *sheetReport
	cells    map[reportPlace]reportCell
	formulas map[reportPlace]*reportExpr
	tables   map[string]reportTable
	pivots   map[string]*reportPivot
	// lists are the cells whose formulas spill (list formulas, grouped summaries
	// and totals of several criteria), in the order they spill; each and
	// summaries are those of the last two kinds.
	lists     []reportPlace
	each      map[reportPlace]bool
	summaries map[reportPlace]bool
	order     []reportPlace
	rows      int
	columns   int
	strict    bool
}

// aggregateFunctions take values, ranges and a table's whole columns.
var aggregateFunctions = map[string]bool{"SUM": true, "AVERAGE": true, "MIN": true, "MAX": true, "COUNT": true, "COUNTA": true, "ROWS": true}

// conditionalFunctions take a table's whole columns and criteria.
var conditionalReportFunctions = map[string]bool{"COUNTIF": true, "SUMIF": true, "AVERAGEIF": true, "COUNTIFS": true, "SUMIFS": true, "AVERAGEIFS": true, "MAXIFS": true, "MINIFS": true}

// scalarFunctions take single values: the fewest and most arguments of each.
var scalarFunctions = map[string][2]int{"IF": {2, 3}, "IFERROR": {2, 2}, "AND": {1, 30}, "OR": {1, 30}, "NOT": {1, 1}, "ROUND": {1, 2}, "ROUNDUP": {1, 2}, "ROUNDDOWN": {1, 2}, "ABS": {1, 1}, "INT": {1, 1}, "CONCAT": {1, 30}}

// planReport checks a report and reads its formulas, or says which cell
// cannot be worked out on the server and why.
// Strict refuses a formula that reads a restricted column, as when a schedule
// is made; a run of one made before the restriction shows those cells as
// restricted instead.
func planReport(report *sheetReport, strict bool) (*sheetPlan, error) {
	if len(report.Cells) == 0 {
		return nil, errors.New("this sheet is empty: there is nothing to send")
	}
	if len(report.Cells) > maximumReportCells {
		return nil, fmt.Errorf("a scheduled sheet holds at most %d filled cells", maximumReportCells)
	}
	if len(report.Tables) > maximumReportTables {
		return nil, fmt.Errorf("a scheduled sheet reads at most %d table sheets", maximumReportTables)
	}
	if len(report.Pivots) > maximumReportPivots {
		return nil, fmt.Errorf("a scheduled sheet reads at most %d pivot sheets", maximumReportPivots)
	}
	plan := &sheetPlan{strict: strict, report: report, cells: map[reportPlace]reportCell{}, formulas: map[reportPlace]*reportExpr{}, tables: map[string]reportTable{}, pivots: map[string]*reportPivot{}, each: map[reportPlace]bool{}, summaries: map[reportPlace]bool{}}
	for index := range report.Pivots {
		// Checking and running a pivot tidies its settings in place, and these
		// are shared with the stored schedule: work on a copy.
		pivot, err := copyReportPivot(report.Pivots[index])
		if err != nil {
			return nil, err
		}
		if err := checkReportPivot(&pivot); err != nil {
			return nil, err
		}
		plan.pivots[strings.ToLower(strings.TrimSpace(pivot.Sheet))] = &pivot
	}
	for _, stored := range report.Tables {
		// Checking a table's queries may tidy them in place, and these are shared
		// with the stored schedule: work on a copy.
		table, err := copyReportTable(stored)
		if err != nil {
			return nil, err
		}
		name := strings.ToLower(strings.TrimSpace(table.Sheet))
		if name == "" || strings.TrimSpace(table.Source) == "" || len(table.Columns) == 0 || len(table.Columns) > maximumReportColumns*20 {
			return nil, errors.New("a table the sheet reads is not described; open that worksheet and try again")
		}
		spec := table.spec()
		if err := model.ValidateQuerySpec(&spec); err != nil {
			return nil, fmt.Errorf("the worksheet %s cannot be read: %w", table.Sheet, err)
		}
		if err := table.checkSortOrders(); err != nil {
			return nil, fmt.Errorf("the worksheet %s cannot be read: %w", table.Sheet, err)
		}
		plan.tables[name] = table
	}
	for _, cell := range report.Cells {
		match := reportReference.FindStringSubmatch(cell.Cell)
		if match == nil || match[0] != cell.Cell || match[3] == "" || match[1]+match[2]+match[5] != "" {
			return nil, fmt.Errorf("%q is not a cell", cell.Cell)
		}
		row, _ := strconv.Atoi(match[4])
		place := reportPlace{row: row, column: columnNumberOf(match[3])}
		if row < 1 || row > maximumReportRows || place.column >= maximumReportColumns {
			return nil, fmt.Errorf("a scheduled sheet ends at cell %s, and %s is past it", reportPlace{maximumReportRows, maximumReportColumns - 1}.name(), cell.Cell)
		}
		if _, twice := plan.cells[place]; twice {
			return nil, fmt.Errorf("cell %s is given twice", cell.Cell)
		}
		filled := 0
		for _, given := range []bool{cell.Text != nil, cell.Number != nil, cell.Formula != ""} {
			if given {
				filled++
			}
		}
		if filled != 1 || (cell.Text != nil && utf8.RuneCountInString(*cell.Text) > maximumReportText) || len(cell.Code) > 100 || len(cell.Span) > maximumListColumns || len(cell.SpillCodes) > maximumListColumns || slices.ContainsFunc(cell.SpillCodes, func(code string) bool { return len(code) > 100 }) {
			return nil, fmt.Errorf("cell %s cannot be sent: give it shorter text or a shorter format", cell.Cell)
		}
		plan.cells[place] = cell
		plan.order = append(plan.order, place)
		plan.rows, plan.columns = max(plan.rows, place.row), max(plan.columns, place.column+1)
	}
	slices.SortFunc(plan.order, func(a, b reportPlace) int {
		if a.row != b.row {
			return a.row - b.row
		}
		return a.column - b.column
	})
	questions, reads := 0, 0
	// The formulas that spill first, as a total of one names its cell.
	parsed := map[reportPlace]*reportExpr{}
	unread := map[reportPlace]error{}
	for _, place := range plan.order {
		formula := plan.cells[place].Formula
		if formula == "" {
			continue
		}
		node, err := parseReportFormula(formula)
		if err != nil {
			unread[place] = err
			continue
		}
		parsed[place] = node
		switch {
		case isEachTotal(node):
			plan.each[place] = true
		case isSummaryCall(node):
			plan.summaries[place] = true
		case !listStart.MatchString(formula):
			continue
		}
		plan.lists = append(plan.lists, place)
	}
	if len(plan.lists) > maximumReportLists {
		return nil, fmt.Errorf("a scheduled sheet holds at most %d lists", maximumReportLists)
	}
	// Every cell that cannot be worked out is named, with the first one's reason.
	var refused error
	var more []string
	for _, place := range plan.order {
		cell := plan.cells[place]
		if cell.Formula == "" {
			continue
		}
		node, err := parsed[place], unread[place]
		switch {
		case err != nil:
		case plan.each[place]:
			err = plan.checkEach(node, &questions, &reads)
		case slices.Contains(plan.lists, place):
			_, err = plan.checkList(node, cell.Span, &questions, &reads)
		default:
			err = plan.check(node, false, &questions, &reads)
		}
		switch {
		case err == nil:
			plan.formulas[place] = node
		case refused == nil:
			refused = fmt.Errorf("cell %s %w", place.name(), err)
		default:
			more = append(more, place.name())
		}
	}
	if refused != nil {
		if len(more) > 0 {
			return nil, fmt.Errorf("%w. Also not possible: %s", refused, cellList(more))
		}
		return nil, refused
	}
	if questions > maximumReportQuestions {
		return nil, fmt.Errorf("a scheduled sheet asks for at most %d totals", maximumReportQuestions)
	}
	if reads == 0 {
		return nil, errors.New("no formula here reads a table sheet or a pivot, so there is nothing to work out again at each run; schedule a sheet that totals a table's column")
	}
	return plan, nil
}

func copyReportTable(table reportTable) (reportTable, error) {
	data, err := json.Marshal(table)
	if err != nil {
		return reportTable{}, err
	}
	var copied reportTable
	err = json.Unmarshal(data, &copied)
	return copied, err
}

// cellList names cells, the first ten of many.
func cellList(cells []string) string {
	const most = 10
	if len(cells) <= most {
		return strings.Join(cells, ", ")
	}
	return fmt.Sprintf("%s and %d more", strings.Join(cells[:most], ", "), len(cells)-most)
}

// tableColumn is the table and column key a whole-column reference of another
// sheet names, refusing what a scheduled sheet cannot read.
func (plan *sheetPlan) tableColumn(ref *reportRef) (reportTable, string, error) {
	table, known := plan.tables[strings.ToLower(ref.Sheet)]
	if !known {
		return table, "", fmt.Errorf("reads %s: a scheduled sheet can read its own cells, a table worksheet's whole columns (such as Orders!E:E) and a pivot's values, not another blank sheet or one that no longer exists", ref.written)
	}
	if !ref.Whole {
		return table, "", fmt.Errorf("reads %s: a scheduled sheet reads a table's whole columns only, such as %s!%s:%s, not single cells or rows", ref.written, table.Sheet, columnName(ref.FromColumn), columnName(ref.FromColumn))
	}
	if ref.FromColumn != ref.ToColumn {
		return table, "", fmt.Errorf("reads %s: take one column at a time", ref.written)
	}
	if ref.FromColumn >= len(table.Columns) {
		return table, "", fmt.Errorf("reads %s, but %s shows no column %s", ref.written, table.Sheet, columnName(ref.FromColumn))
	}
	key := table.Columns[ref.FromColumn]
	if reached := table.restrictions().reached(key); plan.strict && len(reached) > 0 {
		return table, "", fmt.Errorf("reads %s, which uses a restricted column (%s)", ref.written, strings.Join(reached, ", "))
	}
	return table, key, nil
}

// checkList checks a list formula, or a list named in an aggregate.
func (plan *sheetPlan) checkList(node *reportExpr, span []string, questions, reads *int) (*listSpec, error) {
	spec, err := (&listReader{plan: plan, span: span, questions: questions, reads: reads}).build(node)
	if err != nil {
		return nil, err
	}
	if plan.strict {
		restrictions := spec.table.restrictions()
		for _, key := range spec.read() {
			if reached := restrictions.reached(key); len(reached) > 0 {
				return nil, fmt.Errorf("lists a restricted column (%s)", strings.Join(reached, ", "))
			}
		}
	}
	*questions++
	*reads++
	return spec, nil
}

// checkListArgument checks a list standing as an aggregate's argument: written
// there, or named by the cell its formula is in (A1#).
func (plan *sheetPlan) checkListArgument(node *reportExpr, questions, reads *int) error {
	if node.Kind == "call" {
		spec, err := plan.checkList(node, nil, questions, reads)
		if err == nil && spec.group != nil {
			err = errors.New("totals a grouped summary written inside a calculation; put the summary in a cell of its own and total that, as SUM(A1#)")
		}
		return err
	}
	place := reportPlace{node.Ref.FromRow, node.Ref.FromColumn}
	// A summary's or a spilled total's cells are checked where it is written.
	if plan.each[place] || plan.summaries[place] {
		return nil
	}
	cell := plan.cells[place]
	if !listStart.MatchString(cell.Formula) {
		return fmt.Errorf("asks for the list at %s, and no list formula is there", place.name())
	}
	list, err := parseReportFormula(cell.Formula)
	if err != nil {
		return err
	}
	_, err = plan.checkList(list, cell.Span, questions, reads)
	return err
}

// check walks a formula, refusing what the server cannot work out as the
// browser does. ranged says the node is a function's argument that may be a
// range.
func (plan *sheetPlan) check(node *reportExpr, ranged bool, questions, reads *int) error {
	switch node.Kind {
	case "ref":
		ref := node.Ref
		if pivot := plan.pivotOf(ref); pivot != nil {
			*questions++
			*reads++
			return plan.checkPivotRef(pivot, ref)
		}
		if ref.hasSheet {
			if !ranged {
				// A sheet that cannot be read is the first thing to say.
				if _, _, err := plan.tableColumn(ref); err != nil {
					return err
				}
				return fmt.Errorf("reads %s on its own: a scheduled sheet takes a table's column inside SUM, AVERAGE, COUNT, MEDIAN and the like", ref.written)
			}
			_, _, err := plan.tableColumn(ref)
			*questions++
			*reads++
			return err
		}
		if ref.isRange && !ranged {
			return fmt.Errorf("uses the range %s where one value is needed", ref.written)
		}
		if ref.ToColumn >= maximumSpillColumns || ref.ToRow > maximumSpillRows {
			return fmt.Errorf("reads %s, past the end of a scheduled sheet", ref.written)
		}
		return nil
	case "spill":
		return fmt.Errorf("uses %s where one value is needed; a list is totalled with SUM, AVERAGE, MIN, MAX, COUNT, COUNTA or ROWS", node.Ref.written)
	case "unary", "binary":
		for _, child := range node.Children {
			if err := plan.check(child, false, questions, reads); err != nil {
				return err
			}
		}
	case "call":
		return plan.checkCall(node, questions, reads)
	}
	return nil
}

func (plan *sheetPlan) checkCall(node *reportExpr, questions, reads *int) error {
	name, arguments := node.Op, node.Children
	if alias := functionAliases[name]; alias != "" {
		node.Op, name = alias, alias
	}
	if child := distinctArgument(node); child != nil {
		return plan.check(child, true, questions, reads)
	}
	switch {
	case name == "GROUPBY" || name == "PIVOTBY":
		return fmt.Errorf("uses %s inside a calculation; a scheduled sheet takes a grouped summary as a formula of its own, or its first rows with TAKE", name)
	case name == "GETPIVOTDATA":
		return plan.checkPivotData(node, questions, reads)
	case listFunctions[name]:
		return fmt.Errorf("uses %s inside a calculation; a scheduled sheet takes a list as a formula of its own, or inside SUM, AVERAGE, MIN, MAX, COUNT, COUNTA or ROWS", name)
	case aggregateFunctions[name]:
		if len(arguments) == 0 || len(arguments) > 30 || name == "ROWS" && len(arguments) != 1 {
			return fmt.Errorf("gives %s the wrong number of values", name)
		}
		for _, child := range arguments {
			var err error
			switch {
			case name != "ROWS" && isEachTotal(child):
				err = plan.checkEach(child, questions, reads)
			case child.Kind == "spill" || isListCall(child):
				err = plan.checkListArgument(child, questions, reads)
			case name == "ROWS" && (child.Kind != "ref" || child.Ref.hasSheet):
				err = errors.New("counts the rows of something other than a list or this sheet's cells; use COUNTA or COUNTIFS over the table's column")
			default:
				err = plan.check(child, true, questions, reads)
			}
			if err != nil {
				return err
			}
		}
	case placeFunctions[name]:
		want := 2
		if name == "MEDIAN" {
			want = len(arguments)
		}
		if len(arguments) == 0 || len(arguments) > 30 || len(arguments) != want {
			return fmt.Errorf("gives %s the wrong number of values", name)
		}
		if err := plan.filterOfIf(node); err != nil {
			return err
		}
		for index, child := range node.Children {
			ranged := index == 0 || name == "MEDIAN"
			if child.Kind == "spill" {
				return fmt.Errorf("gives %s a list by its cell, which it does not read; read the column itself, or write FILTER there", name)
			}
			if isListCall(child) {
				if index != 0 || name == "MEDIAN" && len(arguments) != 1 {
					return fmt.Errorf("gives %s more than one list", name)
				}
				spec, err := plan.checkList(child, nil, questions, reads)
				if err != nil {
					return err
				}
				if len(spec.columns) != 1 {
					return fmt.Errorf("gives %s a list of several columns; it takes one", name)
				}
				continue
			}
			if ranged && child.Kind == "ref" && child.Ref.hasSheet && plan.pivotOf(child.Ref) == nil && len(arguments) > 1 && name == "MEDIAN" {
				return errors.New("takes the median of one whole column of a table at a time")
			}
			if err := plan.check(child, ranged, questions, reads); err != nil {
				return err
			}
		}
	case lookupReportFunctions[name]:
		return plan.checkLookup(node, questions, reads)
	case conditionalReportFunctions[name]:
		return plan.checkConditional(node, questions, reads)
	default:
		limits, known := scalarFunctions[name]
		if !known {
			return fmt.Errorf("uses %s, which a scheduled sheet cannot work out; it takes SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, MEDIAN, PERCENTILE, COUNTIFS, SUMIFS, AVERAGEIFS, XLOOKUP, VLOOKUP, MATCH, INDEX with MATCH, IF, IFERROR, ROUND, arithmetic, list formulas such as UNIQUE, FILTER, GROUPBY and PIVOTBY, and a pivot's values", name)
		}
		if len(arguments) < limits[0] || len(arguments) > limits[1] {
			return fmt.Errorf("gives %s the wrong number of values", name)
		}
		for _, child := range arguments {
			if err := plan.check(child, name == "CONCAT", questions, reads); err != nil {
				return err
			}
			if name == "CONCAT" && child.Kind == "ref" && child.Ref.hasSheet && plan.pivotOf(child.Ref) == nil {
				return errors.New("joins a table's column with CONCAT, which a scheduled sheet cannot work out")
			}
		}
	}
	return nil
}

// conditionalParts are a conditional aggregate's ranges: the values added or
// averaged (nil for a count), and each tested range with its criterion.
type conditionalParts struct {
	measure    string
	values     *reportExpr
	conditions [][2]*reportExpr
}

func conditionalPartsOf(node *reportExpr) (conditionalParts, error) {
	name, args := node.Op, node.Children
	parts := conditionalParts{measure: map[string]string{"SUMI": "sum", "AVER": "average", "MAXI": "max", "MINI": "min"}[name[:4]]}
	if strings.HasPrefix(name, "COUNT") {
		parts.measure = "count"
	}
	bad := func() (conditionalParts, error) {
		return parts, fmt.Errorf("gives %s the wrong number of values", name)
	}
	pairs := args
	switch name {
	case "SUMIF", "AVERAGEIF", "COUNTIF":
		if len(args) < 2 || len(args) > 3 || (name == "COUNTIF" && len(args) != 2) {
			return bad()
		}
		pairs = args[:2]
		if parts.measure != "count" {
			parts.values = args[0]
			if len(args) == 3 {
				parts.values = args[2]
			}
		}
	case "COUNTIFS":
	default:
		if len(args) < 3 {
			return bad()
		}
		parts.values, pairs = args[0], args[1:]
	}
	if len(pairs) == 0 || len(pairs)%2 != 0 || len(pairs)/2 > model.MaximumTotalsConditions {
		return bad()
	}
	for at := 0; at < len(pairs); at += 2 {
		parts.conditions = append(parts.conditions, [2]*reportExpr{pairs[at], pairs[at+1]})
	}
	return parts, nil
}

func (plan *sheetPlan) checkConditional(node *reportExpr, questions, reads *int) error {
	parts, err := conditionalPartsOf(node)
	if err != nil {
		return err
	}
	sheet, name := "", node.Op
	column := func(node *reportExpr) error {
		if node.Kind != "ref" || !node.Ref.hasSheet || !node.Ref.Whole {
			return fmt.Errorf("gives %s a range that is not a table's whole column (such as Orders!C:C); on the server it counts whole columns only", name)
		}
		table, _, err := plan.tableColumn(node.Ref)
		if err != nil {
			return err
		}
		if sheet != "" && !strings.EqualFold(sheet, table.Sheet) {
			return errors.New("takes its columns from two worksheets")
		}
		sheet = table.Sheet
		// Where the table's small groups are hidden, the run says hidden.
		return nil
	}
	if parts.values != nil {
		if err := column(parts.values); err != nil {
			return err
		}
	}
	for _, condition := range parts.conditions {
		if err := column(condition[0]); err != nil {
			return err
		}
		if err := plan.check(condition[1], false, questions, reads); err != nil {
			return err
		}
	}
	*questions++
	*reads++
	return nil
}

// sources are the tables a report reads, each once: its table sheets' and its
// pivots'.
func (report *sheetReport) sources() []string {
	var out []string
	for _, table := range report.Tables {
		out = appendNew(out, []string{table.Source})
	}
	for _, pivot := range report.Pivots {
		out = appendNew(out, []string{pivot.Spec.Source})
	}
	return out
}

// ticketOf is a report as the audit log and a schedule's card describe an
// export: its first table and the columns its formulas read.
func (report *sheetReport) ticket(format string) model.ExportTicket {
	ticket := model.ExportTicket{Format: format}
	if sources := report.sources(); len(sources) > 0 {
		ticket.Spec.Source = sources[0]
	}
	for _, table := range report.Tables {
		ticket.Spec.CalculatedColumns = append(ticket.Spec.CalculatedColumns, table.CalculatedColumns...)
		ticket.RestrictedColumns = appendNew(ticket.RestrictedColumns, table.Restricted)
	}
	for _, pivot := range report.Pivots {
		ticket.Spec.CalculatedColumns = append(ticket.Spec.CalculatedColumns, pivot.Spec.CalculatedColumns...)
		ticket.RestrictedColumns = appendNew(ticket.RestrictedColumns, pivot.Restricted)
	}
	ticket.Spec.Columns = report.columnsRead()
	return ticket
}

// columnsRead are the table columns the formulas name, each once.
func (report *sheetReport) columnsRead() []string {
	var pivoted []string
	for _, pivot := range report.Pivots {
		fields := append(append(slices.Clone(pivot.Spec.Rows), pivot.Spec.Columns...), "")
		for _, filter := range append(slices.Clone(pivot.Spec.Filters), pivot.Spec.PivotFilters...) {
			fields = append(fields, filter.Column)
		}
		for _, measure := range pivot.Spec.Measures {
			fields = append(fields, measureReads(measure)...)
		}
		for _, field := range fields {
			if column, _ := model.SplitDimension(field); column != "" {
				pivoted = appendNew(pivoted, []string{column})
			}
		}
	}
	plan, err := planReport(report, false)
	if err != nil {
		out := pivoted
		for _, table := range report.Tables {
			out = appendNew(out, table.Columns)
		}
		return out
	}
	var out []string
	var walk func(*reportExpr, []string)
	walk = func(node *reportExpr, span []string) {
		if node.Kind == "ref" && node.Ref.hasSheet {
			if table, known := plan.tables[strings.ToLower(node.Ref.Sheet)]; known {
				if node.Ref.ToColumn > node.Ref.FromColumn && len(span) > 0 {
					out = appendNew(out, span)
				} else {
					for column := node.Ref.FromColumn; column <= node.Ref.ToColumn && column < len(table.Columns); column++ {
						out = appendNew(out, []string{table.Columns[column]})
					}
				}
			}
		}
		for _, child := range node.Children {
			walk(child, span)
		}
	}
	for _, place := range plan.order {
		if node := plan.formulas[place]; node != nil {
			walk(node, plan.cells[place].Span)
		}
	}
	return appendNew(out, pivoted)
}

// withRestriction notes columns of a table restricted, or no longer, on the
// report that reads it, and whether that changes it.
func (report *sheetReport) withRestriction(source string, restrict, lift []string) (*sheetReport, bool) {
	next := *report
	next.Tables, next.Pivots = slices.Clone(report.Tables), slices.Clone(report.Pivots)
	changed := false
	note := func(restricted []string) []string {
		for _, key := range restrict {
			if !slices.Contains(restricted, key) && len(restricted) < maximumRestrictedNamed {
				restricted = append(slices.Clone(restricted), key)
				changed = true
			}
		}
		for _, key := range lift {
			if slices.Contains(restricted, key) {
				restricted = without(restricted, key)
				changed = true
			}
		}
		return restricted
	}
	for index := range next.Tables {
		if table := &next.Tables[index]; strings.EqualFold(table.Source, source) {
			table.Restricted = note(table.Restricted)
		}
	}
	for index := range next.Pivots {
		if pivot := &next.Pivots[index]; strings.EqualFold(pivot.Spec.Source, source) {
			pivot.Restricted = note(pivot.Restricted)
		}
	}
	return &next, changed
}

// withSmallGroupsHidden notes that a table's small groups, of fewer than below
// rows, are hidden now.
func (report *sheetReport) withSmallGroupsHidden(source string, below int) (*sheetReport, bool) {
	next := *report
	next.Tables, next.Pivots = slices.Clone(report.Tables), slices.Clone(report.Pivots)
	changed := false
	for index := range next.Tables {
		if table := &next.Tables[index]; strings.EqualFold(table.Source, source) && (!table.HidesSmallGroups || below > table.HideBelow) {
			table.HidesSmallGroups, table.HideBelow, changed = true, max(table.HideBelow, below), true
		}
	}
	for index := range next.Pivots {
		pivot := &next.Pivots[index]
		if !strings.EqualFold(pivot.Spec.Source, source) {
			continue
		}
		// A pivot that hides its own is noted by the limit the sheets have: a
		// raised one would read as a stricter limit than its own.
		noted := max(below, model.SmallGroupRows)
		if pivot.Spec.HideSmall != nil {
			noted = below
		}
		if noted > pivot.HideBelow {
			pivot.HideBelow, changed = noted, true
		}
	}
	return &next, changed
}
