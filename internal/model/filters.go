package model

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Parsing and validation of request columns and filters.

func filterRequiresValue(operator string) bool {
	switch operator {
	case "is_blank", "is_not_blank":
		return false
	default:
		return !IsRelativeDateOperator(operator)
	}
}

func FilterUsesRange(operator string) bool {
	return operator == "between" || operator == "not_between"
}

func NormalizedFilterGroup(filter Filter) string {
	group := strings.TrimSpace(filter.Group)
	if group == "" {
		return "group-1"
	}
	return group
}

func NormalizedFilterGroupLogic(filter Filter) string {
	logic := strings.ToLower(strings.TrimSpace(filter.GroupLogic))
	if logic == "" {
		return "and"
	}
	return logic
}

func SplitFilterList(value string) []string {
	parts := strings.Split(value, ",")
	result := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			result = append(result, trimmed)
		}
	}
	return result
}

// OwnRowsGroup starts the group of a filter that keeps a compared table to the
// rows of a pivot narrowed by what that table has no column for (a search).
const OwnRowsGroup = "own-rows"

// MaximumListValues bounds an "in_list" filter.
const MaximumListValues = 500

// FilterList returns what an "in_list" filter matches: the values, and whether
// blank cells are among them.
func FilterList(filter Filter) ([]string, bool) {
	if len(filter.Values) == 0 {
		return SplitFilterList(filter.Value), false
	}
	values := make([]string, 0, len(filter.Values))
	blank := false
	for _, value := range filter.Values {
		if value == "" {
			blank = true
		} else {
			values = append(values, value)
		}
	}
	return values, blank
}

// CalendarFilterBucket is the calendar bucket a filter picks one value of
// ("on_weekday" Monday, "in_month" January, of any week or year), or "".
func CalendarFilterBucket(operator string) string {
	switch operator {
	case "on_weekday":
		return "weekday"
	case "in_month":
		return "monthofyear"
	}
	return ""
}

// columnName is what a person calls a column, for what is said to them.
func columnName(column Column) string {
	if column.Label != "" {
		return column.Label
	}
	return column.Key
}

func ValidateFilter(column Column, filter Filter) error {
	allowed := map[string]map[string]bool{
		"text":     {"equals": true, "not_equals": true, "contains": true, "not_contains": true, "starts_with": true, "ends_with": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"status":   {"equals": true, "not_equals": true, "contains": true, "not_contains": true, "starts_with": true, "ends_with": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"number":   {"equals": true, "not_equals": true, "greater_than": true, "greater_than_or_equal": true, "less_than": true, "less_than_or_equal": true, "between": true, "not_between": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"currency": {"equals": true, "not_equals": true, "greater_than": true, "greater_than_or_equal": true, "less_than": true, "less_than_or_equal": true, "between": true, "not_between": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"percent":  {"equals": true, "not_equals": true, "greater_than": true, "greater_than_or_equal": true, "less_than": true, "less_than_or_equal": true, "between": true, "not_between": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"date":     {"equals": true, "not_equals": true, "after": true, "on_or_after": true, "before": true, "on_or_before": true, "between": true, "not_between": true, "today": true, "yesterday": true, "this_week": true, "last_week": true, "this_month": true, "last_month": true, "this_quarter": true, "last_quarter": true, "this_year": true, "last_year": true, "year_to_date": true, "last_n_days": true, "last_n_weeks": true, "last_n_months": true, "on_weekday": true, "in_month": true, "is_blank": true, "is_not_blank": true},
	}
	if !allowed[column.Type][filter.Operator] {
		return fmt.Errorf("operator %q is not valid for column %q", filter.Operator, column.Key)
	}
	if !filterRequiresValue(filter.Operator) {
		return nil
	}
	if filter.Operator == "in_list" {
		values, blank := FilterList(filter)
		if (len(values) == 0 && !blank) || len(values) > MaximumListValues {
			return fmt.Errorf("in-list filters require between 1 and %d values", MaximumListValues)
		}
	}
	if IsRollingDateOperator(filter.Operator) {
		_, err := RollingDateCount(filter.Operator, filter.Value)
		return err
	}
	if bucket := CalendarFilterBucket(filter.Operator); bucket != "" {
		if _, ok := CalendarNumber(filter.Value, bucket); !ok {
			return fmt.Errorf("filter value for %q must be a %s", column.Key, map[string]string{"weekday": "day such as Monday", "monthofyear": "month such as January"}[bucket])
		}
		return nil
	}
	if column.Type == "number" || column.Type == "currency" || column.Type == "percent" {
		values := []string{filter.Value}
		if filter.Operator == "in_list" {
			values, _ = FilterList(filter)
		}
		for _, value := range values {
			if _, err := strconv.ParseFloat(value, 64); err != nil {
				return fmt.Errorf("filter value for %q must be numeric", column.Key)
			}
		}
		if FilterUsesRange(filter.Operator) {
			if _, err := strconv.ParseFloat(filter.ValueTo, 64); err != nil {
				return fmt.Errorf("second filter value for %q must be numeric", column.Key)
			}
		}
	}
	if column.Type == "date" {
		if _, err := time.Parse("2006-01-02", filter.Value); err != nil {
			return fmt.Errorf("filter value for %s must use YYYY-MM-DD", columnName(column))
		}
		if FilterUsesRange(filter.Operator) {
			if _, err := time.Parse("2006-01-02", filter.ValueTo); err != nil {
				return fmt.Errorf("second filter value for %s must use YYYY-MM-DD", columnName(column))
			}
		}
	}
	return nil
}
