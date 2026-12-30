package server

import (
	"cmp"
	"encoding/json"
	"slices"
	"strings"

	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	"github.com/willyg42/gridline/internal/model"
)

// GROUPBY and PIVOTBY on a report sheet, as the screen reads and lays them out
// (web/app/list-formula.js and list-group.js): a run asks Snowflake for the
// pivot of the table's rows the formula keeps, orders its groups as asked and
// spills them with the totals the warehouse worked out. A summary that does not
// show every group has no total row.

// summaryGroupsRead is how many groups are read of a summary, as on screen.
const (
	summaryGroupsRead    = 25_000
	maximumGroupFields   = 4
	maximumSummaryValues = 8
)

var summaryFunctions = map[string]string{"SUM": "sum", "AVERAGE": "average", "COUNT": "count", "COUNTA": "count", "MIN": "min", "MAX": "max", "MEDIAN": "median"}

// summaryGroup is what GROUPBY or PIVOTBY makes of the rows. Totals are 1 at
// the end, -1 at the start or 0 for none; a sort counts from the first row
// field, the other way round when below zero.
type summaryGroup struct {
	rows, columns, values   []string
	function                string
	headers                 bool
	rowTotals, columnTotals int
	rowSort, columnSort     int
}

// isSummaryCall says whether a formula is a grouped summary, or its first rows.
func isSummaryCall(node *reportExpr) bool {
	if node.Kind == "call" && node.Op == "TAKE" && len(node.Children) > 0 {
		node = node.Children[0]
	}
	return node.Kind == "call" && (node.Op == "GROUPBY" || node.Op == "PIVOTBY")
}

// summary reads GROUPBY or PIVOTBY, or TAKE of one, into the reader's list.
func (reader *listReader) summary(node *reportExpr) error {
	spec := reader.spec
	if node.Op == "TAKE" {
		if len(node.Children) != 2 {
			return listRefusal("gives TAKE the wrong number of values")
		}
		rows, err := reader.whole(node.Children[1], "how many rows")
		if err != nil {
			return err
		}
		if rows < 1 {
			return listRefusal("takes the first rows only, so the number is 1 or more")
		}
		spec.take, node = rows, node.Children[0]
	}
	name, args := node.Op, node.Children
	pivot := name == "PIVOTBY"
	least, most := 3, 7
	if pivot {
		least, most = 4, 10
	}
	if len(args) < least || len(args) > most {
		return listRefusal("gives %s the wrong number of values", name)
	}
	group := &summaryGroup{}
	fields := func(node *reportExpr) ([]string, error) {
		parts := []*reportExpr{node}
		if node.Kind == "call" && node.Op == "HSTACK" {
			parts = node.Children
		}
		var keys []string
		for _, part := range parts {
			found, err := reader.rangeColumns(part, false)
			if err != nil {
				return nil, err
			}
			keys = append(keys, found...)
		}
		return keys, nil
	}
	var err error
	if group.rows, err = fields(args[0]); err != nil {
		return err
	}
	at := 1
	if pivot {
		if group.columns, err = fields(args[1]); err != nil {
			return err
		}
		at = 2
	}
	if group.values, err = fields(args[at]); err != nil {
		return err
	}
	if function := args[at+1]; function.Kind == "name" {
		group.function = summaryFunctions[function.Op]
	}
	switch {
	case group.function == "":
		return listRefusal("takes SUM, AVERAGE, COUNT, COUNTA, MIN, MAX or MEDIAN as %s's function", name)
	case len(group.rows) > maximumGroupFields:
		return listRefusal("groups by more than %d columns", maximumGroupFields)
	case pivot && len(group.columns) != 1:
		return listRefusal("takes one column as PIVOTBY's column field")
	case pivot && len(group.values) != 1:
		return listRefusal("takes one column of values in PIVOTBY")
	case len(group.values) > maximumSummaryValues:
		return listRefusal("summarizes more than %d columns", maximumSummaryValues)
	case twice(append(slices.Clone(group.rows), group.columns...)):
		return listRefusal("groups by one column twice")
	case twice(group.values):
		return listRefusal("lists one column of values twice")
	}
	left := func(at int) bool { return at >= len(args) || args[at].Kind == "omitted" }
	option := func(at, fallback int, allowed func(int) bool, what string) (int, error) {
		if left(at) {
			return fallback, nil
		}
		number, err := reader.whole(args[at], what)
		if err != nil {
			return 0, err
		}
		if !reader.guessed && !allowed(number) {
			return 0, listRefusal("gives %s a value it does not take for %s", name, what)
		}
		return number, nil
	}
	depth := func(at int) (int, error) {
		return option(at, 1, func(number int) bool { return number >= -1 && number <= 1 }, "the total depth (0, 1 or -1)")
	}
	sorted := func(at int, allowed func(int) bool) (int, error) {
		return option(at, 1, func(number int) bool { return allowed(max(number, -number)) }, "the sort order")
	}
	headersAt, depthAt, sortAt, filterAt := 3, 4, 5, 6
	if pivot {
		headersAt, depthAt, sortAt, filterAt = 4, 5, 6, 9
	}
	headers, err := option(headersAt, 0, func(number int) bool { return number >= 0 && number <= 3 }, "field_headers (0 to 3)")
	if err != nil {
		return err
	}
	group.headers = headers >= 2
	if group.rowTotals, err = depth(depthAt); err != nil {
		return err
	}
	if group.rowSort, err = sorted(sortAt, func(at int) bool {
		if pivot {
			return at == 1 || at == len(group.rows)+1
		}
		return at == 1 || at > len(group.rows) && at <= len(group.rows)+len(group.values)
	}); err != nil {
		return err
	}
	group.columnSort = 1
	if pivot {
		if group.columnTotals, err = depth(7); err != nil {
			return err
		}
		if group.columnSort, err = sorted(8, func(at int) bool { return at == 1 }); err != nil {
			return err
		}
	}
	// A placeholder stood for an option not yet worked out.
	if reader.guessed {
		group.rowSort, group.columnSort = 1, 1
	}
	if !left(filterAt) {
		if spec.groups, err = reader.conditions(args[filterAt]); err != nil {
			return err
		}
	}
	spec.columns = append(append(slices.Clone(group.rows), group.columns...), group.values...)
	spec.group = group
	return nil
}

func twice(keys []string) bool {
	for at, key := range keys {
		if slices.Contains(keys[at+1:], key) {
			return true
		}
	}
	return false
}

type summaryLine = map[string]any

type summaryPart struct {
	Columns   []model.Column `json:"columns"`
	Rows      []summaryLine  `json:"rows"`
	Truncated bool           `json:"truncated"`
}

func (part summaryPart) typeOf(key string) string {
	for _, column := range part.Columns {
		if column.Key == key {
			return column.Type
		}
	}
	return ""
}

type summaryResult struct {
	Leaf         summaryPart `json:"leaf"`
	RowTotals    summaryPart `json:"rowTotals"`
	ColumnTotals summaryPart `json:"columnTotals"`
	GrandTotal   summaryPart `json:"grandTotal"`
}

func tupleOf(line summaryLine, fields []string) string {
	values := make([]any, len(fields))
	for at, field := range fields {
		values[at] = line[field]
	}
	encoded, _ := json.Marshal(values)
	return string(encoded)
}

func foldedValue(value any) string {
	if value == nil {
		return ""
	}
	return strings.ToLower(strings.TrimSpace(textOf(value)))
}

// orderFor is the custom or calendar order of a field's labels, or nil.
func (table reportTable) orderFor(field string, lines []summaryLine) []string {
	if order, given := model.FindOrder(table.SortOrders, field); given {
		return order
	}
	if slices.Contains(table.PlainOrders, field) {
		return nil
	}
	var labels []string
	for _, line := range lines {
		if line[field] == nil {
			continue
		}
		text, ok := line[field].(string)
		if !ok {
			return nil
		}
		labels = append(labels, text)
	}
	return model.CalendarOrder(labels)
}

// inOrder puts lines, which come in the order of their labels, in the order
// asked: listed values of a custom order first, then by label, turned round
// when descending, or by a figure with blanks last.
func (table reportTable) inOrder(lines []summaryLine, fields []string, sort int, figure func(summaryLine, int) any) []summaryLine {
	orders := make([][]string, len(fields))
	custom := false
	for level, field := range fields {
		orders[level] = table.orderFor(field, lines)
		custom = custom || len(orders[level]) > 0
	}
	sorted := slices.Clone(lines)
	if custom {
		firsts := map[string]int{}
		for at, line := range lines {
			for level := range fields {
				key := tupleOf(line, fields[:level+1])
				if _, known := firsts[key]; !known {
					firsts[key] = at
				}
			}
		}
		slices.SortStableFunc(sorted, func(left, right summaryLine) int {
			for level, field := range fields {
				one, two := tupleOf(left, fields[:level+1]), tupleOf(right, fields[:level+1])
				if one == two {
					continue
				}
				if order := orders[level]; len(order) > 0 {
					if placed := cmp.Compare(model.OrderRank(order, foldedValue(left[field]), false), model.OrderRank(order, foldedValue(right[field]), false)); placed != 0 {
						return placed
					}
				}
				return cmp.Compare(firsts[one], firsts[two])
			}
			return 0
		})
	}
	column := max(sort, -sort) - 1
	if column >= len(fields) && figure != nil {
		// Text is ordered by the language's rules, as the screen orders it.
		words := collate.New(language.AmericanEnglish)
		way := 1
		if sort < 0 {
			way = -1
		}
		slices.SortStableFunc(sorted, func(left, right summaryLine) int {
			one, two := figure(left, column), figure(right, column)
			blank := func(value any) bool { return value == nil || value == "" }
			switch {
			case blank(one) || blank(two):
				return cmp.Compare(boolRank(blank(one)), boolRank(blank(two)))
			}
			a, first := looseNumber(textOf(one))
			b, second := looseNumber(textOf(two))
			if first && second {
				return way * cmp.Compare(a, b)
			}
			return way * words.CompareString(foldedValue(one), foldedValue(two))
		})
		return sorted
	}
	if sort >= 0 {
		return sorted
	}
	// Largest label first; the rows within one keep their order.
	var keys []string
	groups := map[string][]summaryLine{}
	for _, line := range sorted {
		key := tupleOf(line, fields[:1])
		if _, known := groups[key]; !known {
			keys = append(keys, key)
		}
		groups[key] = append(groups[key], line)
	}
	out := sorted[:0]
	for at := len(keys) - 1; at >= 0; at-- {
		out = append(out, groups[keys[at]]...)
	}
	return out
}

func boolRank(value bool) int {
	if value {
		return 1
	}
	return 0
}

// summaryRefused is a summary that cannot be ordered or laid out from what was
// read: #CALC!, as on screen, rather than a guess.
var summaryRefused = reportError("#CALC!")

// summarize reads a grouped summary of a table and lays it out as a list.
func (run *reportRun) summarize(listed *listSpec) (listRead, any) {
	group, table := listed.group, listed.table
	// Its groups are not those a pivot that hides small groups chose what to
	// hide over, so their figures could give a hidden one away.
	if table.hideLimit() > 0 {
		return listRead{}, run.hide(table)
	}
	spec := model.PivotSpec{Source: table.Source, Filters: listed.filters(), CalculatedColumns: table.CalculatedColumns, Rows: slices.Clone(group.rows), Columns: slices.Clone(group.columns), Limit: summaryGroupsRead}
	for _, column := range group.values {
		spec.Measures = append(spec.Measures, model.AggregateMeasure{Column: column, Function: group.function})
	}
	if err := model.ValidatePivotSpec(&spec); err != nil {
		return listRead{}, reportError("#VALUE!")
	}
	if _, err := run.columnTypes(table); err != nil {
		run.failed = err
		return listRead{}, reportError("#REF!")
	}
	if run.readPivot == nil {
		run.failed = reportLimit("this data cannot be pivoted on the server")
		return listRead{}, reportError("#REF!")
	}
	answer, _, err := run.readPivot(run.ctx, spec, reportPivot{Sheet: table.Sheet, noLevels: true})
	if err != nil {
		run.failed = err
		return listRead{}, reportError("#REF!")
	}
	run.noteQuery(answer.Leaf.QueryID)
	// The values as the browser receives them.
	var result summaryResult
	encoded, err := json.Marshal(answer)
	if err == nil {
		err = json.Unmarshal(encoded, &result)
	}
	if err != nil {
		run.failed = err
		return listRead{}, reportError("#REF!")
	}
	read, bad := layOutSummary(table, group, spec, result, run.labels[strings.ToLower(table.Sheet)], listed.take)
	if bad != nil {
		return listRead{}, bad
	}
	for _, row := range read.rows {
		if !run.visit(len(row)) {
			return listRead{}, reportError("#REF!")
		}
		for at := range row {
			row[at] = pageValue(row[at], read.columns[at].Type)
		}
	}
	return read, nil
}

func layOutSummary(table reportTable, group *summaryGroup, spec model.PivotSpec, result summaryResult, labels map[string]string, take int) (listRead, any) {
	fields, across := spec.Rows, spec.Columns
	pivot := len(across) > 0
	keys := make([]string, len(spec.Measures))
	for at, measure := range spec.Measures {
		keys[at] = model.AggregateColumnKey(measure)
	}
	labelOf := func(key string) string { return firstNonEmpty(labels[key], key) }
	lines := result.Leaf
	if pivot {
		lines = result.RowTotals
	}
	valueType := func(key string) string {
		if group.function == "count" {
			return "number"
		}
		return firstNonEmpty(result.GrandTotal.typeOf(key), result.RowTotals.typeOf(key), "number")
	}
	var read listRead
	for _, field := range fields {
		read.columns = append(read.columns, model.Column{Key: field, Type: lines.typeOf(field)})
	}
	if len(lines.Rows) == 0 {
		return read, nil
	}
	reordered := func() bool {
		return group.rowSort != 1 || slices.ContainsFunc(fields, func(field string) bool { return len(table.orderFor(field, lines.Rows)) > 0 })
	}
	if lines.Truncated && reordered() {
		return read, summaryRefused
	}
	var grand summaryLine
	if len(result.GrandTotal.Rows) > 0 {
		grand = result.GrandTotal.Rows[0]
	}
	var headings [][]any
	var cellsOf func(summaryLine) []any
	var totals []any
	if !pivot {
		for at, column := range group.values {
			read.columns = append(read.columns, model.Column{Key: keys[at], Label: labelOf(column), Type: valueType(keys[at])})
		}
		cellsOf = func(line summaryLine) []any {
			out := make([]any, len(keys))
			for at, key := range keys {
				out[at] = line[key]
			}
			return out
		}
		totals = cellsOf(grand)
		if group.headers {
			var heading []any
			for _, field := range fields {
				heading = append(heading, labelOf(field))
			}
			for _, column := range group.values {
				heading = append(heading, labelOf(column))
			}
			headings = [][]any{heading}
		}
	} else {
		field, key := across[0], keys[0]
		room := maximumListColumns - len(fields)
		if group.columnTotals != 0 {
			room--
		}
		if result.ColumnTotals.Truncated || len(result.ColumnTotals.Rows) > room {
			return read, summaryRefused
		}
		found := table.inOrder(result.ColumnTotals.Rows, across, group.columnSort, nil)
		every := append(slices.Clone(fields), field)
		cells := map[string]any{}
		for _, line := range result.Leaf.Rows {
			cells[tupleOf(line, every)] = line[key]
		}
		// The total column, at the start or the end.
		withTotal := func(own []any, total any) []any {
			switch {
			case group.columnTotals < 0:
				return append([]any{total}, own...)
			case group.columnTotals > 0:
				return append(own, total)
			}
			return own
		}
		cellsOf = func(line summaryLine) []any {
			own := make([]any, len(found))
			for at, column := range found {
				asked := summaryLine{field: column[field]}
				for _, each := range fields {
					asked[each] = line[each]
				}
				own[at] = cells[tupleOf(asked, every)]
			}
			return withTotal(own, line[key])
		}
		titles, columnTotals := make([]any, len(found)), make([]any, len(found))
		for at, column := range found {
			titles[at], columnTotals[at] = column[field], column[key]
		}
		var heading []any
		for _, each := range fields {
			if group.headers {
				heading = append(heading, labelOf(each))
			} else {
				heading = append(heading, "")
			}
		}
		headings = [][]any{append(heading, withTotal(titles, "Total")...)}
		totals = withTotal(columnTotals, grand[key])
		for range totals {
			read.columns = append(read.columns, model.Column{Type: valueType(key)})
		}
	}
	figure := func(line summaryLine, column int) any {
		if pivot {
			return line[keys[0]]
		}
		return line[keys[column-len(fields)]]
	}
	sorted := table.inOrder(lines.Rows, fields, group.rowSort, figure)
	shown := sorted[:min(len(sorted), maximumListRows)]
	// A cut read of the cells ends part way through a row: that row and those
	// after it are not shown.
	if pivot && result.Leaf.Truncated {
		if reordered() {
			return read, summaryRefused
		}
		if len(result.Leaf.Rows) > 0 {
			last := tupleOf(result.Leaf.Rows[len(result.Leaf.Rows)-1], fields)
			if at := slices.IndexFunc(shown, func(line summaryLine) bool { return tupleOf(line, fields) == last }); at >= 0 {
				shown = shown[:at]
			}
		}
	}
	read.more = lines.Truncated || len(shown) < len(sorted)
	var body [][]any
	for _, line := range shown {
		var row []any
		for _, field := range fields {
			row = append(row, line[field])
		}
		body = append(body, append(row, cellsOf(line)...))
	}
	// No total is put under a list that does not show every row it is of.
	if group.rowTotals != 0 && !read.more {
		row := make([]any, len(fields))
		row[0] = "Total"
		row = append(row, totals...)
		if group.rowTotals < 0 {
			body = append([][]any{row}, body...)
		} else {
			body = append(body, row)
		}
	}
	read.rows = append(headings, body...)
	if take > 0 {
		if take < len(read.rows) {
			read.more = false
		}
		read.rows = read.rows[:min(take, len(read.rows))]
	}
	return read, nil
}
