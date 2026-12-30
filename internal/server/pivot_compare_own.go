package server

import (
	"math/big"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/willyg42/gridline/internal/model"
)

// A pivot narrowed by something the table it is compared with cannot be (a
// search, or Restaurant is R1001 over targets by region) shows only its own
// rows, with the other table's values beside them: a month with a target and
// no sale of that restaurant is not a row. The other table's totals then add
// up exactly the rows shown, on screen (blendResults in the page) and in
// every file.

// filtersNotReached are the pivot's filters the compared table is not read
// under: those with no counterpart among its own.
func filtersNotReached(pivot, compare model.PivotSpec) []model.Filter {
	theirs := append(append([]model.Filter(nil), compare.Filters...), compare.PivotFilters...)
	// Dates read by whole months stand for the pivot's own (DateCover).
	theirs = slices.DeleteFunc(theirs, func(filter model.Filter) bool { return strings.HasPrefix(filter.Group, model.MonthsGroup) })
	fields := append(append([]string(nil), pivot.Rows...), pivot.Columns...)
	others := append(append([]string(nil), compare.Rows...), compare.Columns...)
	mapped := map[string]string{}
	for index, field := range fields {
		if index < len(others) {
			column, _ := model.SplitDimension(field)
			other, _ := model.SplitDimension(others[index])
			mapped[strings.ToLower(column)] = other
		}
	}
	left := append(append([]model.Filter(nil), pivot.Filters...), pivot.PivotFilters...)
	left = slices.DeleteFunc(left, compare.Cover.Holds)
	// The same column first, then the one its field is matched to, then any
	// other with the same condition (matched by its label).
	for _, same := range []func(own, other string) bool{
		strings.EqualFold,
		func(own, other string) bool { return strings.EqualFold(mapped[strings.ToLower(own)], other) },
		func(string, string) bool { return true },
	} {
		left = slices.DeleteFunc(left, func(filter model.Filter) bool {
			at := slices.IndexFunc(theirs, func(other model.Filter) bool {
				return same(filter.Column, other.Column) && sameCondition(filter, other)
			})
			if at < 0 {
				return false
			}
			theirs = slices.Delete(theirs, at, at+1)
			return true
		})
	}
	return left
}

// sameCondition is whether a compared table's filter is the pivot's: a range
// of dates shared out from months may start at the first of its month.
func sameCondition(own, other model.Filter) bool {
	return own.Operator == other.Operator && own.ValueTo == other.ValueTo && slices.Equal(own.Values, other.Values) &&
		(own.Value == other.Value || fromMonthStart(own).Value == other.Value)
}

// comparedOwnRows is whether a compared table's values are kept to the rows
// the pivot has.
func comparedOwnRows(pivot, compare model.PivotSpec) bool {
	return strings.TrimSpace(pivot.Search) != "" || len(filtersNotReached(pivot, compare)) > 0
}

// filtersNotReachedItem is the record's line for them.
const filtersNotReachedItem = "Filters the compared table lacks"

// notReachedText says which filters did not reach the compared table, as the
// page does (notReachedText in web/app/pivot-blend-model.js), or "" when all
// did: "Restaurant is not in SALES_TARGETS, so its figures are for every
// restaurant".
func notReachedText(ticket model.ExportTicket) string {
	compare := ticket.PivotOptions.Compare
	if ticket.Pivot == nil || compare == nil {
		return ""
	}
	table := compare.Source[strings.LastIndex(compare.Source, ".")+1:]
	left := filtersNotReached(*ticket.Pivot, *compare)
	// A filter joined by OR to one the table lacks does not reach it either;
	// the one it lacks is named.
	theirs := map[string]bool{}
	for key, label := range ticket.CompareLabels {
		theirs[strings.ToLower(key)], theirs[strings.ToLower(label)] = true, true
	}
	lacking := slices.DeleteFunc(slices.Clone(left), func(filter model.Filter) bool {
		return theirs[strings.ToLower(filter.Column)] || theirs[strings.ToLower(fieldName(ticket.Labels, filter.Column))]
	})
	if len(lacking) == 0 {
		lacking = left
	}
	var names []string
	for _, filter := range lacking {
		if name := model.PlainName(fieldName(ticket.Labels, filter.Column)); !slices.Contains(names, name) {
			names = append(names, name)
		}
	}
	searched := strings.TrimSpace(ticket.Pivot.Search) != ""
	text := ""
	switch {
	case len(names) == 0 && !searched:
		return ""
	case len(names) == 0:
		return "The search does not reach " + table + ", so its figures are not narrowed by it"
	case len(names) == 1 && filtersByName(lacking[0]):
		text = names[0] + " is not in " + table + ", so its figures are for every " + lowerFirst(names[0])
	case len(names) == 1:
		text = names[0] + " is not in " + table + ", so its figures are not filtered by it"
	default:
		text = andList(names) + " are not in " + table + ", so its figures are not filtered by them"
	}
	if searched {
		text += "; the search does not reach it either"
	}
	return text
}

// filtersByName is whether a filter picks things by their names (Restaurant
// is R1001), so that without it the figures are for every one of them.
func filtersByName(filter model.Filter) bool {
	switch filter.Operator {
	case "equals", "in_list", "contains", "starts_with", "ends_with":
	default:
		return false
	}
	return strings.ContainsFunc(filter.Value+strings.Join(filter.Values, ""), unicode.IsLetter)
}

// lowerFirst writes a label inside a sentence: "restaurant" for Restaurant,
// and SKU as it is.
func lowerFirst(label string) string {
	first, size := utf8.DecodeRuneInString(label)
	if strings.ContainsFunc(label[size:], unicode.IsUpper) {
		return label
	}
	return string(unicode.ToLower(first)) + label[size:]
}

// ownRowsTotals makes a level of the compared table's totals cover the
// pivot's own cells alone: `totals.leaf` are those cells, `kept` the fields
// of the level. A group whose every line of the compared table has a cell
// keeps that table's own total. In any other a Sum or Count adds up its
// cells, a Min or Max is the smallest or largest of them, and an average,
// distinct count or ratio is blank, as it cannot be worked out from them.
func (totals *comparedTotals) ownRowsTotals(level *comparedCells, kept []int) *comparedCells {
	if level == nil || level.fields != len(kept) {
		return level
	}
	full := totals.full
	keyOf := func(line []any, month string) string {
		fields := make([]any, len(kept))
		for at, index := range kept {
			fields[at] = line[index]
			if full.spread != nil && index == full.spread.field {
				fields[at] = month
			}
		}
		return fieldsKey(fields)
	}
	// The compared table's lines each group has, by month when it is shared out.
	theirs := map[string][]int{}
	for line, values := range full.lines {
		month := ""
		if full.spread != nil {
			month = monthText(values[full.spread.field])
		}
		key := keyOf(values, month)
		theirs[key] = append(theirs[key], line)
	}
	type group struct {
		fields  []any
		months  map[string]bool
		covered map[int]bool
		values  [][]any
	}
	var order []string
	groups := map[string]*group{}
	for _, line := range totals.leaf {
		if len(line) < totals.fields {
			continue
		}
		fields := make([]any, len(kept))
		for at, index := range kept {
			fields[at] = line[index]
		}
		key := fieldsKey(fields)
		found := groups[key]
		if found == nil {
			found = &group{fields: fields, months: map[string]bool{}, covered: map[int]bool{}}
			groups[key] = found
			order = append(order, key)
		}
		if full.spread == nil {
			found.months[""] = true
			if index, ok := full.byFields[fieldsKey(line[:totals.fields])]; ok {
				found.covered[index] = true
				found.values = append(found.values, full.lines[index][full.fields:])
			}
			continue
		}
		for _, month := range full.spread.months(line[full.spread.field]) {
			found.months[month] = true
			if index, ok := full.spread.byMonth[spreadKey(line[:totals.fields], full.spread.field, month)]; ok {
				found.covered[index] = true
			}
		}
		if values, ok := full.spread.values(full, line[:totals.fields]); ok {
			found.values = append(found.values, values)
		}
	}
	width := len(level.columns)
	out := &comparedCells{columns: level.columns, fields: level.fields, byFields: map[string]int{}, truncated: level.truncated || full.truncated, queryID: level.queryID}
	for _, key := range order {
		found := groups[key]
		line := make([]any, level.fields+width)
		copy(line, found.fields)
		wide := make([]any, totals.fields)
		for at, index := range kept {
			wide[index] = found.fields[at]
		}
		complete := !full.truncated
		for month := range found.months {
			for _, index := range theirs[keyOf(wide, month)] {
				complete = complete && found.covered[index]
			}
		}
		var own []any
		if level.spread != nil {
			own, _ = level.spread.values(level, found.fields)
		} else if index, ok := level.byFields[key]; ok {
			own = level.lines[index][level.fields:]
		}
		for value := 0; value < width && value < len(totals.measures) && !full.truncated; value++ {
			function := strings.ToLower(strings.TrimSpace(totals.measures[value].Function))
			adds := function == "sum" || function == "count"
			switch {
			case complete && value < len(own) && (full.spread == nil || !adds):
				line[level.fields+value] = own[value]
			case adds:
				line[level.fields+value] = exactSum(found.values, value)
			case totals.cover != nil && full.spread == nil:
				// A month the date filter cuts has none, so neither has the group.
			case function == "min" || function == "max":
				for _, values := range found.values {
					line[level.fields+value] = addUp(totals.measures[value], line[level.fields+value], values[value])
				}
			}
		}
		out.byFields[key] = len(out.lines)
		out.lines = append(out.lines, line)
	}
	out.used = make([]bool, len(out.lines))
	return out
}

// exactSum adds up one value of some lines, or is nil when none has it.
func exactSum(lines [][]any, value int) any {
	sum, found := new(big.Rat), false
	for _, line := range lines {
		if model.IsHidden(line[value]) {
			return model.HiddenMark
		}
		if number, ok := exactNumber(line[value]); ok {
			sum.Add(sum, number)
			found = true
		}
	}
	if !found {
		return nil
	}
	number, _ := sum.Float64()
	return number
}

// blankTotals leaves a level of the compared table's totals blank: the cells
// they would add up are too many to read.
func blankTotals(level *comparedCells) *comparedCells {
	out := *level
	out.lines = make([][]any, len(level.lines))
	for index, line := range level.lines {
		out.lines[index] = append(slices.Clone(line[:level.fields]), make([]any, len(line)-level.fields)...)
	}
	return &out
}
