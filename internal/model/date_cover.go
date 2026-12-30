package model

import (
	"cmp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// DateCover is which days a pivot's own date filters keep, for a table it is
// compared with that has one figure a month (a target): a month they cut is
// read whole there and shared by the days they cover, as the pivot's own
// figures are of those days alone. The page works out the same
// (web/app/pivot-blend-cover.js).
type DateCover struct {
	// Own and Other are the date column of the pivot's table and of the
	// compared one.
	Own, Other string
	// Cut are the months ("2026-09") the filters keep only some days of, and
	// Every says that every month is cut (a filter on the day of the week).
	Cut   []string
	Every bool
	// Mixed says the filters cannot be taken apart: a date joined by OR to
	// another column. No figure of the compared table can be shared then.
	Mixed bool
	// Spread says the pivot is by week or day, which shares every month out.
	Spread bool
	// Hides says the compared table hides its small groups: no figure is then
	// worked out from a cut month and whole ones together.
	Hides  bool
	groups []coverGroup
	// dataFirst and dataLast are the first and last days the pivot's own table
	// has: the month each falls in has sales for only part of it.
	dataFirst, dataLast time.Time
}

// coverGroup is one group of the date filters, joined by AND or OR.
type coverGroup struct {
	name    string
	or      bool
	mixed   bool
	filters []coverFilter
}

type coverFilter struct {
	Filter
	first, last time.Time
	spans       bool
	number      int
}

// MonthsGroup starts the group of the filters that read whole months of a
// compared table (DateCover.Widened).
const MonthsGroup = "whole-months"

const dayText = "2006-01-02"

// DateCoverOf is the cover of a pivot's filters on the column `own`, matched
// to `other` in the compared table, on the day `today`; `has` says which
// other columns that table has, and `data` the dates the whole of the pivot's
// table has (zero when not known). The month the data starts or ends in is cut
// too: a filter with no end keeps the same rows as one that ends where the
// data does. It is nil when no month is cut.
func DateCoverOf(filters, pivotFilters []Filter, own, other string, has func(column string) bool, data DateSpan, today time.Time) *DateCover {
	cover := &DateCover{Own: own, Other: other}
	// Monthly figures are dated by the first of their month, and stand for all of it.
	if !data.MonthStarts {
		cover.dataFirst, _ = time.Parse(dayText, prefix10(data.First))
		cover.dataLast, _ = time.Parse(dayText, prefix10(data.Last))
	}
	folded, err := FoldPivotFilters(filters, nil)
	if err != nil {
		return nil
	}
	for _, filter := range pivotFilters {
		filter.Group = "pivot:" + NormalizedFilterGroup(filter)
		folded = append(folded, filter)
	}
	lacking := map[string]bool{}
	for _, filter := range folded {
		name := NormalizedFilterGroup(filter)
		at := slices.IndexFunc(cover.groups, func(group coverGroup) bool { return group.name == name })
		if at < 0 {
			at = len(cover.groups)
			cover.groups = append(cover.groups, coverGroup{name: name, or: NormalizedFilterGroupLogic(filter) == "or"})
		}
		group := &cover.groups[at]
		if !strings.EqualFold(filter.Column, own) {
			// Joined by AND, another column's filter says nothing of the days.
			group.mixed = group.mixed || group.or
			lacking[name] = lacking[name] || (group.or && has != nil && !has(filter.Column))
			continue
		}
		read, ok := readCoverFilter(filter, today)
		if !ok {
			return nil
		}
		group.filters = append(group.filters, read)
	}
	// A group with a column the other table lacks does not reach it at all.
	cover.groups = slices.DeleteFunc(cover.groups, func(group coverGroup) bool { return len(group.filters) == 0 || lacking[group.name] })
	// Joined by OR to a column that table has too, a date that cuts no month
	// narrows it as it is; one that does cannot be taken apart from it.
	cover.groups = slices.DeleteFunc(cover.groups, func(group coverGroup) bool {
		if !group.mixed {
			return false
		}
		alone := &DateCover{groups: []coverGroup{group}}
		cuts := alone.findCut()
		cover.Mixed = cover.Mixed || cuts
		return !cuts
	})
	if !cover.findCut() {
		return nil
	}
	return cover
}

// findCut notes the months the filters keep only some days of, and says
// whether there are any.
func (cover *DateCover) findCut() bool {
	var months []string
	for _, day := range []time.Time{cover.dataFirst, cover.dataLast} {
		if !day.IsZero() {
			months = append(months, day.Format("2006-01"))
		}
	}
	for _, group := range cover.groups {
		for _, filter := range group.filters {
			cover.Every = cover.Every || filter.Operator == "on_weekday"
			for _, edge := range filter.edges() {
				months = append(months, edge.Format("2006-01"))
			}
		}
	}
	slices.Sort(months)
	for _, month := range slices.Compact(months) {
		if covered, days := cover.Share(month); covered < days && cover.reads(month) {
			cover.Cut = append(cover.Cut, month)
		}
	}
	return cover.Every || len(cover.Cut) > 0
}

// readCoverFilter reads a date filter's days; ok is false for one that is not
// a date's.
func readCoverFilter(filter Filter, today time.Time) (coverFilter, bool) {
	read := coverFilter{Filter: filter}
	day := func(text string) (time.Time, bool) {
		parsed, err := time.Parse(dayText, strings.TrimSpace(text))
		return parsed, err == nil
	}
	utc := time.Date(today.Year(), today.Month(), today.Day(), 0, 0, 0, 0, time.UTC)
	switch filter.Operator {
	case "is_blank", "is_not_blank":
		return read, true
	case "on_weekday", "in_month":
		number, ok := CalendarNumber(filter.Value, CalendarFilterBucket(filter.Operator))
		read.number = number
		return read, ok
	case "equals", "not_equals", "after", "on_or_after", "before", "on_or_before":
		first, ok := day(filter.Value)
		read.first, read.last = first, first
		return read, ok
	case "between", "not_between":
		first, ok := day(filter.Value)
		last, both := day(filter.ValueTo)
		read.first, read.last = first, last
		return read, ok && both
	}
	if first, last, ok := RelativeDateSpan(filter.Operator, utc); ok {
		read.first, read.last, read.spans = first, last, true
		return read, true
	}
	count, err := strconv.Atoi(filter.Value)
	if first, last, ok := RollingDateSpan(filter.Operator, count, utc); ok && err == nil {
		read.first, read.last, read.spans = first, last, true
		return read, true
	}
	return read, false
}

// edges are the days a filter starts or ends at.
func (filter coverFilter) edges() []time.Time {
	if filter.first.IsZero() {
		return nil
	}
	return []time.Time{filter.first, filter.last}
}

func (filter coverFilter) keeps(day time.Time) bool {
	switch filter.Operator {
	case "is_blank":
		return false
	case "is_not_blank":
		return true
	case "on_weekday":
		return (int(day.Weekday())+6)%7+1 == filter.number
	case "in_month":
		return int(day.Month()) == filter.number
	case "not_equals", "not_between":
		return day.Before(filter.first) || day.After(filter.last)
	case "after":
		return day.After(filter.first)
	case "on_or_after":
		return !day.Before(filter.first)
	case "before":
		return day.Before(filter.first)
	case "on_or_before":
		return !day.After(filter.first)
	}
	return !day.Before(filter.first) && !day.After(filter.last)
}

func monthStart(day time.Time) time.Time { return day.AddDate(0, 0, 1-day.Day()) }
func monthEnd(day time.Time) time.Time   { return monthStart(day).AddDate(0, 1, -1) }

// widened is the filter that keeps every month this one keeps a day of; ok is
// false when that is all of them.
func (filter coverFilter) widened() (Filter, bool) {
	out := Filter{Operator: filter.Operator, Value: filter.Value, ValueTo: filter.ValueTo}
	between := func(operator string, first, last time.Time) Filter {
		return Filter{Operator: operator, Value: first.Format(dayText), ValueTo: last.Format(dayText)}
	}
	switch filter.Operator {
	case "is_blank", "is_not_blank", "in_month":
		return out, true
	case "on_weekday", "not_equals":
		return out, false
	case "after":
		return Filter{Operator: "on_or_after", Value: monthStart(filter.first.AddDate(0, 0, 1)).Format(dayText)}, true
	case "on_or_after":
		return Filter{Operator: "on_or_after", Value: monthStart(filter.first).Format(dayText)}, true
	case "before":
		return Filter{Operator: "on_or_before", Value: monthEnd(filter.first.AddDate(0, 0, -1)).Format(dayText)}, true
	case "on_or_before":
		return Filter{Operator: "on_or_before", Value: monthEnd(filter.first).Format(dayText)}, true
	case "not_between":
		// Only the months wholly inside the range are left out.
		first, last := monthStart(filter.first), monthEnd(filter.last)
		if !first.Equal(filter.first) {
			first = first.AddDate(0, 1, 0)
		}
		if !last.Equal(filter.last) {
			last = monthStart(filter.last).AddDate(0, 0, -1)
		}
		return between("not_between", first, last), first.Before(last)
	}
	first, last := monthStart(filter.first), monthEnd(filter.last)
	if filter.spans && first.Equal(filter.first) && last.Equal(filter.last) {
		// Whole months already (Last month): the warehouse counts them itself.
		return out, true
	}
	return between("between", first, last), true
}

// Widened are the filters that read whole months of the compared table: every
// month the pivot's own keep a day of.
func (cover *DateCover) Widened() []Filter {
	var out []Filter
	for _, group := range cover.groups {
		var filters []Filter
		all := false
		for _, filter := range group.filters {
			wide, ok := filter.widened()
			if !ok {
				// Joined by OR to every month, the others narrow nothing.
				all = all || group.or
				continue
			}
			wide.Column, wide.Group = cover.Other, MonthsGroup+":"+group.name
			wide.GroupLogic = map[bool]string{true: "or", false: "and"}[group.or]
			filters = append(filters, wide)
		}
		if !all {
			out = append(out, filters...)
		}
	}
	return out
}

// reads is whether the widened filters keep a month.
func (cover *DateCover) reads(month string) bool {
	day, err := time.Parse(dayText, month+"-01")
	if err != nil {
		return false
	}
	for _, group := range cover.groups {
		kept := !group.or
		for _, filter := range group.filters {
			wide, ok := filter.widened()
			keeps := true
			if ok {
				read, _ := readCoverFilter(wide, day)
				if wide.Operator == filter.Operator && filter.spans {
					read = filter
				}
				keeps = read.keeps(day)
			}
			if group.or {
				kept = kept || keeps
			} else {
				kept = kept && keeps
			}
		}
		if !kept {
			return false
		}
	}
	return true
}

// Covers is whether the filters keep a day, and the data has it: days past
// the end of the data in its last month (or before its start in its first)
// have no sales to compare.
func (cover *DateCover) Covers(day time.Time) bool {
	return !cover.outsideData(day) && cover.filtered(day)
}

func (cover *DateCover) outsideData(day time.Time) bool {
	first, last := cover.dataFirst, cover.dataLast
	return (!last.IsZero() && day.After(last) && !day.After(monthEnd(last))) || (!first.IsZero() && day.Before(first) && !day.Before(monthStart(first)))
}

// filtered is whether the filters keep a day.
func (cover *DateCover) filtered(day time.Time) bool {
	for _, group := range cover.groups {
		kept := !group.or
		for _, filter := range group.filters {
			if group.or {
				kept = kept || filter.keeps(day)
			} else {
				kept = kept && filter.keeps(day)
			}
		}
		if !kept {
			return false
		}
	}
	return true
}

// Share is how many days of a month ("2026-09") the filters keep, of how many.
func (cover *DateCover) Share(month string) (covered, days int) {
	first, err := time.Parse(dayText, month+"-01")
	if err != nil {
		return 0, 0
	}
	for day := first; day.Month() == first.Month(); day = day.AddDate(0, 0, 1) {
		days++
		if cover.Covers(day) {
			covered++
		}
	}
	return covered, days
}

// Holds is whether a pivot's filter is one of those the cover stands for.
func (cover *DateCover) Holds(filter Filter) bool {
	return cover != nil && !cover.Mixed && strings.EqualFold(filter.Column, cover.Own) && slices.ContainsFunc(cover.groups, func(group coverGroup) bool {
		return group.name == NormalizedFilterGroup(filter) || group.name == "pivot:"+NormalizedFilterGroup(filter)
	})
}

// Filtered says whether date filters of the pivot are part of the cover, so
// the compared table's own are replaced by those that read whole months.
func (cover *DateCover) Filtered() bool { return len(cover.groups) > 0 }

// CutFilters keep a read of the compared table to the months that are cut, or
// are none when every month is, or too many to list.
func (cover *DateCover) CutFilters() []Filter {
	if cover.Every || len(cover.Cut) > 12 {
		return nil
	}
	out := make([]Filter, 0, len(cover.Cut))
	for _, month := range cover.Cut {
		first, _ := time.Parse(dayText, month+"-01")
		out = append(out, Filter{Column: cover.Other, Operator: "between", Value: month + "-01", ValueTo: monthEnd(first).Format(dayText), Group: "cut-months", GroupLogic: "or"})
	}
	return out
}

// ProbeFilters keep the read that finds whether the compared table is by month
// to the cut months and the year before them: a table by day has several dates
// in one of these, and one by quarter or year has its dates months apart.
func (cover *DateCover) ProbeFilters() []Filter {
	if cover.Every || len(cover.Cut) == 0 {
		return nil
	}
	first, _ := time.Parse(dayText, slices.MinFunc(cover.Cut, cmp.Compare[string])+"-01")
	last, _ := time.Parse(dayText, slices.MaxFunc(cover.Cut, cmp.Compare[string])+"-01")
	return []Filter{{Column: cover.Other, Operator: "between", Value: first.AddDate(-1, 0, 0).Format(dayText), ValueTo: monthEnd(last).Format(dayText)}}
}

// ProbeLimit is how many dates that read lists.
const ProbeLimit = 100

// ByMonth is whether dates are those of a table by month: at most one a month,
// and, with more than one month, some a month apart (a figure for a quarter or
// a year cannot be shared by one month's days).
func ByMonth(dates []string) bool {
	seen := map[int]string{}
	for _, date := range dates {
		if len(date) < 10 {
			continue
		}
		day, err := time.Parse(dayText, date[:10])
		if err != nil {
			continue
		}
		month := day.Year()*12 + int(day.Month())
		if before, ok := seen[month]; ok && before != date[:10] {
			return false
		}
		seen[month] = date[:10]
	}
	for month := range seen {
		if _, ok := seen[month+1]; ok {
			return true
		}
	}
	return len(seen) == 1
}

// Text says how the cut months were shared, given those the compared table
// has a value for ("" with none): "The date filter covers part of Sep 2026 (16
// of 30 days), so that month's values from SALES_TARGETS are shared by days",
// or "The data ends Oct 27, 2026 and covers part of Oct 2026 (27 of 31 days),
// ...". The page says the same.
func (cover *DateCover) Text(table string, months []string, blanks, tooMany bool) string {
	if cover == nil || (cover.Spread && !cover.Mixed && !tooMany) {
		return ""
	}
	if cover.Mixed {
		return "A date filter joined by OR to another field covers months in part, so " + table + "'s values, set by month, are blank"
	}
	some := "The date filter covers some months in part"
	if !cover.Filtered() {
		some = "The data covers some months in part"
	}
	if tooMany && cover.Hides {
		return some + ", and " + table + " hides its small groups, so its values are blank where they fall: a part of a month beside a whole one could give a small group away"
	}
	if tooMany {
		return some + ", and " + table + " has too many values to share them by days, so its values are blank where they fall"
	}
	var parts []string
	byFilter, byStart, byEnd := false, false, false
	for _, month := range months {
		covered, days := cover.Share(month)
		if covered == days {
			continue
		}
		first, err := time.Parse(dayText, month+"-01")
		if err != nil {
			continue
		}
		for day := first; day.Month() == first.Month(); day = day.AddDate(0, 0, 1) {
			switch {
			case !cover.filtered(day):
				byFilter = true
			case !cover.outsideData(day):
			case !cover.dataLast.IsZero() && day.After(cover.dataLast):
				byEnd = true
			default:
				byStart = true
			}
		}
		parts = append(parts, first.Format("Jan 2006")+" ("+strconv.Itoa(covered)+" of "+strconv.Itoa(days)+" days)")
	}
	if len(parts) == 0 {
		return ""
	}
	on := func(day time.Time) string { return day.Format("Jan 2, 2006") }
	data := ""
	switch {
	case byStart && byEnd:
		data = "data that runs from " + on(cover.dataFirst) + " to " + on(cover.dataLast)
	case byEnd:
		data = "data that ends " + on(cover.dataLast)
	case byStart:
		data = "data that starts " + on(cover.dataFirst)
	}
	text := "The date filter covers part of "
	switch {
	case data != "" && byFilter:
		text = "The date filter, and " + data + ", cover part of "
	case data != "":
		text = "The " + strings.Replace(data, "data that", "data", 1) + " and covers part of "
	}
	whose := "that month's"
	switch {
	case len(parts) == 1:
		text += parts[0]
	case len(parts) <= 3:
		text += strings.Join(parts[:len(parts)-1], ", ") + " and " + parts[len(parts)-1]
		whose = "those months'"
	default:
		text += strconv.Itoa(len(parts)) + " months"
		whose = "those months'"
	}
	text += ", so " + whose + " values from " + table + " are shared by days"
	if blanks {
		text += "; a value that does not add up over days (an average, a distinct count) is blank there"
	}
	if cover.Hides {
		text += "; a total that would take part of a month from a whole one is blank, as it could give a small group away"
	}
	return text
}

// FilterCutsPeriod is whether a pivot's own date filters, on the day `today`,
// keep only part of the period its data starts or ends in: that part is what
// was asked for, not data that is late.
func FilterCutsPeriod(filters, pivotFilters []Filter, period WholePeriod, today time.Time) bool {
	first, _, firstOK := PeriodBounds(period.DataFirst, period.Period)
	_, end, lastOK := PeriodBounds(period.DataLast, period.Period)
	from, fromErr := time.Parse(dayText, prefix10(period.DataFirst))
	to, toErr := time.Parse(dayText, prefix10(period.DataLast))
	if !firstOK || !lastOK || fromErr != nil || toErr != nil {
		return false
	}
	cover := &DateCover{}
	for _, list := range [][]Filter{filters, pivotFilters} {
		groups := map[string]*coverGroup{}
		for _, filter := range list {
			name := NormalizedFilterGroup(filter)
			if groups[name] == nil {
				groups[name] = &coverGroup{name: name, or: NormalizedFilterGroupLogic(filter) == "or"}
			}
			read, ok := readCoverFilter(filter, today)
			switch {
			case strings.EqualFold(filter.Column, period.Column) && ok:
				groups[name].filters = append(groups[name].filters, read)
			case groups[name].or:
				// Joined by OR to something else, the dates decide nothing.
				groups[name].mixed = true
			}
		}
		for _, group := range groups {
			if !group.mixed && len(group.filters) > 0 {
				cover.groups = append(cover.groups, *group)
			}
		}
	}
	for day := first; day.Before(from); day = day.AddDate(0, 0, 1) {
		if !cover.Covers(day) {
			return true
		}
	}
	// Data that ends before the filter does is short all the same.
	next := to.AddDate(0, 0, 1)
	return !next.After(end) && !cover.Covers(next)
}
