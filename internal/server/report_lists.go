package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// The list formulas of a report sheet (web/app/list-formula.js and
// list-spill.js): UNIQUE, SORT, SORTBY, FILTER, TAKE and CHOOSECOLS over whole
// columns of a table's worksheet. A run reads each list with a structured page
// query, spills it into the cells below and to the right as the screen does,
// and totals a list named in SUM, COUNTA and the like over every row of it.

const (
	// A list shows as many rows and columns as it does on screen.
	maximumListRows    = 1000
	maximumListColumns = 20
	maximumListFilters = 24
	maximumListSorts   = 4
	listReadRows       = 500
	maximumListReads   = 8
	// A sheet's lists spill at most this far past what may be typed.
	maximumSpillRows    = maximumReportRows + maximumListRows
	maximumSpillColumns = maximumReportColumns + maximumListColumns
	// maximumReportLists bounds the lists one sheet holds.
	maximumReportLists = 10
)

var listFunctions = map[string]bool{"UNIQUE": true, "SORT": true, "SORTBY": true, "FILTER": true, "TAKE": true, "CHOOSECOLS": true}

var listStart = regexp.MustCompile(`(?i)^\s*=\s*(UNIQUE|SORT|SORTBY|FILTER|TAKE|CHOOSECOLS|GROUPBY|PIVOTBY)\s*\(`)

func isListCall(node *reportExpr) bool { return node.Kind == "call" && listFunctions[node.Op] }

type listCondition struct {
	column, operator string
	value            any
}

// listSpec is what a list formula asks of its table.
type listSpec struct {
	table   reportTable
	columns []string
	unique  bool
	// groups are conditions that must all hold, each holding when any does.
	groups     [][]listCondition
	sorts      []model.SortKey
	take       int
	ifEmpty    any
	hasIfEmpty bool
	// group is what a grouped summary makes of the rows.
	group *summaryGroup
}

// filterColumns are the columns a list's conditions read.
func (spec *listSpec) filterColumns() []string {
	var out []string
	for _, group := range spec.groups {
		for _, condition := range group {
			out = appendNew(out, []string{condition.column})
		}
	}
	return out
}

// read are every column a list reads.
func (spec *listSpec) read() []string {
	out := appendNew(nil, spec.columns)
	out = appendNew(out, spec.filterColumns())
	for _, sort := range spec.sorts {
		out = appendNew(out, []string{sort.Column})
	}
	return out
}

// listReader reads a list formula's tree. value works out what the formula
// writes, such as a cell of the sheet, and is nil while only the shape is
// checked; types are the table's column types, by key, when known.
type listReader struct {
	plan  *sheetPlan
	span  []string
	value func(*reportExpr) any
	types func(reportTable) (map[string]string, error)
	spec  *listSpec
	// questions and reads are the run's budget while the shape is checked: a
	// value the formula writes may ask for totals of its own.
	questions, reads *int
	// guessed says a placeholder stood for a value not yet worked out, so
	// what depends on it is not checked.
	guessed bool
}

func listRefusal(format string, arguments ...any) error {
	return fmt.Errorf(format, arguments...)
}

// rangeColumns are a whole-column range's column keys, of one table for the
// whole list.
func (reader *listReader) rangeColumns(node *reportExpr, single bool) ([]string, error) {
	if node.Kind != "ref" || !node.Ref.hasSheet || !node.Ref.Whole {
		return nil, listRefusal("needs the list function to be over whole columns of a table's worksheet, such as Orders!C:C")
	}
	ref := node.Ref
	table, known := reader.plan.tables[strings.ToLower(ref.Sheet)]
	if !known {
		return nil, listRefusal("reads %s: a list comes from a table worksheet's whole columns", ref.written)
	}
	if reader.spec.table.Sheet != "" && !strings.EqualFold(reader.spec.table.Sheet, table.Sheet) {
		return nil, listRefusal("reads columns of two worksheets; a list comes from one table")
	}
	reader.spec.table = table
	width := ref.ToColumn - ref.FromColumn + 1
	if single && width != 1 {
		return nil, listRefusal("takes one whole column here, not %s", ref.written)
	}
	if width > maximumListColumns {
		return nil, listRefusal("lists %d columns, and a list shows %d at most", width, maximumListColumns)
	}
	var keys []string
	if width > 1 && len(reader.span) > 0 {
		keys = slices.Clone(reader.span)
	} else {
		if ref.ToColumn >= len(table.Columns) {
			return nil, listRefusal("reads %s, but %s shows no column %s", ref.written, table.Sheet, columnName(ref.ToColumn))
		}
		keys = slices.Clone(table.Columns[ref.FromColumn : ref.ToColumn+1])
	}
	if reader.plan.strict {
		restrictions := table.restrictions()
		for _, key := range keys {
			if reached := restrictions.reached(key); len(reached) > 0 {
				return nil, listRefusal("reads %s, which uses a restricted column (%s)", ref.written, strings.Join(reached, ", "))
			}
		}
	}
	return keys, nil
}

// scalar is a value the list formula writes; while checking, placeholder.
func (reader *listReader) scalar(node *reportExpr, placeholder any) (any, error) {
	if reader.value == nil {
		switch {
		case node.Kind == "number":
			return node.Number, nil
		case node.Kind == "text":
			return node.Text, nil
		case node.Kind == "unary" && node.Op == "-" && node.Children[0].Kind == "number":
			return -node.Children[0].Number, nil
		}
		reader.guessed = true
		return placeholder, reader.plan.check(node, false, reader.questions, reader.reads)
	}
	value := reader.value(node)
	switch typed := value.(type) {
	case reportRestricted:
		return nil, listWithheld{typed}
	case reportError:
		return nil, listFailed(typed)
	case reportBlank:
		return "", nil
	}
	return value, nil
}

// listWithheld and listFailed carry a value a list formula writes that takes
// the whole formula's place.
type listWithheld struct{ reportRestricted }

func (listWithheld) Error() string { return "is withheld" }

type listFailed reportError

func (failed listFailed) Error() string { return string(failed) }

func (reader *listReader) whole(node *reportExpr, what string) (int, error) {
	value, err := reader.scalar(node, 1.0)
	if err != nil {
		return 0, err
	}
	number, bad := numberOf(value)
	if bad != nil || number != math.Trunc(number) || math.Abs(number) > 1e12 {
		return 0, listRefusal("needs a whole number for %s", what)
	}
	return int(number), nil
}

func (reader *listReader) order(node *reportExpr) (string, error) {
	if node == nil {
		return "asc", nil
	}
	value, err := reader.scalar(node, 1.0)
	if err != nil {
		return "", err
	}
	number, bad := numberOf(value)
	if bad != nil || number != 1 && number != -1 {
		return "", listRefusal("takes 1 (smallest first) or -1 (largest first) as the order")
	}
	if number == 1 {
		return "asc", nil
	}
	return "desc", nil
}

var listOperators = map[string]map[string]string{
	"number": {"=": "equals", "<>": "not_equals", ">": "greater_than", ">=": "greater_than_or_equal", "<": "less_than", "<=": "less_than_or_equal"},
	"date":   {"=": "equals", "<>": "not_equals", ">": "after", ">=": "on_or_after", "<": "before", "<=": "on_or_before"},
	"text":   {"=": "equals", "<>": "not_equals"},
}

var plainDate = regexp.MustCompile(`^\d{4}-\d\d-\d\d$`)

func (reader *listReader) filter(column, operator string, value any) (listCondition, error) {
	text := ""
	switch typed := value.(type) {
	case bool:
		text = strings.ToUpper(textOf(typed))
	default:
		text = textOf(typed)
	}
	if text == "" && (operator == "=" || operator == "<>") {
		blank := "is_blank"
		if operator == "<>" {
			blank = "is_not_blank"
		}
		return listCondition{column: column, operator: blank}, nil
	}
	kind := ""
	if reader.types != nil {
		types, err := reader.types(reader.spec.table)
		if err != nil {
			return listCondition{}, err
		}
		switch types[column] {
		case "number", "currency", "percent":
			kind = "number"
		case "date":
			kind = "date"
		case "":
		default:
			kind = "text"
		}
	}
	if kind == "" {
		switch {
		case isFloat(value):
			kind = "number"
		case plainDate.MatchString(text):
			kind = "date"
		default:
			kind = "text"
		}
	}
	// While only the shape is checked, the kind of the column is not known.
	if reader.value == nil {
		kind = "number"
		text = "1"
	}
	found := listOperators[kind][operator]
	if found == "" {
		return listCondition{}, listRefusal("compares a text column with %s, which only numbers and dates take", operator)
	}
	if kind == "number" {
		if _, ok := looseNumber(text); !ok || strings.TrimSpace(text) == "" {
			return listCondition{}, listRefusal("compares a number column with %q, which is not a number", text)
		}
	}
	return listCondition{column: column, operator: found, value: text}, nil
}

func isFloat(value any) bool { _, ok := value.(float64); return ok }

// conditions are the rows FILTER keeps: a product is "and", a sum "or".
func (reader *listReader) conditions(node *reportExpr) ([][]listCondition, error) {
	if node.Kind == "binary" && (node.Op == "*" || node.Op == "+") {
		left, err := reader.conditions(node.Children[0])
		if err != nil {
			return nil, err
		}
		right, err := reader.conditions(node.Children[1])
		if err != nil {
			return nil, err
		}
		var groups [][]listCondition
		if node.Op == "*" {
			groups = append(left, right...)
		} else {
			for _, one := range left {
				for _, other := range right {
					groups = append(groups, append(slices.Clone(one), other...))
					if len(groups) > maximumListFilters {
						return nil, listRefusal("has more conditions than the %d a list takes", maximumListFilters)
					}
				}
			}
		}
		total := 0
		for _, group := range groups {
			total += len(group)
		}
		if total > maximumListFilters {
			return nil, listRefusal("has more conditions than the %d a list takes", maximumListFilters)
		}
		return groups, nil
	}
	if node.Kind != "binary" || listOperators["number"][node.Op] == "" {
		return nil, listRefusal("needs a condition such as Orders!E:E>1000")
	}
	keys, err := reader.rangeColumns(node.Children[0], true)
	if err != nil {
		return nil, err
	}
	value, err := reader.scalar(node.Children[1], 1.0)
	if err != nil {
		return nil, err
	}
	condition, err := reader.filter(keys[0], node.Op, value)
	if err != nil {
		return nil, err
	}
	return [][]listCondition{{condition}}, nil
}

func (reader *listReader) walk(node *reportExpr) error {
	spec := reader.spec
	if node.Kind == "ref" {
		keys, err := reader.rangeColumns(node, false)
		spec.columns = keys
		return err
	}
	if !isListCall(node) {
		return listRefusal("needs the list function to be the whole formula, over whole columns of a table's worksheet")
	}
	name, args := node.Op, node.Children
	count := func(least, most int) error {
		if len(args) < least || len(args) > most {
			return listRefusal("gives %s the wrong number of values", name)
		}
		return reader.walk(args[0])
	}
	argument := func(at int) *reportExpr {
		if at < len(args) {
			return args[at]
		}
		return nil
	}
	switch name {
	case "UNIQUE":
		if err := count(1, 1); err != nil {
			return err
		}
		if spec.unique || spec.take != 0 {
			return listRefusal("takes UNIQUE of a list already made unique or cut short")
		}
		spec.unique = true
	case "SORT":
		if err := count(1, 3); err != nil {
			return err
		}
		if spec.take != 0 {
			return listRefusal("sorts a list already cut by TAKE; sort first: TAKE(SORT(...), 10)")
		}
		at := 1
		if len(args) > 1 {
			var err error
			if at, err = reader.whole(args[1], "the column to sort by"); err != nil {
				return err
			}
		}
		if reader.guessed && (at < 1 || at > len(spec.columns)) {
			at = 1
		}
		if at < 1 || at > len(spec.columns) {
			return listRefusal("sorts by a column the list has not")
		}
		direction, err := reader.order(argument(2))
		if err != nil {
			return err
		}
		spec.sorts = append([]model.SortKey{{Column: spec.columns[at-1], Direction: direction}}, spec.sorts...)
	case "SORTBY":
		if len(args) < 2 {
			return listRefusal("gives SORTBY no column to sort by")
		}
		if err := reader.walk(args[0]); err != nil {
			return err
		}
		if spec.take != 0 {
			return listRefusal("sorts a list already cut by TAKE; sort first")
		}
		var sorts []model.SortKey
		for at := 1; at < len(args); at += 2 {
			keys, err := reader.rangeColumns(args[at], true)
			if err != nil {
				return err
			}
			direction, err := reader.order(argument(at + 1))
			if err != nil {
				return err
			}
			sorts = append(sorts, model.SortKey{Column: keys[0], Direction: direction})
		}
		spec.sorts = append(sorts, spec.sorts...)
	case "FILTER":
		if err := count(2, 3); err != nil {
			return err
		}
		if spec.unique || len(spec.sorts) > 0 || spec.take != 0 || len(spec.groups) > 0 {
			return listRefusal("filters a list that is already made unique, sorted, filtered or cut; put FILTER inside: SORT(UNIQUE(FILTER(...)))")
		}
		groups, err := reader.conditions(args[1])
		if err != nil {
			return err
		}
		spec.groups = groups
		if len(args) == 3 {
			value, err := reader.scalar(args[2], "")
			if err != nil {
				return err
			}
			spec.ifEmpty, spec.hasIfEmpty = value, true
		}
	case "TAKE":
		if err := count(2, 2); err != nil {
			return err
		}
		rows, err := reader.whole(args[1], "how many rows")
		if err != nil {
			return err
		}
		if rows < 1 {
			return listRefusal("takes the first rows only, so the number is 1 or more")
		}
		if spec.take == 0 || rows < spec.take {
			spec.take = rows
		}
	default:
		if err := count(2, maximumListColumns+1); err != nil {
			return err
		}
		if spec.unique || spec.take != 0 {
			return listRefusal("chooses columns of a list already made unique or cut; choose them first")
		}
		var chosen []string
		for _, child := range args[1:] {
			number, err := reader.whole(child, "a column to choose")
			if err != nil {
				return err
			}
			at := number - 1
			if number < 0 {
				at = len(spec.columns) + number
			}
			if at < 0 || at >= len(spec.columns) {
				return listRefusal("chooses a column the list has not")
			}
			if reader.guessed && slices.Contains(chosen, spec.columns[at]) {
				continue
			}
			chosen = append(chosen, spec.columns[at])
		}
		spec.columns = chosen
	}
	return nil
}

// buildList reads a list formula's tree, finishing its sorts as the screen does.
func (reader *listReader) build(node *reportExpr) (*listSpec, error) {
	reader.spec = &listSpec{}
	if isSummaryCall(node) {
		return reader.spec, reader.summary(node)
	}
	if err := reader.walk(node); err != nil {
		return nil, err
	}
	spec := reader.spec
	for index, key := range spec.columns {
		if slices.Index(spec.columns, key) != index {
			return nil, listRefusal("lists one column twice")
		}
	}
	var sorts []model.SortKey
	for _, sort := range spec.sorts {
		if !slices.ContainsFunc(sorts, func(each model.SortKey) bool { return each.Column == sort.Column }) {
			sorts = append(sorts, sort)
		}
	}
	if spec.unique {
		for _, sort := range sorts {
			if !slices.Contains(spec.columns, sort.Column) {
				return nil, listRefusal("sorts unique rows by a column that is not in the list")
			}
		}
		for _, column := range spec.columns {
			if len(sorts) < maximumListSorts && !slices.ContainsFunc(sorts, func(each model.SortKey) bool { return each.Column == column }) {
				sorts = append(sorts, model.SortKey{Column: column, Direction: "asc"})
			}
		}
	}
	if len(sorts) > maximumListSorts {
		return nil, listRefusal("sorts by more than %d columns", maximumListSorts)
	}
	spec.sorts = sorts
	return spec, nil
}

// filters are a list's conditions as a query takes them.
func (spec *listSpec) filters() []model.Filter {
	var out []model.Filter
	for at, group := range spec.groups {
		for _, condition := range group {
			filter := model.Filter{Column: condition.column, Operator: condition.operator, Value: condition.value.(string), Group: fmt.Sprintf("list-%d", at+1)}
			if len(group) > 1 {
				filter.GroupLogic = "or"
			}
			out = append(out, filter)
		}
	}
	return out
}

// query is the structured page query of a list (never SQL): every row of its
// table, narrowed, made unique and ordered as the formula says. Unless the
// formula sorts, rows come in the order the table's sheet shows.
func (spec *listSpec) query() (model.QuerySpec, error) {
	table := spec.table
	query := model.QuerySpec{Source: table.Source, Columns: spec.columns, CalculatedColumns: table.CalculatedColumns, Unique: spec.unique, Limit: listReadRows}
	if spec.take > 0 {
		query.Limit = max(25, min(listReadRows, spec.take))
	}
	query.Filters = spec.filters()
	sorts := spec.sorts
	if len(sorts) == 0 {
		restrictions := table.restrictions()
		if table.Sort != "" && table.Sort != model.UniqueRowsColumn && !restrictions.withheld(table.Sort) {
			sorts = append(sorts, model.SortKey{Column: table.Sort, Direction: firstNonEmpty(table.Direction, "asc")})
			for _, key := range table.ThenBy {
				if key.Column != model.UniqueRowsColumn && !restrictions.withheld(key.Column) {
					sorts = append(sorts, key)
				}
			}
		}
	}
	if len(sorts) > 0 {
		query.Sort, query.Direction, query.ThenBy = sorts[0].Column, sorts[0].Direction, sorts[1:]
		query.SortOrders = table.sortOrdersOf(sorts)
	}
	err := model.ValidateQuerySpec(&query)
	return query, err
}

// labelsOnly says whether a list shows only the headings a pivot would: each
// different row of text and dates once, narrowed by nothing and ordered by
// those labels alone. A list that repeats them would tell how many rows each
// has, and one that is not unique comes in its sheet's order, which may be that
// of a figure. Unique rows of more columns than can be sorted by would tie.
func (spec *listSpec) labelsOnly(types map[string]string) bool {
	if !spec.unique || len(spec.columns) > maximumListSorts || len(spec.groups) > 0 {
		return false
	}
	read := slices.Clone(spec.columns)
	for _, sort := range spec.sorts {
		read = append(read, sort.Column)
	}
	for _, key := range read {
		if !slices.Contains([]string{"text", "status", "date", "datetime", "boolean"}, types[key]) {
			return false
		}
	}
	return true
}

// listRead is what a list's page reads gave.
type listRead struct {
	columns []model.Column
	rows    [][]any
	// more says the table has further rows the list does not show, short that a
	// read stopped before the rows asked for.
	more, short bool
}

// pageValue is a page's value as the browser receives it.
func pageValue(value any, columnType string) any {
	switch typed := value.(type) {
	case nil:
		return ""
	case string:
		if model.NumberColumnType(columnType) && strings.TrimSpace(typed) != "" {
			if number, ok := looseNumber(typed); ok {
				return number
			}
		}
		return typed
	case bool, float64:
		return typed
	case time.Time:
		encoded, err := json.Marshal(typed)
		if err != nil {
			return ""
		}
		return strings.Trim(string(encoded), `"`)
	}
	if number, ok := numericValue(value); ok {
		return number
	}
	return fmt.Sprint(value)
}

var errNoTable = errors.New("this data cannot be listed on the server")
