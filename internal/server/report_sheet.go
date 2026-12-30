package server

import (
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
// ranges; SUM, AVERAGE, MIN, MAX, COUNT and COUNTA of them and of a table
// sheet's whole column; COUNTIF, SUMIF, AVERAGEIF, COUNTIFS, SUMIFS,
// AVERAGEIFS, MAXIFS and MINIFS of a table's whole columns; IF, IFERROR, AND,
// OR, NOT, ROUND, ROUNDUP, ROUNDDOWN, ABS, INT and CONCAT. A pivot's cells and
// a table's single cells are not, so a schedule that needs one is refused,
// naming the cell.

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
	// Tables are the table sheets its formulas read.
	Tables []reportTable `json:"tables"`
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
	order    []reportPlace
	rows     int
	columns  int
	strict   bool
}

// aggregateFunctions take values, ranges and a table's whole columns.
var aggregateFunctions = map[string]bool{"SUM": true, "AVERAGE": true, "MIN": true, "MAX": true, "COUNT": true, "COUNTA": true}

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
	plan := &sheetPlan{strict: strict, report: report, cells: map[reportPlace]reportCell{}, formulas: map[reportPlace]*reportExpr{}, tables: map[string]reportTable{}}
	for _, table := range report.Tables {
		name := strings.ToLower(strings.TrimSpace(table.Sheet))
		if name == "" || strings.TrimSpace(table.Source) == "" || len(table.Columns) == 0 || len(table.Columns) > maximumReportColumns*20 {
			return nil, errors.New("a table the sheet reads is not described; open that worksheet and try again")
		}
		spec := table.spec()
		if err := model.ValidateQuerySpec(&spec); err != nil {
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
		if filled != 1 || (cell.Text != nil && utf8.RuneCountInString(*cell.Text) > maximumReportText) || len(cell.Code) > 100 {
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
	// Every cell that cannot be worked out is named, with the first one's reason.
	var refused error
	var more []string
	for _, place := range plan.order {
		cell := plan.cells[place]
		if cell.Formula == "" {
			continue
		}
		node, err := parseReportFormula(cell.Formula)
		if err == nil {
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
		return nil, errors.New("no formula here reads a table sheet, so there is nothing to work out again at each run; schedule a sheet that totals a table's column")
	}
	return plan, nil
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
		return table, "", fmt.Errorf("reads %s: a scheduled sheet can read its own cells and a table worksheet's whole columns (such as Orders!E:E), not a pivot, another blank sheet or one that no longer exists", ref.written)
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

// check walks a formula, refusing what the server cannot work out as the
// browser does. ranged says the node is a function's argument that may be a
// range.
func (plan *sheetPlan) check(node *reportExpr, ranged bool, questions, reads *int) error {
	switch node.Kind {
	case "ref":
		ref := node.Ref
		if ref.hasSheet {
			if !ranged {
				// A pivot or a sheet that cannot be read is the first thing to say.
				if _, _, err := plan.tableColumn(ref); err != nil {
					return err
				}
				return fmt.Errorf("reads %s on its own: a scheduled sheet takes a table's column inside SUM, AVERAGE, COUNT and the like", ref.written)
			}
			_, _, err := plan.tableColumn(ref)
			*questions++
			*reads++
			return err
		}
		if ref.isRange && !ranged {
			return fmt.Errorf("uses the range %s where one value is needed", ref.written)
		}
		if ref.ToColumn >= maximumReportColumns || ref.ToRow > maximumReportRows {
			return fmt.Errorf("reads %s, past the end of a scheduled sheet", ref.written)
		}
		return nil
	case "unary", "binary":
		for _, child := range node.Children {
			if err := plan.check(child, false, questions, reads); err != nil {
				return err
			}
		}
	case "call":
		name, arguments := node.Op, node.Children
		switch {
		case aggregateFunctions[name]:
			if len(arguments) == 0 || len(arguments) > 30 {
				return fmt.Errorf("gives %s the wrong number of values", name)
			}
			for _, child := range arguments {
				if err := plan.check(child, true, questions, reads); err != nil {
					return err
				}
			}
		case conditionalReportFunctions[name]:
			return plan.checkConditional(node, questions, reads)
		default:
			limits, known := scalarFunctions[name]
			if !known {
				return fmt.Errorf("uses %s, which a scheduled sheet cannot work out; it takes SUM, AVERAGE, MIN, MAX, COUNT, COUNTA, COUNTIFS, SUMIFS, AVERAGEIFS, IF, IFERROR, ROUND and arithmetic", name)
			}
			if len(arguments) < limits[0] || len(arguments) > limits[1] {
				return fmt.Errorf("gives %s the wrong number of values", name)
			}
			for _, child := range arguments {
				if err := plan.check(child, name == "CONCAT", questions, reads); err != nil {
					return err
				}
				if name == "CONCAT" && child.Kind == "ref" && child.Ref.hasSheet {
					return errors.New("joins a table's column with CONCAT, which a scheduled sheet cannot work out")
				}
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
		// A schedule made before the hiding says hidden at its runs instead.
		if plan.strict && table.HidesSmallGroups {
			return fmt.Errorf("counts or averages %s by a condition, but a pivot of that table hides small groups, and a sheet cannot apply that hiding; schedule the pivot instead", table.Sheet)
		}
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

// sources are the tables a report reads, each once.
func (report *sheetReport) sources() []string {
	var out []string
	for _, table := range report.Tables {
		out = appendNew(out, []string{table.Source})
	}
	return out
}

// ticketOf is a report as the audit log and a schedule's card describe an
// export: its first table and the columns its formulas read.
func (report *sheetReport) ticket(format string) model.ExportTicket {
	ticket := model.ExportTicket{Format: format}
	for index, table := range report.Tables {
		if index == 0 {
			ticket.Spec = model.QuerySpec{Source: table.Source, CalculatedColumns: table.CalculatedColumns}
		} else {
			ticket.Spec.CalculatedColumns = append(ticket.Spec.CalculatedColumns, table.CalculatedColumns...)
		}
		ticket.RestrictedColumns = append(ticket.RestrictedColumns, table.Restricted...)
	}
	ticket.Spec.Columns = report.columnsRead()
	return ticket
}

// columnsRead are the table columns the formulas name, each once.
func (report *sheetReport) columnsRead() []string {
	plan, err := planReport(report, false)
	if err != nil {
		var out []string
		for _, table := range report.Tables {
			out = appendNew(out, table.Columns)
		}
		return out
	}
	var out []string
	var walk func(*reportExpr)
	walk = func(node *reportExpr) {
		if node.Kind == "ref" && node.Ref.hasSheet {
			if table, known := plan.tables[strings.ToLower(node.Ref.Sheet)]; known && node.Ref.FromColumn < len(table.Columns) {
				out = appendNew(out, []string{table.Columns[node.Ref.FromColumn]})
			}
		}
		for _, child := range node.Children {
			walk(child)
		}
	}
	for _, place := range plan.order {
		if node := plan.formulas[place]; node != nil {
			walk(node)
		}
	}
	return out
}

// withRestriction notes columns of a table restricted, or no longer, on the
// report that reads it, and whether that changes it.
func (report *sheetReport) withRestriction(source string, restrict, lift []string) (*sheetReport, bool) {
	next := *report
	next.Tables = slices.Clone(report.Tables)
	changed := false
	for index := range next.Tables {
		table := &next.Tables[index]
		if !strings.EqualFold(table.Source, source) {
			continue
		}
		for _, key := range restrict {
			if !slices.Contains(table.Restricted, key) && len(table.Restricted) < maximumRestrictedNamed {
				table.Restricted = append(slices.Clone(table.Restricted), key)
				changed = true
			}
		}
		for _, key := range lift {
			if slices.Contains(table.Restricted, key) {
				table.Restricted = without(table.Restricted, key)
				changed = true
			}
		}
	}
	return &next, changed
}

// withSmallGroupsHidden notes that a table's small groups are hidden now.
func (report *sheetReport) withSmallGroupsHidden(source string) (*sheetReport, bool) {
	next := *report
	next.Tables = slices.Clone(report.Tables)
	changed := false
	for index := range next.Tables {
		if table := &next.Tables[index]; strings.EqualFold(table.Source, source) && !table.HidesSmallGroups {
			table.HidesSmallGroups, changed = true, true
		}
	}
	return &next, changed
}
