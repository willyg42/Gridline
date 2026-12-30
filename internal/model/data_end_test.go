package model

import (
	"testing"
	"time"
)

// firstrun (round 28): a weekly report called September the latest complete
// month without saying the data stopped two months before.
func TestWhereAPivotsDataEndsIsKnownOnlyWhenNoFilterCutIt(t *testing.T) {
	today := time.Date(2026, 12, 27, 7, 0, 0, 0, time.UTC)
	span := DateSpan{Column: "business_date", First: "2025-10-28", Last: "2026-10-27"}
	periods := WholePeriodsOf([]string{"region", "business_date@month"}, []DateSpan{span})
	date := func(operator, value, to string) Filter {
		return Filter{Column: "BUSINESS_DATE", Operator: operator, Value: value, ValueTo: to}
	}
	for name, test := range map[string]struct {
		filters  []Filter
		search   string
		known    bool
		filtered bool
	}{
		"no filter":                      {nil, "", true, false},
		"from a day on":                  {[]Filter{date("on_or_after", "2026-08-01", "")}, "", true, false},
		"a span past the end":            {[]Filter{date("last_n_months", "4", "")}, "", true, false},
		"fixed dates before the end":     {[]Filter{date("between", "2026-08-01", "2026-09-30")}, "", false, false},
		"fixed dates up to the last day": {[]Filter{date("between", "2026-08-01", "2026-10-27")}, "", false, false},
		"fixed dates past the end":       {[]Filter{date("between", "2026-08-01", "2026-11-30")}, "", true, false},
		"a filter with no last day":      {[]Filter{date("on_weekday", "1", "")}, "", false, false},
		"another field":                  {[]Filter{{Column: "region", Operator: "equals", Value: "West"}}, "", true, true},
		"a search":                       {nil, "west", true, true},
	} {
		end := DataEndOf(periods, test.filters, test.search, today)
		if (end != nil) != test.known {
			t.Errorf("%s: %+v", name, end)
			continue
		}
		if end != nil && (end.Day != "2026-10-27" || end.Period != "month" || end.Filtered != test.filtered) {
			t.Errorf("%s: %+v", name, *end)
		}
	}
	if end := DataEndOf(WholePeriods{}, nil, "", today); end != nil {
		t.Errorf("no dates read: %+v", *end)
	}
	monthly := WholePeriodsOf([]string{"month@month"}, []DateSpan{{Column: "month", First: "2025-01-01", Last: "2026-10-01", MonthStarts: true}})
	if end := DataEndOf(monthly, nil, "", today); end == nil || end.Day != "2026-10-31" || !end.Monthly {
		t.Errorf("a monthly figure covers its month: %+v", end)
	}
}

func TestDataIsLateOnceAWholePeriodIsMissing(t *testing.T) {
	for _, test := range []struct {
		day, period, on string
		want            int
	}{
		{"2026-10-27", "month", "2026-12-27", 61},
		{"2026-10-27", "month", "2026-11-30", 0},
		{"2026-10-27", "month", "2026-12-01", 35},
		{"2026-12-24", "week", "2026-12-27", 0},
		{"2026-12-10", "week", "2026-12-27", 17},
		{"2026-10-27", "quarter", "2026-12-27", 0},
		{"not a day", "month", "2026-12-27", 0},
	} {
		on, _ := time.Parse(isoDay, test.on)
		if got := (DataEnd{Day: test.day, Period: test.period}).Late(on); got != test.want {
			t.Errorf("%s by %s on %s: %d days late, want %d", test.day, test.period, test.on, got, test.want)
		}
	}
}
