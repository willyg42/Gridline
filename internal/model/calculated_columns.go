package model

import (
	"errors"
	"fmt"
)

const maximumCalculatedColumns = 50

// Limits on the sheet ranges a calculated column reads: a lookup table typed
// on a blank sheet, sent as values, never a query result.
const (
	maximumSheetRanges     = 8
	maximumSheetRangeCells = 1000
	maximumSheetRangeText  = 1000
)

type CalculatedColumnSpec struct {
	Key        string `json:"key"`
	Name       string `json:"name"`
	Expression string `json:"expression"`
	Type       string `json:"type"`
	// Ranges holds the values of the blank-sheet ranges the formula reads,
	// keyed by formula.RangeKey, such as "quotas!A2:A20".
	Ranges map[string][]any `json:"ranges,omitempty"`
	// FormulaLeftOut keeps the formula out of a file's record: the column is
	// built from a column the workbook restricts, such as pay, and its
	// formula would show how (its cut-offs). The browser sets it on exports.
	FormulaLeftOut bool `json:"formulaLeftOut,omitempty"`
}

// validateSheetRanges checks a calculated column's sheet ranges are small
// and hold only plain values.
func validateSheetRanges(name string, ranges map[string][]any) error {
	if len(ranges) > maximumSheetRanges {
		return fmt.Errorf("calculated column %q reads more than %d sheet ranges", name, maximumSheetRanges)
	}
	for key, values := range ranges {
		if key == "" || len(key) > 300 {
			return errors.New("calculated-column sheet ranges need a name of at most 300 characters")
		}
		if len(values) > maximumSheetRangeCells {
			return fmt.Errorf("calculated column %q reads %s, which has more than %d cells", name, key, maximumSheetRangeCells)
		}
		for _, value := range values {
			switch typed := value.(type) {
			case nil, float64, bool:
			case string:
				if len(typed) > maximumSheetRangeText {
					return fmt.Errorf("calculated column %q reads a cell of %s longer than %d characters", name, key, maximumSheetRangeText)
				}
			default:
				return fmt.Errorf("calculated column %q reads a value of %s that is not text, a number or TRUE/FALSE", name, key)
			}
		}
	}
	return nil
}
