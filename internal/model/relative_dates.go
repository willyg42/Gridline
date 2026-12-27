package model

import (
	"errors"
	"fmt"
	"strconv"
	"time"
)

// Relative date filters need no value: each covers a span of whole days
// counted from today, such as last month or the year so far. Weeks start on
// Monday. The Snowflake provider writes the same spans in SQL from the
// warehouse's current date; providers that read rows themselves use
// RelativeDateSpan.
var relativeDateOperators = map[string]bool{
	"today": true, "yesterday": true,
	"this_week": true, "last_week": true,
	"this_month": true, "last_month": true,
	"this_quarter": true, "last_quarter": true,
	"this_year": true, "last_year": true,
	"year_to_date": true,
}

// IsRelativeDateOperator says whether a date filter operator is a span counted
// from today.
func IsRelativeDateOperator(operator string) bool {
	return relativeDateOperators[operator]
}

// RelativeDateSpan is the first and last day (both included) that a relative
// date operator covers on the given day; ok is false for any other operator.
func RelativeDateSpan(operator string, today time.Time) (first, last time.Time, ok bool) {
	day := time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, today.Location())
	week := day.AddDate(0, 0, -((int(day.Weekday()) + 6) % 7))
	month := time.Date(day.Year(), day.Month(), 1, 0, 0, 0, 0, day.Location())
	quarter := time.Date(day.Year(), time.Month((int(day.Month())-1)/3*3+1), 1, 0, 0, 0, 0, day.Location())
	year := time.Date(day.Year(), time.January, 1, 0, 0, 0, 0, day.Location())
	dayBefore := func(start time.Time) time.Time { return start.AddDate(0, 0, -1) }
	switch operator {
	case "today":
		return day, day, true
	case "yesterday":
		return dayBefore(day), dayBefore(day), true
	case "this_week":
		return week, week.AddDate(0, 0, 6), true
	case "last_week":
		return week.AddDate(0, 0, -7), dayBefore(week), true
	case "this_month":
		return month, dayBefore(month.AddDate(0, 1, 0)), true
	case "last_month":
		return month.AddDate(0, -1, 0), dayBefore(month), true
	case "this_quarter":
		return quarter, dayBefore(quarter.AddDate(0, 3, 0)), true
	case "last_quarter":
		return quarter.AddDate(0, -3, 0), dayBefore(quarter), true
	case "this_year":
		return year, dayBefore(year.AddDate(1, 0, 0)), true
	case "last_year":
		return year.AddDate(-1, 0, 0), dayBefore(year), true
	case "year_to_date":
		return year, day, true
	}
	return time.Time{}, time.Time{}, false
}

// rollingDateUnits are the relative conditions that take a count: the last N
// days, weeks or months. Each names its unit and the largest count accepted.
var rollingDateUnits = map[string]struct {
	unit string
	most int
}{
	"last_n_days":   {"day", 3650},
	"last_n_weeks":  {"week", 520},
	"last_n_months": {"month", 120},
}

// IsRollingDateOperator says whether a date filter operator is a span of N
// days, weeks or months counted back from today.
func IsRollingDateOperator(operator string) bool {
	_, ok := rollingDateUnits[operator]
	return ok
}

// RollingDateCount reads a rolling condition's count, or says what it takes.
func RollingDateCount(operator, value string) (int, error) {
	rolling, ok := rollingDateUnits[operator]
	if !ok {
		return 0, errors.New("not a rolling date condition")
	}
	count, err := strconv.Atoi(value)
	if err != nil || count < 1 || count > rolling.most {
		return 0, fmt.Errorf("last N %ss must be between 1 and %d", rolling.unit, rolling.most)
	}
	return count, nil
}

// RollingDateSpan is the first and last day (both included) of the last N
// days, weeks or months on the given day. Weeks and months are the whole ones
// before the current one, as last week and last month are; days end with
// today, which counts as one of them.
func RollingDateSpan(operator string, count int, today time.Time) (first, last time.Time, ok bool) {
	day := time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, today.Location())
	switch operator {
	case "last_n_days":
		return day.AddDate(0, 0, 1-count), day, true
	case "last_n_weeks":
		first, last, _ = RelativeDateSpan("last_week", day)
		return first.AddDate(0, 0, -7*(count-1)), last, true
	case "last_n_months":
		first, last, _ = RelativeDateSpan("last_month", day)
		return first.AddDate(0, 1-count, 0), last, true
	}
	return time.Time{}, time.Time{}, false
}

// RollingDateText words a rolling condition for a file's record or a label:
// "in the last 30 days", "in the last 2 whole months".
func RollingDateText(operator, value string) string {
	rolling := rollingDateUnits[operator]
	if value == "" {
		value = "N"
	}
	text := "in the last " + value + " "
	if rolling.unit != "day" {
		text += "whole "
	}
	text += rolling.unit
	if value != "1" {
		text += "s"
	}
	return text
}
