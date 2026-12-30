package formula

import (
	"fmt"
	"strconv"
	"strings"
)

// Whole-column functions read a column of the whole table, as a formula in a
// spreadsheet's table reads a column by its name: =[Pay] / SUM([Pay]) is each
// row's share of the total, and RANK([Pay]) its rank among every row. They
// ignore the sheet's search and filters, as a spreadsheet's formula counts
// rows a filter hides. WITHIN(formula, [Department], …) works them out within
// each department (or each combination of several columns) instead.
// SUMIF, COUNTIF and AVERAGEIF add up only the rows whose column meets a
// criterion, as a spreadsheet's do: SUMIF([Status], "Active", [Pay]).

// wholeColumnArguments are the whole-column functions, with the fewest and
// most arguments each takes.
var wholeColumnArguments = map[string][2]int{
	"RANK": {1, 3}, "PERCENTRANK": {1, 2}, "MEDIAN": {1, 1}, "PERCENTILE": {2, 2},
	"QUARTILE": {2, 2}, "SUM": {1, 1}, "AVERAGE": {1, 1}, "COUNT": {1, 1},
	"NTILE": {2, 2}, "SUMIF": {2, 3}, "COUNTIF": {2, 2}, "AVERAGEIF": {2, 3},
	"COUNTIFS": {2, 2 * maximumConditions},
}

// maximumConditions bounds the conditions of COUNTIFS.
const maximumConditions = 5

// maximumBuckets bounds NTILE's number of groups.
const maximumBuckets = 1000

// otherNames are the other names a spreadsheet also takes, by the function
// each stands for.
var otherNames = map[string]string{
	"RANK.EQ": "RANK", "PERCENTRANK.INC": "PERCENTRANK", "PERCENTILE.INC": "PERCENTILE",
	"QUARTILE.INC": "QUARTILE", "REGEXTEST": "REGEXMATCH",
}

// maximumWithinColumns bounds the columns WITHIN groups by.
const maximumWithinColumns = 4

// IsWholeColumn says whether a function reads a whole column.
func IsWholeColumn(name string) bool {
	_, found := wholeColumnArguments[name]
	return found
}

// WholeColumn is one whole-column function call: the function, the column it
// reads, and how. Order is "desc" (largest first) or "asc" for RANK; Fraction
// is PERCENTILE's k and QUARTILE's quarter as a fraction (0.25 for 1).
// Buckets is NTILE's number of groups. Groups are the WITHIN columns around
// it, if any.
type WholeColumn struct {
	Function string
	Column   string
	Order    string
	Fraction float64
	Buckets  int
	Groups   []string
	Criteria *Criteria
	// And are the further conditions a counted row meets too, as COUNTIFS has.
	And []Criteria
}

// Criteria is a SUMIF, COUNTIF or AVERAGEIF condition: rows whose Column
// compares to a value. Op is "=", "<>", ">", ">=", "<" or "<=". A number
// ("100", ">=40") compares as a number; anything else as text, without case,
// as a spreadsheet does; "" is a blank cell, and "<>" one that is not blank.
type Criteria struct {
	Column  string
	Op      string
	Text    string
	Number  float64
	Numeric bool
}

func (criteria *Criteria) key() string {
	if criteria == nil {
		return ""
	}
	return strings.Join([]string{strings.ToLower(strings.TrimSpace(criteria.Column)), criteria.Op, strings.ToLower(criteria.Text), strconv.FormatBool(criteria.Numeric)}, "\x1f")
}

// Blank is whether the criterion is about blank cells: "" or "<>".
func (criteria Criteria) Blank() bool {
	return !criteria.Numeric && criteria.Text == "" && (criteria.Op == "=" || criteria.Op == "<>")
}

// Match says whether a cell's value meets the criterion, as the warehouse's
// condition does (see the provider's SQL).
func (criteria Criteria) Match(value any) bool {
	text := ""
	if value != nil {
		text = strings.TrimSpace(fmt.Sprint(value))
	}
	if criteria.Blank() {
		return (text == "") == (criteria.Op == "=")
	}
	if criteria.Numeric {
		number, ok := criteriaNumber(value)
		if !ok {
			return criteria.Op == "<>"
		}
		return compareCriteria(criteria.Op, compareNumbers(number, criteria.Number))
	}
	if value == nil {
		return criteria.Op == "<>"
	}
	return compareCriteria(criteria.Op, strings.Compare(strings.ToLower(text), strings.ToLower(criteria.Text)))
}

func criteriaNumber(value any) (float64, bool) {
	switch typed := value.(type) {
	case float64:
		return typed, true
	case float32:
		return float64(typed), true
	case int:
		return float64(typed), true
	case int64:
		return float64(typed), true
	case nil:
		return 0, false
	}
	number, err := strconv.ParseFloat(strings.TrimSpace(fmt.Sprint(value)), 64)
	return number, err == nil
}

func compareNumbers(left, right float64) int {
	switch {
	case left < right:
		return -1
	case left > right:
		return 1
	}
	return 0
}

func compareCriteria(op string, order int) bool {
	switch op {
	case "<>":
		return order != 0
	case ">":
		return order > 0
	case ">=":
		return order >= 0
	case "<":
		return order < 0
	case "<=":
		return order <= 0
	}
	return order == 0
}

// readCriteria reads a criterion as a spreadsheet writes it: a number, or
// text with an optional comparison in front (">=40", "<>Closed").
func readCriteria(column string, node *Node) (*Criteria, error) {
	if number, err := literalNumber(node); err == nil {
		return &Criteria{Column: column, Op: "=", Number: number, Numeric: true}, nil
	}
	if node.Kind != "string" {
		return nil, fmt.Errorf("the criterion is a value in quotes or a number, such as SUMIF([Status], \"Active\", [Pay]) or COUNTIF([Pay], \">=50000\")")
	}
	text := node.Value
	op := "="
	for _, prefix := range []string{">=", "<=", "<>", ">", "<", "="} {
		if strings.HasPrefix(text, prefix) {
			op, text = prefix, text[len(prefix):]
			break
		}
	}
	if number, err := strconv.ParseFloat(strings.TrimSpace(text), 64); err == nil && strings.TrimSpace(text) != "" {
		return &Criteria{Column: column, Op: op, Number: number, Numeric: true}, nil
	}
	if strings.ContainsAny(text, "*?~") {
		return nil, fmt.Errorf("a criterion here matches a whole value; * and ? are not wildcards in it")
	}
	return &Criteria{Column: column, Op: op, Text: text}, nil
}

// Key tells whole-column calls apart: two calls with the same key give the same
// column. Column names are compared without case, as references are.
func (call WholeColumn) Key() string {
	groups := make([]string, len(call.Groups))
	for index, group := range call.Groups {
		groups[index] = strings.ToLower(strings.TrimSpace(group))
	}
	and := make([]string, len(call.And))
	for index := range call.And {
		and[index] = call.And[index].key()
	}
	return strings.Join([]string{call.Function, strings.ToLower(strings.TrimSpace(call.Column)), call.Order, strconv.FormatFloat(call.Fraction, 'g', -1, 64), strconv.Itoa(call.Buckets), call.Criteria.key(), strings.Join(and, "\x1d"), strings.Join(groups, "\x1f")}, "\x1e")
}

// UsesWholeColumns says whether a formula has a whole-column function or WITHIN.
func UsesWholeColumns(node *Node) bool {
	if node == nil {
		return false
	}
	if node.Kind == "function" && (node.Value == "WITHIN" || IsWholeColumn(node.Value)) {
		return true
	}
	for _, child := range node.Children {
		if UsesWholeColumns(child) {
			return true
		}
	}
	return false
}

// ReplaceWholeColumns replaces each whole-column call in a formula, and each
// WITHIN around some, with the node replace gives for it: the whole column as
// worked out once for the table.
func ReplaceWholeColumns(node *Node, replace func(WholeColumn) (*Node, error)) (*Node, error) {
	return replaceWholeColumns(node, nil, false, replace)
}

func replaceWholeColumns(node *Node, groups []string, within bool, replace func(WholeColumn) (*Node, error)) (*Node, error) {
	if node == nil {
		return nil, nil
	}
	if node.Kind == "function" && node.Value == "WITHIN" {
		if within {
			return nil, fmt.Errorf("WITHIN cannot be inside another WITHIN; name every column in one, such as WITHIN(RANK([Pay]), [Department], [Level])")
		}
		if len(node.Children) < 2 || len(node.Children) > maximumWithinColumns+1 {
			return nil, fmt.Errorf("WITHIN takes a formula and up to %d columns, such as WITHIN(RANK([Pay]), [Department])", maximumWithinColumns)
		}
		names := make([]string, 0, len(node.Children)-1)
		for _, child := range node.Children[1:] {
			if child.Kind != "reference" {
				return nil, fmt.Errorf("WITHIN groups by columns, such as WITHIN(RANK([Pay]), [Department])")
			}
			names = append(names, child.Value)
		}
		if !UsesWholeColumns(node.Children[0]) {
			return nil, fmt.Errorf("WITHIN works out a whole-column function by group, such as WITHIN(SUM([Pay]), [Department])")
		}
		return replaceWholeColumns(node.Children[0], names, true, replace)
	}
	if node.Kind == "function" && IsWholeColumn(node.Value) {
		call, err := readWholeColumn(node, groups)
		if err != nil {
			return nil, err
		}
		return replace(call)
	}
	if len(node.Children) == 0 {
		return node, nil
	}
	copied := *node
	copied.Children = make([]*Node, len(node.Children))
	for index, child := range node.Children {
		replaced, err := replaceWholeColumns(child, groups, within, replace)
		if err != nil {
			return nil, err
		}
		copied.Children[index] = replaced
	}
	return &copied, nil
}

// readWholeColumn checks a whole-column call's arguments: a column first, then
// RANK's optional range (the same column, as a spreadsheet writes it) and
// order, or PERCENTILE's and QUARTILE's number.
func readWholeColumn(node *Node, groups []string) (WholeColumn, error) {
	name := node.Value
	limits := wholeColumnArguments[name]
	example := wholeColumnExample(name)
	if len(node.Children) < limits[0] || len(node.Children) > limits[1] {
		return WholeColumn{}, fmt.Errorf("%s expects %s, such as %s", name, argumentRange(limits), example)
	}
	first, rest := node.Children[0], node.Children[1:]
	// NTILE(4, [Pay]), the number of groups first as SQL writes it, is the
	// same as NTILE([Pay], 4).
	if name == "NTILE" && len(rest) == 1 && first.Kind != "reference" && rest[0].Kind == "reference" {
		first, rest = rest[0], []*Node{first}
	}
	if first.Kind != "reference" {
		return WholeColumn{}, fmt.Errorf("%s in a calculated column reads a column of the table, such as %s", name, example)
	}
	call := WholeColumn{Function: name, Column: first.Value, Groups: append([]string(nil), groups...)}
	if name == "COUNTIFS" {
		return countIfs(call, node.Children)
	}
	if name == "SUMIF" || name == "COUNTIF" || name == "AVERAGEIF" {
		// SUMIF([Department], [Department], [Pay]) is each row's own
		// department's total: the same as WITHIN(SUM([Pay]), [Department]).
		if rest[0].Kind == "reference" {
			return ownGroupColumn(call, rest)
		}
		criteria, err := readCriteria(first.Value, rest[0])
		if err != nil {
			return WholeColumn{}, err
		}
		call.Criteria = criteria
		if len(rest) == 2 {
			if rest[1].Kind != "reference" {
				return WholeColumn{}, fmt.Errorf("%s adds up a column of the table, such as %s", name, example)
			}
			call.Column = rest[1].Value
		}
		return call, nil
	}
	switch name {
	case "RANK", "PERCENTRANK":
		// RANK([Pay], [Pay]) and PERCENTRANK([Pay], [Pay]) name the range as a
		// spreadsheet does; it is the column itself.
		if len(rest) > 0 && rest[0].Kind == "reference" {
			if !strings.EqualFold(strings.TrimSpace(rest[0].Value), strings.TrimSpace(first.Value)) {
				return WholeColumn{}, fmt.Errorf("%s ranks a column among its own values. To rank within each %s, use WITHIN(%s([%s]), [%s])", name, strings.TrimSpace(rest[0].Value), name, strings.TrimSpace(first.Value), strings.TrimSpace(rest[0].Value))
			}
			rest = rest[1:]
		}
		if name == "PERCENTRANK" {
			if len(rest) > 0 {
				return WholeColumn{}, fmt.Errorf("PERCENTRANK takes a column, such as %s", example)
			}
			break
		}
		call.Order = "desc"
		if len(rest) > 1 {
			return WholeColumn{}, fmt.Errorf("RANK takes a column and an order, such as RANK([Pay], 1) for smallest first")
		}
		if len(rest) == 1 {
			order, err := literalNumber(rest[0])
			if err != nil || (order != 0 && order != 1) {
				return WholeColumn{}, fmt.Errorf("RANK's order is 0 for largest first or 1 for smallest first")
			}
			if order == 1 {
				call.Order = "asc"
			}
		}
	case "PERCENTILE":
		fraction, err := literalNumber(rest[0])
		if err != nil || fraction < 0 || fraction > 1 {
			return WholeColumn{}, fmt.Errorf("PERCENTILE's k is a number from 0 to 1, such as PERCENTILE([Pay], 0.9)")
		}
		call.Fraction = fraction
	case "QUARTILE":
		quarter, err := literalNumber(rest[0])
		if err != nil || quarter != float64(int(quarter)) || quarter < 0 || quarter > 4 {
			return WholeColumn{}, fmt.Errorf("QUARTILE's quart is 0 to 4, such as QUARTILE([Pay], 1)")
		}
		call.Fraction = quarter / 4
	case "NTILE":
		// NTILE([Pay], 4) puts each row in one of 4 groups of about the same
		// number of rows, 1 holding the smallest values: quartiles, or with 10
		// deciles.
		buckets, err := literalNumber(rest[0])
		if err != nil || buckets != float64(int(buckets)) || buckets < 1 || buckets > maximumBuckets {
			return WholeColumn{}, fmt.Errorf("NTILE's groups are a whole number from 1 to %d, such as NTILE([Pay], 4) for quartiles", maximumBuckets)
		}
		call.Buckets = int(buckets)
	}
	return call, nil
}

// ownGroupColumn reads a SUMIF, COUNTIF or AVERAGEIF whose criterion is the
// row's own value of the column it tests as that figure within the column.
func ownGroupColumn(call WholeColumn, rest []*Node) (WholeColumn, error) {
	name, tested, own := call.Function, strings.TrimSpace(call.Column), strings.TrimSpace(rest[0].Value)
	function := map[string]string{"SUMIF": "SUM", "COUNTIF": "COUNT", "AVERAGEIF": "AVERAGE"}[name]
	if !strings.EqualFold(tested, own) {
		return WholeColumn{}, fmt.Errorf("%s's criterion is a value, such as %s, or the column it tests for each row's own value, such as %s([%s], [%s]...)", name, wholeColumnExample(name), name, tested, tested)
	}
	if len(call.Groups) >= maximumWithinColumns {
		return WholeColumn{}, fmt.Errorf("WITHIN takes a formula and up to %d columns, counting the one %s tests", maximumWithinColumns, name)
	}
	if len(rest) == 2 {
		if rest[1].Kind != "reference" {
			return WholeColumn{}, fmt.Errorf("%s adds up a column of the table, such as %s", name, wholeColumnExample(name))
		}
		call.Column = rest[1].Value
	}
	call.Function, call.Groups = function, append(call.Groups, tested)
	return call, nil
}

// countIfs reads COUNTIFS as a COUNTIF: a pair naming its column twice counts
// within the rows of each row's own value, as WITHIN does, and every other
// pair is a condition the counted rows meet. A row whose own value is blank
// counts 0, as in a spreadsheet.
func countIfs(call WholeColumn, args []*Node) (WholeColumn, error) {
	const example = `COUNTIFS([Department], [Department], [Status], "Active")`
	if len(args)%2 != 0 {
		return WholeColumn{}, fmt.Errorf("COUNTIFS takes pairs of a column and a criterion, such as %s", example)
	}
	call.Function = "COUNTIF"
	var conditions []Criteria
	for index := 0; index < len(args); index += 2 {
		tested, criterion := args[index], args[index+1]
		if tested.Kind != "reference" {
			return WholeColumn{}, fmt.Errorf("COUNTIFS in a calculated column reads a column of the table, such as %s", example)
		}
		if criterion.Kind == "reference" {
			if !strings.EqualFold(strings.TrimSpace(tested.Value), strings.TrimSpace(criterion.Value)) {
				return WholeColumn{}, fmt.Errorf("COUNTIFS's criterion is a value, or the column it tests for each row's own value, such as %s", example)
			}
			if len(call.Groups) >= maximumWithinColumns {
				return WholeColumn{}, fmt.Errorf("COUNTIFS counts within up to %d columns, counting those of a WITHIN around it", maximumWithinColumns)
			}
			call.Groups = append(call.Groups, tested.Value)
			conditions = append(conditions, Criteria{Column: tested.Value, Op: "<>"})
			continue
		}
		condition, err := readCriteria(tested.Value, criterion)
		if err != nil {
			return WholeColumn{}, err
		}
		conditions = append(conditions, *condition)
	}
	call.Column = args[0].Value
	call.Criteria, call.And = &conditions[0], conditions[1:]
	return call, nil
}

// literalNumber is a number written in the formula, negative ones included.
func literalNumber(node *Node) (float64, error) {
	if node.Kind == "unary" && node.Value == "-" && len(node.Children) == 1 {
		value, err := literalNumber(node.Children[0])
		return -value, err
	}
	if node.Kind != "number" {
		return 0, fmt.Errorf("not a number")
	}
	return strconv.ParseFloat(node.Value, 64)
}

func wholeColumnExample(name string) string {
	switch name {
	case "RANK":
		return "RANK([Pay])"
	case "PERCENTRANK":
		return "PERCENTRANK([Pay])"
	case "PERCENTILE":
		return "PERCENTILE([Pay], 0.9)"
	case "QUARTILE":
		return "QUARTILE([Pay], 1)"
	case "NTILE":
		return "NTILE([Pay], 4)"
	case "SUMIF":
		return "SUMIF([Status], \"Active\", [Pay])"
	case "COUNTIF":
		return "COUNTIF([Status], \"Active\")"
	case "COUNTIFS":
		return "COUNTIFS([Department], [Department], [Status], \"Active\")"
	case "AVERAGEIF":
		return "AVERAGEIF([Status], \"Active\", [Pay])"
	default:
		return name + "([Pay])"
	}
}
