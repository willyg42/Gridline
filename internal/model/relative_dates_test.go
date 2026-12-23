package model

import (
	"testing"
	"time"
)

func TestRelativeDateSpansCountWholeDaysFromToday(t *testing.T) {
	// Wednesday 13 May 2026, in the second quarter.
	today := time.Date(2026, time.May, 13, 15, 30, 0, 0, time.UTC)
	day := func(month time.Month, date int) string {
		return time.Date(2026, month, date, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
	}
	cases := map[string][2]string{
		"today":        {day(time.May, 13), day(time.May, 13)},
		"yesterday":    {day(time.May, 12), day(time.May, 12)},
		"this_week":    {day(time.May, 11), day(time.May, 17)},
		"last_week":    {day(time.May, 4), day(time.May, 10)},
		"this_month":   {day(time.May, 1), day(time.May, 31)},
		"last_month":   {day(time.April, 1), day(time.April, 30)},
		"this_quarter": {day(time.April, 1), day(time.June, 30)},
		"last_quarter": {day(time.January, 1), day(time.March, 31)},
		"this_year":    {day(time.January, 1), day(time.December, 31)},
		"last_year":    {"2025-01-01", "2025-12-31"},
		"year_to_date": {day(time.January, 1), day(time.May, 13)},
	}
	for operator, want := range cases {
		first, last, ok := RelativeDateSpan(operator, today)
		if !ok || first.Format("2006-01-02") != want[0] || last.Format("2006-01-02") != want[1] {
			t.Errorf("%s = %s..%s (%v), want %s..%s", operator, first.Format("2006-01-02"), last.Format("2006-01-02"), ok, want[0], want[1])
		}
		if !IsRelativeDateOperator(operator) || filterRequiresValue(operator) {
			t.Errorf("%s should be a relative date operator that needs no value", operator)
		}
	}
	if _, _, ok := RelativeDateSpan("last_n_days", today); ok || IsRelativeDateOperator("last_n_days") {
		t.Error("last_n_days needs a number of days, so it is not a fixed span")
	}
	// Last month in January is December of the year before; last quarter is Q4.
	january := time.Date(2026, time.January, 5, 0, 0, 0, 0, time.UTC)
	if first, last, _ := RelativeDateSpan("last_month", january); first.Format("2006-01-02") != "2025-12-01" || last.Format("2006-01-02") != "2025-12-31" {
		t.Errorf("last month in January = %s..%s", first, last)
	}
	if first, _, _ := RelativeDateSpan("last_quarter", january); first.Format("2006-01-02") != "2025-10-01" {
		t.Errorf("last quarter in January starts %s", first)
	}
}
