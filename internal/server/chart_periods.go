package server

import (
	"slices"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// filteredPeriods names the period a chart covers by the filters on the one
// date they choose, for a pivot that does not itself run over that date: "Sep
// 2026", "Aug 2026 and Sep 2026" or "Sep 1 – Sep 15, 2026". It is empty when
// there is none, no last day to name, or the date is restricted. As on screen
// (filteredPeriods in web/app/chart-view.js).
func filteredPeriods(ticket model.ExportTicket, today time.Time) string {
	if ticket.Pivot == nil {
		return ""
	}
	filters := slices.Concat(ticket.Pivot.Filters, ticket.Pivot.PivotFilters)
	var names []string
	var first model.Filter
	for _, filter := range filters {
		from, to, ok := filteredDays(filter, today)
		if !ok {
			continue
		}
		if len(names) > 0 && !strings.EqualFold(filter.Column, first.Column) {
			return ""
		}
		if len(names) == 0 {
			first = filter
		}
		names = append(names, daysName(from, to))
	}
	if len(names) == 0 || len(names) > 3 || restrictionsOf(ticket).withheld(first.Column) {
		return ""
	}
	for _, field := range slices.Concat(ticket.Pivot.Rows, ticket.Pivot.Columns) {
		if column, _ := model.SplitDimension(field); strings.EqualFold(column, first.Column) {
			return ""
		}
	}
	// Several are one choice only as the whole of one "or" group (months ticked).
	group, together, alike := model.NormalizedFilterGroup(first), 0, 0
	for _, filter := range filters {
		if model.NormalizedFilterGroup(filter) != group {
			continue
		}
		together++
		if _, _, ok := filteredDays(filter, today); ok {
			alike++
		}
	}
	either := model.NormalizedFilterGroupLogic(first) == "or" && together > 1
	if (len(names) > 1 && !either) || (either && (together != len(names) || alike != together)) {
		return ""
	}
	if len(names) == 3 {
		return names[0] + ", " + names[1] + " and " + names[2]
	}
	return strings.Join(names, " and ")
}

// filteredDays are the first and last day a condition keeps, when it says both.
func filteredDays(filter model.Filter, today time.Time) (first, last time.Time, ok bool) {
	if first, last, ok = model.RelativeDateSpan(filter.Operator, today); ok {
		return first, last, true
	}
	if count, err := model.RollingDateCount(filter.Operator, filter.Value); err == nil {
		return model.RollingDateSpan(filter.Operator, count, today)
	}
	from, to := filter.Value, filter.ValueTo
	switch filter.Operator {
	case "equals":
		to = from
	case "between":
	default:
		return first, last, false
	}
	first, okFirst := filterDay(from)
	last, okLast := filterDay(to)
	return first, last, okFirst && okLast
}

func filterDay(value string) (time.Time, bool) {
	if len(value) < len(time.DateOnly) {
		return time.Time{}, false
	}
	day, err := time.Parse(time.DateOnly, value[:len(time.DateOnly)])
	return day, err == nil
}

// daysName is a run of days as a reader names it: a year, a month or months
// when it is whole ones, else its first and last day.
func daysName(first, last time.Time) string {
	if first.Day() != 1 || last.AddDate(0, 0, 1).Day() != 1 {
		switch {
		case first.Equal(last):
			return last.Format("Jan 2, 2006")
		case first.Year() == last.Year():
			return first.Format("Jan 2") + " – " + last.Format("Jan 2, 2006")
		}
		return first.Format("Jan 2, 2006") + " – " + last.Format("Jan 2, 2006")
	}
	if first.Year() == last.Year() && first.Month() == time.January && last.Month() == time.December {
		return first.Format("2006")
	}
	from, to := first.Format("Jan 2006"), last.Format("Jan 2006")
	switch (last.Year()-first.Year())*12 + int(last.Month()-first.Month()) {
	case 0:
		return from
	case 1:
		return from + " and " + to
	}
	return from + " – " + to
}
