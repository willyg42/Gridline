package model

import "time"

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
