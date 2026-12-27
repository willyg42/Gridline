package server

import (
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// What a restriction took out of an export as a consequence: the browser says
// what went when it changed the export, and what is told of it here is checked
// against the export itself, so a figure or column the file has is never said
// to be gone.

const (
	maximumTakenOut     = 100
	maximumTakenOutName = 120
)

// takenOutNow is a request's list, bounded, without what the export has.
func takenOutNow(ticket model.ExportTicket) model.RestrictedTakenOut {
	var out model.RestrictedTakenOut
	if ticket.TakenOut == nil {
		return out
	}
	taken := *ticket.TakenOut
	fields, compared := ticket.Spec.Columns, false
	var headings []string
	var measures []model.AggregateMeasure
	ordered := ticket.Spec.Sort != ""
	if pivot := ticket.Pivot; pivot != nil {
		fields = append(append([]string{}, pivot.Rows...), pivot.Columns...)
		measures = pivot.Measures
		compared = ticket.PivotOptions.Compare != nil
		for _, names := range measureHeadings(ticket) {
			headings = append(headings, names...)
		}
		ordered = pivot.RowRule != nil
	}
	own, other := restrictionsOf(ticket), comparedRestrictionsOf(ticket)
	for _, value := range taken.Values[:min(len(taken.Values), maximumTakenOut)] {
		if ticket.Pivot == nil || value.Function == "" {
			continue
		}
		value.Name = truncateRunes(model.PlainName(value.Name), maximumTakenOutName)
		// Its heading may hold a condition's value: not told once that column is restricted.
		if value.When != "" && (own.withheld(value.When) || other.withheld(value.When)) {
			value.Name = ""
		}
		if value.Name != "" && slices.Contains(headings, value.Name) {
			continue
		}
		if value.Name == "" && value.When == "" && slices.ContainsFunc(measures, func(measure model.AggregateMeasure) bool {
			return measure.Function == value.Function && measure.Column == value.Column && measure.Denominator == value.Denominator && measure.When == nil
		}) {
			continue
		}
		out.Values = append(out.Values, value)
	}
	for _, key := range taken.Columns[:min(len(taken.Columns), maximumTakenOut)] {
		// A restricted column that went is among those left out already.
		if key != "" && len(key) <= 255 && !slices.Contains(fields, key) && !slices.Contains(own.keys, key) && !slices.Contains(out.Columns, key) {
			out.Columns = append(out.Columns, key)
		}
	}
	if !ordered && (taken.Order == "top" || taken.Order == "sort") {
		out.Order = taken.Order
	}
	out.Instead = taken.Instead && len(out.Values) > 0 && !compared && len(measures) == 1 && measures[0].Function == "count" && measures[0].Column == "" && measures[0].When == nil
	return out
}

func andList(names []string) string {
	if len(names) < 2 {
		return strings.Join(names, "")
	}
	return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}

// takenOutText words it as the page does (takenOutText in
// pivot-restricted.js): "shows Count of Rows instead of Sum of Pay", or "".
func takenOutText(ticket model.ExportTicket) string {
	taken := takenOutNow(ticket)
	var values, gone, parts []string
	for _, value := range taken.Values {
		name := value.Name
		if name == "" {
			name = model.PlainName(defaultHeading(model.AggregateMeasure{Function: value.Function, Column: value.Column}, ticket.Labels))
			if value.When != "" {
				name += " for some rows"
			}
		}
		values = appendNew(values, []string{name})
	}
	if taken.Instead {
		parts = append(parts, "shows Count of Rows instead of "+andList(values))
	} else {
		gone = values
	}
	for _, key := range taken.Columns {
		gone = append(gone, model.PlainName(takenOutColumn(ticket, key)))
	}
	if len(gone) > 0 {
		parts = append(parts, "no longer has "+andList(gone))
	}
	switch taken.Order {
	case "top":
		parts = append(parts, "has every row, as its Top N or value filter used a restricted column")
	case "sort":
		parts = append(parts, "lost its sort, which used a restricted column")
	}
	return strings.Join(parts, ", and ")
}

// takenOutColumn names a column that went: a calculated one by its name, which
// the export still defines though it no longer writes it.
func takenOutColumn(ticket model.ExportTicket, key string) string {
	calculated := ticket.Spec.CalculatedColumns
	if ticket.Pivot != nil {
		calculated = ticket.Pivot.CalculatedColumns
	}
	base, _ := model.SplitDimension(key)
	for _, column := range calculated {
		if column.Key == base {
			return column.Name
		}
	}
	return fieldName(ticket.Labels, key)
}

// comparedName names a column of the table a pivot is, or was, compared with.
func comparedName(ticket model.ExportTicket, key string) string {
	name := fieldName(ticket.CompareLabels, key)
	if name == key {
		words := strings.ToLower(strings.ReplaceAll(key, "_", " "))
		name = strings.ToUpper(words[:1]) + words[1:]
	}
	if compare := ticket.PivotOptions.Compare; compare != nil {
		return name + " from " + compare.Source[strings.LastIndex(compare.Source, ".")+1:]
	}
	return name + " from the table compared with"
}
