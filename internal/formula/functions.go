package formula

import "fmt"

// argumentCounts are the functions a calculated column can use over the whole
// table, with the fewest and most arguments each takes.
var argumentCounts = map[string][2]int{
	"IF": {2, 3}, "ROUND": {1, 2}, "ABS": {1, 1}, "COALESCE": {1, 20},
	"YEAR": {1, 1}, "MONTH": {1, 1}, "DAY": {1, 1}, "UPPER": {1, 1},
	"LOWER": {1, 1}, "LEN": {1, 1}, "CONCAT": {1, 20}, "TRIM": {1, 1},
	"LEFT": {1, 2}, "RIGHT": {1, 2}, "AND": {1, 20}, "OR": {1, 20}, "NOT": {1, 1},
	"IFERROR": {2, 2}, "IFS": {2, 40}, "ISBLANK": {1, 1}, "MOD": {2, 2}, "SIGN": {1, 1},
	"FLOOR": {1, 1}, "CEILING": {1, 1}, "POWER": {2, 2}, "VALUE": {1, 1}, "QUARTER": {1, 1},
	"EOMONTH": {2, 2}, "EDATE": {2, 2}, "CONTAINS": {2, 2}, "SUBSTITUTE": {3, 3},
	"SWITCH": {3, 41}, "MIN": {1, 20}, "MAX": {1, 20}, "DATE": {3, 3}, "WEEKDAY": {1, 2},
	"DAYS": {2, 2}, "DATEDIF": {3, 3}, "FIND": {2, 3}, "TEXT": {2, 2},
	"TEXTBEFORE": {2, 5}, "TEXTAFTER": {2, 5},
	"MID": {3, 3}, "PROPER": {1, 1}, "ROUNDUP": {1, 2}, "ROUNDDOWN": {1, 2}, "INT": {1, 1},
	"ISNUMBER": {1, 1}, "CHOOSE": {2, 41}, "TODAY": {0, 0}, "NETWORKDAYS": {2, 2}, "TEXTJOIN": {3, 21},
}

// CheckArguments says whether a calculated column can use the function name
// with count arguments.
func CheckArguments(name string, count int) error {
	limits, ok := argumentCounts[name]
	if !ok {
		return fmt.Errorf("function %s is not supported in warehouse calculated columns", name)
	}
	if count < limits[0] || count > limits[1] {
		return fmt.Errorf("function %s expects %d to %d arguments", name, limits[0], limits[1])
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
