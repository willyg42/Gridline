package model

import (
	"errors"
	"fmt"
	"strings"
)

// A custom sort order lists a column's values in the order they are to sort,
// such as Low, Mid, High. Values compare without regard to case or to spaces
// around them. Values that are not listed sort after the listed ones, in the
// normal order, whichever way the column is sorted.

// ValueOrder is the custom order of one column.
type ValueOrder struct {
	Column string   `json:"column"`
	Values []string `json:"values"`
}

const (
	// MaximumSortOrders is how many columns' orders one request may carry.
	MaximumSortOrders = 8
	// MaximumOrderValues is how many values one order may list.
	MaximumOrderValues = 100
	maximumOrderValue  = 200
)

var weekdayNames = []string{"Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"}

var monthNamesLong = []string{"January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"}

// OrderValue is a value as custom orders compare it.
func OrderValue(value string) string { return strings.ToLower(strings.TrimSpace(value)) }

// ValidateSortOrders checks the orders of a request. An order of no values says
// the column is to sort as usual even where its values are recognised (weekday
// and month names); it is dropped unless keepPlain.
func ValidateSortOrders(orders []ValueOrder, keepPlain bool) ([]ValueOrder, error) {
	if len(orders) > MaximumSortOrders {
		return nil, fmt.Errorf("custom sort orders are supported for at most %d columns", MaximumSortOrders)
	}
	var kept []ValueOrder
	columns := map[string]bool{}
	for _, order := range orders {
		column := strings.TrimSpace(order.Column)
		if column == "" {
			return nil, errors.New("each custom sort order needs a column")
		}
		if columns[strings.ToLower(column)] {
			return nil, fmt.Errorf("column %q has two custom sort orders", column)
		}
		columns[strings.ToLower(column)] = true
		if len(order.Values) > MaximumOrderValues {
			return nil, fmt.Errorf("a custom sort order lists at most %d values", MaximumOrderValues)
		}
		seen := map[string]bool{}
		values := make([]string, 0, len(order.Values))
		for _, value := range order.Values {
			compared := OrderValue(value)
			if compared == "" || len(value) > maximumOrderValue {
				return nil, fmt.Errorf("custom sort order values are 1 to %d characters", maximumOrderValue)
			}
			if !seen[compared] {
				seen[compared] = true
				values = append(values, strings.TrimSpace(value))
			}
		}
		if len(values) > 0 || keepPlain {
			kept = append(kept, ValueOrder{Column: column, Values: values})
		}
	}
	return kept, nil
}

// FindOrder is the custom order given for a column, and whether one was.
func FindOrder(orders []ValueOrder, column string) ([]string, bool) {
	for _, order := range orders {
		if strings.EqualFold(order.Column, column) {
			return order.Values, true
		}
	}
	return nil, false
}

// OrderRank is where a value stands under an order, smallest first: listed
// values in the order listed (the other way round when descending), and every
// other value after them.
func OrderRank(order []string, value string, descending bool) int {
	compared := OrderValue(value)
	for index, listed := range order {
		if OrderValue(listed) == compared {
			if descending {
				return len(order) - 1 - index
			}
			return index
		}
	}
	return len(order)
}

// CalendarOrder is the order of the days of the week or months of the year,
// when every value that is not blank is one of their names or three-letter
// forms (and there are at least two of them); nil otherwise.
func CalendarOrder(values []string) []string {
	for _, names := range [][]string{weekdayNames, monthNamesLong} {
		full, short := 0, 0
		seen := map[string]bool{}
		matches := true
		for _, value := range values {
			compared := OrderValue(value)
			if compared == "" {
				continue
			}
			found := false
			for _, name := range names {
				lower := strings.ToLower(name)
				if compared == lower {
					// "May" reads the same either way, so it says neither.
					if len(lower) > 3 {
						full++
					}
					found = true
				} else if compared == lower[:3] {
					short++
					found = true
				}
				if found {
					break
				}
			}
			if !found {
				matches = false
				break
			}
			seen[compared] = true
		}
		if !matches || len(seen) < 2 {
			continue
		}
		// "May" is both forms; the others say which the column uses.
		if short > full {
			forms := make([]string, len(names))
			for index, name := range names {
				forms[index] = name[:3]
			}
			return forms
		}
		return append([]string(nil), names...)
	}
	return nil
}
