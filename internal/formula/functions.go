package formula

import (
	"fmt"
	"strconv"
	"strings"
)

// argumentCounts are the functions a calculated column can use over the whole
// table, with the fewest and most arguments each takes.
var argumentCounts = map[string][2]int{
	"IF": {2, 3}, "ROUND": {1, 2}, "ABS": {1, 1}, "COALESCE": {1, 20},
	"YEAR": {1, 1}, "MONTH": {1, 1}, "DAY": {1, 1}, "UPPER": {1, 1},
	"LOWER": {1, 1}, "LEN": {1, 1}, "CONCAT": {1, 20}, "TRIM": {1, 1},
	"LEFT": {1, 2}, "RIGHT": {1, 2}, "AND": {1, 20}, "OR": {1, 20}, "NOT": {1, 1},
	"IFERROR": {2, 2}, "IFS": {2, 40}, "ISBLANK": {1, 1}, "MOD": {2, 2}, "SIGN": {1, 1},
	"FLOOR": {1, 2}, "CEILING": {1, 2}, "POWER": {2, 2}, "VALUE": {1, 1}, "QUARTER": {1, 1},
	"EOMONTH": {2, 2}, "EDATE": {2, 2}, "CONTAINS": {2, 2}, "SUBSTITUTE": {3, 3},
	"SWITCH": {3, 41}, "MIN": {1, 20}, "MAX": {1, 20}, "DATE": {3, 3}, "WEEKDAY": {1, 2}, "WEEKNUM": {1, 2}, "ISOWEEKNUM": {1, 1},
	"DAYS": {2, 2}, "DATEDIF": {3, 3}, "FIND": {2, 3}, "TEXT": {2, 2},
	"TEXTBEFORE": {2, 5}, "TEXTAFTER": {2, 5}, "TEXTSPLIT": {2, 2}, "INDEX": {2, 2},
	"REGEXMATCH": {2, 2}, "REGEXEXTRACT": {2, 2}, "REGEXREPLACE": {3, 3},
	"MID": {3, 3}, "PROPER": {1, 1}, "ROUNDUP": {1, 2}, "ROUNDDOWN": {1, 2}, "INT": {1, 1},
	"ISNUMBER": {1, 1}, "CHOOSE": {2, 41}, "TODAY": {0, 0}, "NETWORKDAYS": {2, 2}, "TEXTJOIN": {3, 21},
	"XLOOKUP": {3, 4},
}

// LookupPairs reads XLOOKUP(value, keys, results[, if not found]) over sheet
// ranges: the keys and results bound by BindRanges, paired in order. A blank
// key is skipped, and a key seen before keeps its first result, as a lookup
// finds the first match. Keys are compared as upper-case text, so the match
// ignores case. Ranges joined with &, such as Targets!A2:A9&"|"&Targets!B2:B9,
// are joined cell by cell, so a lookup can match on two columns at once.
func LookupPairs(nodes []*Node) ([]LookupPair, error) {
	if len(nodes) < 3 {
		return nil, fmt.Errorf("XLOOKUP in a calculated column looks up in a range of a blank sheet, such as XLOOKUP([Rep], Quotas!A2:A20, Quotas!B2:B20)")
	}
	keys, keysOK, err := lookupArray(nodes[1])
	if err != nil {
		return nil, err
	}
	results, resultsOK, err := lookupArray(nodes[2])
	if err != nil {
		return nil, err
	}
	if !keysOK || !resultsOK {
		return nil, fmt.Errorf("XLOOKUP in a calculated column looks up in a range of a blank sheet, such as XLOOKUP([Rep], Quotas!A2:A20, Quotas!B2:B20)")
	}
	if len(keys) != len(results) {
		return nil, fmt.Errorf("XLOOKUP needs its two ranges to be the same size")
	}
	pairs := make([]LookupPair, 0, len(keys))
	seen := make(map[string]bool, len(keys))
	for index, key := range keys {
		text := strings.ToUpper(strings.TrimSpace(LookupText(key)))
		if text == "" || seen[text] {
			continue
		}
		seen[text] = true
		pairs = append(pairs, LookupPair{Key: text, Result: results[index]})
	}
	return pairs, nil
}

// lookupArray is a bound range's values, or ranges and fixed text joined with
// & cell by cell; ok is false for anything else, such as a [column].
func lookupArray(node *Node) ([]any, bool, error) {
	switch node.Kind {
	case "array":
		values, _ := node.Raw.([]any)
		return values, true, nil
	case "binary":
		if node.Value != "&" {
			return nil, false, nil
		}
		left, leftArray, err := lookupArray(node.Children[0])
		if err != nil {
			return nil, false, err
		}
		right, rightArray, err := lookupArray(node.Children[1])
		if err != nil {
			return nil, false, err
		}
		leftText, leftFixed := fixedText(node.Children[0])
		rightText, rightFixed := fixedText(node.Children[1])
		switch {
		case leftArray && rightArray:
			if len(left) != len(right) {
				return nil, false, fmt.Errorf("XLOOKUP needs the ranges it joins with & to be the same size")
			}
		case leftArray && rightFixed:
			right = repeated(rightText, len(left))
		case leftFixed && rightArray:
			left = repeated(leftText, len(right))
		default:
			return nil, false, nil
		}
		joined := make([]any, len(left))
		for index := range left {
			joined[index] = LookupText(left[index]) + LookupText(right[index])
		}
		return joined, true, nil
	}
	return nil, false, nil
}

// fixedText is a string or number written in the formula, as & joins it.
func fixedText(node *Node) (string, bool) {
	switch node.Kind {
	case "string":
		return node.Value, true
	case "number":
		if number, err := strconv.ParseFloat(node.Value, 64); err == nil {
			return LookupText(number), true
		}
	}
	return "", false
}

func repeated(text string, count int) []any {
	values := make([]any, count)
	for index := range values {
		values[index] = text
	}
	return values
}

// LookupPair is one key of a lookup range and the result beside it.
type LookupPair struct {
	Key    string
	Result any
}

// LookupText is a range value as the text a lookup compares: a whole number
// without a decimal point, as a cell shows it.
func LookupText(value any) string {
	switch typed := value.(type) {
	case nil:
		return ""
	case string:
		return typed
	case bool:
		if typed {
			return "TRUE"
		}
		return "FALSE"
	case float64:
		return strconv.FormatFloat(typed, 'f', -1, 64)
	}
	return fmt.Sprint(value)
}

// CheckArguments says whether a calculated column can use the function name
// with count arguments.
func CheckArguments(name string, count int) error {
	limits, ok := argumentCounts[name]
	if !ok {
		return fmt.Errorf("function %s is not supported in warehouse calculated columns", name)
	}
	if count < limits[0] || count > limits[1] {
		return fmt.Errorf("function %s expects %s", name, argumentRange(limits))
	}
	return nil
}

// argumentRange is how many arguments a function takes, in words.
func argumentRange(limits [2]int) string {
	switch {
	case limits[0] != limits[1]:
		return fmt.Sprintf("%d to %d arguments", limits[0], limits[1])
	case limits[0] == 0:
		return "no arguments"
	case limits[0] == 1:
		return "1 argument"
	}
	return fmt.Sprintf("%d arguments", limits[0])
}

// CheckStep refuses a step of FLOOR or CEILING written as 0 or less, which has
// no multiples to round to. One worked out for a row as 0 or less is blank.
func CheckStep(name string, nodes []*Node) error {
	if len(nodes) < 2 {
		return nil
	}
	if step, err := literalNumber(nodes[1]); err == nil && step <= 0 {
		return fmt.Errorf("%s's step is a number above 0, such as %s([Pay], 5000)", name, name)
	}
	return nil
}

// ResultPositions is which arguments of a branching function are its possible
// results.
func ResultPositions(name string, count int) []int {
	var positions []int
	switch name {
	case "IF":
		positions = []int{1, 2}
	case "IFERROR":
		positions = []int{0, 1}
	case "IFS":
		for index := 1; index < count; index += 2 {
			positions = append(positions, index)
		}
	case "CHOOSE":
		for index := 1; index < count; index++ {
			positions = append(positions, index)
		}
	case "SWITCH":
		for index := 2; index < count; index += 2 {
			positions = append(positions, index)
		}
		if count > 1 && (count-1)%2 == 1 {
			positions = append(positions, count-1)
		}
	}
	kept := positions[:0]
	for _, position := range positions {
		if position < count {
			kept = append(kept, position)
		}
	}
	return kept
}
