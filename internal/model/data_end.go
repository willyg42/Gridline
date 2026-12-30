package model

import (
	"slices"
	"strings"
	"time"
)

// DataEnd is the last day the data of a date field has, as YYYY-MM-DD, and
// the period (week, month, quarter or year) a pivot groups it by.
type DataEnd struct {
	Day    string
	Period string
	// Monthly says the figures are monthly (every date the first of a month),
	// so they end with a month, and Day is its last day.
	Monthly bool
	// Filtered says other filters or a search narrowed the rows read, so the
	// day is the last of those rows, not of the table's.
	Filtered bool
}

// datesAnywhere are the date filters that set no last day.
var datesAnywhere = []string{"after", "on_or_after", "is_not_blank"}

// DataEndOf reads where the data ends from the dates a pivot's rows cover,
// worked out under `filters`. A date filter that ends on or before the last
// day found may be what cut the data there, so then nothing is known: nil.
func DataEndOf(periods WholePeriods, filters []Filter, search string, today time.Time) *DataEnd {
	if len(periods.Kept) == 0 {
		return nil
	}
	kept := periods.Kept[0]
	last, err := time.Parse(isoDay, kept.DataLast)
	if err != nil {
		return nil
	}
	if kept.Monthly {
		// The last figure stands for its whole month.
		last = periodEnd(periodStart(last, "month"), "month")
	}
	end := &DataEnd{Day: last.Format(isoDay), Period: kept.Period, Monthly: kept.Monthly, Filtered: search != ""}
	for _, filter := range filters {
		if !strings.EqualFold(filter.Column, kept.Column) {
			end.Filtered = true
			continue
		}
		if slices.Contains(datesAnywhere, filter.Operator) {
			continue
		}
		if asked := lastDayAsked(filter, today); asked <= end.Day {
			return nil
		}
	}
	return end
}

// lastDayAsked is the last day a date filter keeps, or "" when it names none.
func lastDayAsked(filter Filter, today time.Time) string {
	_, last, ok := RelativeDateSpan(filter.Operator, today)
	if count, err := RollingDateCount(filter.Operator, filter.Value); err == nil {
		_, last, ok = RollingDateSpan(filter.Operator, count, today)
	}
	if ok {
		return last.Format(isoDay)
	}
	switch filter.Operator {
	case "between":
		return prefix10(filter.ValueTo)
	case "on_or_before":
		return prefix10(filter.Value)
	}
	return ""
}

// Late is how many days before `day` the data ends, when that leaves out at
// least one whole period before it (November, for a report by month sent in
// December); 0 when the data reaches into the last whole period.
func (end DataEnd) Late(day time.Time) int {
	last, err := time.Parse(isoDay, end.Day)
	if err != nil {
		return 0
	}
	today := time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, time.UTC)
	missed := periodEnd(periodStart(last, end.Period), end.Period).AddDate(0, 0, 1)
	if !periodEnd(missed, end.Period).Before(today) {
		return 0
	}
	return int(today.Sub(last).Hours() / 24)
}
