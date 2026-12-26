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

// wholeColumnArguments are the whole-column functions, with the fewest and
// most arguments each takes.
var wholeColumnArguments = map[string][2]int{
	"RANK": {1, 3}, "PERCENTRANK": {1, 2}, "MEDIAN": {1, 1}, "PERCENTILE": {2, 2},
	"QUARTILE": {2, 2}, "SUM": {1, 1}, "AVERAGE": {1, 1}, "COUNT": {1, 1},
	"NTILE": {2, 2},
}

// maximumBuckets bounds NTILE's number of groups.
const maximumBuckets = 1000

// dottedNames are the dotted names a spreadsheet also takes, by the function
// each stands for.
var dottedNames = map[string]string{
	"RANK.EQ": "RANK", "PERCENTRANK.INC": "PERCENTRANK", "PERCENTILE.INC": "PERCENTILE",
	"QUARTILE.INC": "QUARTILE",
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
}

// Key tells whole-column calls apart: two calls with the same key give the same
// column. Column names are compared without case, as references are.
func (call WholeColumn) Key() string {
	groups := make([]string, len(call.Groups))
	for index, group := range call.Groups {
		groups[index] = strings.ToLower(strings.TrimSpace(group))
	}
	return strings.Join([]string{call.Function, strings.ToLower(strings.TrimSpace(call.Column)), call.Order, strconv.FormatFloat(call.Fraction, 'g', -1, 64), strconv.Itoa(call.Buckets), strings.Join(groups, "\x1f")}, "\x1e")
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
		return WholeColumn{}, fmt.Errorf("%s expects %d to %d arguments, such as %s", name, limits[0], limits[1], example)
	}
	first := node.Children[0]
	if first.Kind != "reference" {
		return WholeColumn{}, fmt.Errorf("%s in a calculated column reads a column of the table, such as %s", name, example)
	}
	call := WholeColumn{Function: name, Column: first.Value, Groups: append([]string(nil), groups...)}
	rest := node.Children[1:]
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
	default:
		return name + "([Pay])"
	}
}
