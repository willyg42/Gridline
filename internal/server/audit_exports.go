package server

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// What the audit log says of an export: the columns in the file, those it is
// filtered by, and how it uses the restricted ones. It is worked out from the
// request, so it holds names only: never a value, a formula, the text of a
// search or a heading somebody typed, which may tell a condition's value.
// Source columns are named by their keys, calculated ones by the name shown.

// auditTicket is a schedule's part as the log describes it.
func auditTicket(request exportRequest) model.ExportTicket {
	if request.Report != nil {
		return request.Report.ticket(request.Format)
	}
	spec, err := scheduledSpec(request)
	if err != nil {
		spec = request.QuerySpec
	}
	return model.ExportTicket{Spec: spec, Pivot: request.Pivot, PivotOptions: request.PivotOptions, Format: request.Format,
		RestrictedColumns: request.RestrictedColumns, RestrictedCompared: request.RestrictedCompared}
}

// auditCalculated are the names of an export's calculated columns, by key.
func auditCalculated(ticket model.ExportTicket) map[string]string {
	calculated := ticket.Spec.CalculatedColumns
	if ticket.Pivot != nil {
		calculated = ticket.Pivot.CalculatedColumns
	}
	names := make(map[string]string, len(calculated))
	for _, column := range calculated {
		names[column.Key] = model.PlainName(column.Name)
	}
	return names
}

// auditField names one field: "region", or "Txn copy (calculated)".
func auditField(names map[string]string, key string) string {
	if key == "" {
		return ""
	}
	base, _ := model.SplitDimension(key)
	if names[base] == "" {
		return fieldName(nil, key)
	}
	return fieldName(names, key) + " (calculated)"
}

func auditFields(names map[string]string, keys []string) []string {
	out := make([]string, 0, len(keys))
	for _, key := range keys {
		if name := auditField(names, key); name != "" && !slices.Contains(out, name) {
			out = append(out, name)
		}
	}
	return out
}

func shortTable(source string) string { return source[strings.LastIndex(source, ".")+1:] }

func measureColumns(measures []model.AggregateMeasure) []string {
	var keys []string
	for _, measure := range measures {
		keys = append(keys, measure.Column, measure.Denominator)
	}
	return keys
}

// auditColumns are the columns an export writes; none means every column.
func auditColumns(ticket model.ExportTicket) []string {
	names := auditCalculated(ticket)
	pivot := ticket.Pivot
	if pivot == nil {
		return auditFields(names, ticket.Spec.Columns)
	}
	columns := auditFields(names, slices.Concat(pivot.Rows, pivot.Columns, measureColumns(pivot.Measures)))
	if compare := ticket.PivotOptions.Compare; compare != nil {
		for _, name := range auditFields(nil, measureColumns(compare.Measures)) {
			columns = append(columns, name+" from "+shortTable(compare.Source))
		}
	}
	return columns
}

// auditFilter is a filter as the log compares it, by the name of its column.
type auditFilter struct{ column, whole string }

// auditFilters are an export's filters, the conditions on a pivot's values
// among them.
func auditFilters(ticket model.ExportTicket) []auditFilter {
	names := auditCalculated(ticket)
	var out []auditFilter
	add := func(names map[string]string, after string, filters ...model.Filter) {
		for _, filter := range filters {
			whole, _ := json.Marshal(filter)
			out = append(out, auditFilter{auditField(names, filter.Column) + after, string(whole)})
		}
	}
	conditions := func(names map[string]string, after string, measures []model.AggregateMeasure) {
		for _, measure := range measures {
			if measure.When != nil {
				add(names, after+" (in a value)", *measure.When)
			}
		}
	}
	pivot := ticket.Pivot
	if pivot == nil {
		add(names, "", ticket.Spec.Filters...)
		return out
	}
	add(names, "", slices.Concat(pivot.Filters, pivot.PivotFilters)...)
	conditions(names, "", pivot.Measures)
	if compare := ticket.PivotOptions.Compare; compare != nil {
		from := " from " + shortTable(compare.Source)
		add(nil, from, slices.Concat(compare.Filters, compare.PivotFilters)...)
		conditions(nil, from, compare.Measures)
	}
	return out
}

func auditSearch(ticket model.ExportTicket) string {
	if ticket.Pivot != nil {
		return ticket.Pivot.Search
	}
	return ticket.Spec.Search
}

// auditExportText says what an export is: "rows as csv; filtered by region".
func auditExportText(ticket model.ExportTicket) string {
	what := "rows"
	if ticket.Pivot != nil {
		what = "a pivot"
	}
	if ticket.Format != "" {
		what += " as " + ticket.Format
	}
	parts := []string{what}
	switch columns := len(auditColumns(ticket)); {
	case columns == 0:
		parts = append(parts, "every column")
	case columns > maximumRunColumns:
		parts = append(parts, fmt.Sprintf("%d columns, the first %d listed", columns, maximumRunColumns))
	}
	var filtered []string
	for _, filter := range auditFilters(ticket) {
		filtered = appendNew(filtered, []string{filter.column})
	}
	if len(filtered) > 0 {
		parts = append(parts, "filtered by "+strings.Join(filtered, ", "))
	}
	if auditSearch(ticket) != "" {
		parts = append(parts, "narrowed by a search")
	}
	return strings.Join(parts, "; ")
}

// auditUses are the restricted columns an export uses. Headings are the
// summaries' own ("Sum of pay"), not those typed.
func auditUses(ticket model.ExportTicket) []restrictedColumnUse {
	labels := auditCalculated(ticket)
	for key, label := range ticket.Labels {
		if labels[key] == "" {
			labels[key] = label
		}
	}
	ticket.Labels, ticket.MeasureNames, ticket.PivotOptions.Values = labels, nil, nil
	return restrictedUseOf(ticket).Uses
}

// auditUseText is "pay: Pay copy is built from it; the rows are filtered by it".
func auditUseText(ticket model.ExportTicket, use restrictedColumnUse) string {
	name := use.Column
	if use.Compared && ticket.PivotOptions.Compare != nil {
		name += " from " + shortTable(ticket.PivotOptions.Compare.Source)
	}
	var how []string
	if use.Own {
		how = append(how, "its own values are in the file")
	}
	switch len(use.ShownAs) {
	case 0:
	case 1:
		how = append(how, use.ShownAs[0]+" is built from it")
	default:
		how = append(how, joinedNames(use.ShownAs)+" are built from it")
	}
	for _, each := range []struct {
		holds bool
		text  string
	}{
		{use.Filtered, "the rows are filtered by it"}, {use.Sorted, "the rows are sorted by it"},
		{use.Searched, "the search may look in it"}, {use.Matched, "it matches the two tables"},
	} {
		if each.holds {
			how = append(how, each.text)
		}
	}
	if len(how) == 0 {
		how = append(how, "it is read to work out the values")
	}
	return name + ": " + strings.Join(how, "; ")
}

// auditRestricted says, for each restricted column an export uses, how. A
// calculated column built from one counts as using it. chosen are the columns
// the person was asked about and sends all the same, and kept those left in a
// schedule when they were restricted: both as the browser said.
func auditRestricted(ticket model.ExportTicket, chosen, kept []string) []string {
	var out []string
	for _, use := range auditUses(ticket) {
		text := auditUseText(ticket, use)
		reads := func(key string) bool {
			return !use.Compared && slices.Contains(restrictionsOf(ticket).reached(key), use.Column)
		}
		switch {
		case slices.ContainsFunc(chosen, reads):
			text += "; the person was asked and chose to send it too"
		case !use.Compared && slices.Contains(kept, use.Column):
			text += "; it was left in the schedule when it was restricted"
		}
		out = append(out, text)
	}
	return out
}

// stillChosen are the columns somebody chose to send that an export still
// uses, and that are restricted or built from one that is, each named once.
func stillChosen(export exportRequest, before ...[]string) []string {
	var out []string
	known := restrictionsOf(auditTicket(export))
	for _, key := range restrictedKeys(slices.Concat(append(before, export.RestrictedChosen)...)) {
		if len(known.reached(key)) == 0 {
			continue
		}
		ticket := auditTicket(export)
		ticket.RestrictedColumns, ticket.RestrictedCompared = []string{key}, nil
		if len(restrictedUseOf(ticket).Uses) > 0 {
			out = append(out, key)
		}
	}
	return out
}

// ---- What changed -------------------------------------------------------------

func fromTo(what, from, to string) string {
	return what + ": from " + firstNonEmpty(from, "none") + " to " + firstNonEmpty(to, "none")
}

// notIn are the names of `list` that `other` has not.
func notIn(list, other []string) []string {
	var out []string
	for _, name := range list {
		if !slices.Contains(other, name) {
			out = appendNew(out, []string{name})
		}
	}
	return out
}

func sameJSON(a, b any) bool {
	one, _ := json.Marshal(a)
	other, _ := json.Marshal(b)
	return string(one) == string(other)
}

// exportChanges say how what a schedule's part sends changed, by names only.
func exportChanges(before, after exportRequest) []string {
	was, now := auditTicket(before), auditTicket(after)
	var out []string
	note := func(changed bool, text string) {
		if changed {
			out = append(out, text)
		}
	}
	if from, to := requestSource(before), requestSource(after); from != to {
		out = append(out, fromTo("table", from, to))
	}
	if was.Format != now.Format {
		out = append(out, fromTo("file type", was.Format, now.Format))
	}
	note(was.Pivot == nil && now.Pivot != nil, "now a pivot instead of rows")
	note(was.Pivot != nil && now.Pivot == nil, "now rows instead of a pivot")

	listed := func(ticket model.ExportTicket) []string {
		if columns := auditColumns(ticket); len(columns) > 0 {
			return columns
		}
		return []string{"every column"}
	}
	oldColumns, newColumns := listed(was), listed(now)
	added, removed := notIn(newColumns, oldColumns), notIn(oldColumns, newColumns)
	note(len(added) > 0, "columns added: "+strings.Join(added, ", "))
	note(len(removed) > 0, "columns no longer sent: "+strings.Join(removed, ", "))
	kind := (was.Pivot == nil) == (now.Pivot == nil)
	note(kind && was.Pivot == nil && len(added)+len(removed) == 0 && !slices.Equal(oldColumns, newColumns), "the order of the columns")

	by := func(ticket model.ExportTicket) (names []string, filters map[string][]string) {
		filters = map[string][]string{}
		for _, filter := range auditFilters(ticket) {
			names = appendNew(names, []string{filter.column})
			filters[filter.column] = append(filters[filter.column], filter.whole)
		}
		return names, filters
	}
	oldNames, oldFilters := by(was)
	newNames, newFilters := by(now)
	filtered, dropped := notIn(newNames, oldNames), notIn(oldNames, newNames)
	var other []string
	for _, name := range newNames {
		if old := oldFilters[name]; old != nil && !slices.Equal(old, newFilters[name]) {
			other = append(other, name)
		}
	}
	note(len(filtered) > 0, "now filtered by "+strings.Join(filtered, ", "))
	note(len(dropped) > 0, "no longer filtered by "+strings.Join(dropped, ", "))
	note(len(other) > 0, "a different filter on "+strings.Join(other, ", "))
	switch from, to := auditSearch(was), auditSearch(now); {
	case from == to:
	case from == "":
		out = append(out, "now narrowed by a search")
	case to == "":
		out = append(out, "no longer narrowed by a search")
	default:
		out = append(out, "a different search")
	}

	oldFormulas, newFormulas := calculatedOf(was), calculatedOf(now)
	var formulas []string
	for key, column := range newFormulas {
		if old, known := oldFormulas[key]; known && (old.Expression != column.Expression || old.Type != column.Type || !sameJSON(old.Ranges, column.Ranges)) {
			formulas = append(formulas, model.PlainName(column.Name))
		}
	}
	slices.Sort(formulas)
	note(len(formulas) > 0, "the formula of "+strings.Join(formulas, ", "))

	if kind && was.Pivot != nil {
		one, two := *was.Pivot, *now.Pivot
		note(len(added)+len(removed) == 0 && !(slices.Equal(one.Rows, two.Rows) && slices.Equal(one.Columns, two.Columns)), "which fields are rows and which are columns")
		note(!sameJSON(plainMeasures(one.Measures), plainMeasures(two.Measures)), "how the values are worked out")
		note(!sameJSON(one.RowRule, two.RowRule), "which of its rows it keeps")
		note(hidesBelow(one) != hidesBelow(two), "which small groups it hides")
		from, to := was.PivotOptions, now.PivotOptions
		note(from.WholePeriods != to.WholePeriods || from.LatestPeriods != to.LatestPeriods, "which periods it keeps")
		note(!sameJSON(from.Layout, to.Layout) || !sameJSON(from.Values, to.Values) || !sameJSON(from.Chart, to.Chart) || !slices.Equal(before.MeasureNames, after.MeasureNames), "how the pivot is laid out")
	}
	if kind && was.Pivot == nil {
		one, two := was.Spec, now.Spec
		note(one.Sort != two.Sort || one.Sort != "" && one.Direction != two.Direction || !sameJSON(append([]model.SortKey{}, one.ThenBy...), append([]model.SortKey{}, two.ThenBy...)) || !sameJSON(append([]model.ValueOrder{}, one.SortOrders...), append([]model.ValueOrder{}, two.SortOrders...)), "the order of the rows")
		note(one.Unique != two.Unique, "whether each row is shown once")
	}
	note(!sameJSON(append([]model.ExportRule{}, before.ConditionalFormats...), append([]model.ExportRule{}, after.ConditionalFormats...)), "conditional formatting")
	return out
}

// hidesBelow is the fewest rows a group of the pivot has to be shown, or 0.
func hidesBelow(pivot model.PivotSpec) int {
	if pivot.HideSmall == nil {
		return 0
	}
	return pivot.HideSmall.Below
}

func calculatedOf(ticket model.ExportTicket) map[string]model.CalculatedColumnSpec {
	calculated := ticket.Spec.CalculatedColumns
	if ticket.Pivot != nil {
		calculated = ticket.Pivot.CalculatedColumns
	}
	out := make(map[string]model.CalculatedColumnSpec, len(calculated))
	for _, column := range calculated {
		out[column.Key] = column
	}
	return out
}

// plainMeasures are a pivot's values without their conditions, which are told
// as filters.
func plainMeasures(measures []model.AggregateMeasure) []model.AggregateMeasure {
	out := slices.Clone(measures)
	for index := range out {
		out[index].When = nil
	}
	return out
}

// restrictionChanges say which columns a part was told are restricted, or no
// longer are, and whether it goes on sending them.
func restrictionChanges(before, after exportRequest) []string {
	ticket := auditTicket(after)
	uses := auditUses(ticket)
	unchanged := len(exportChanges(before, after)) == 0
	var out []string
	told := func(was, is []string, compared bool) {
		from := ""
		if compared && ticket.PivotOptions.Compare != nil {
			from = " from " + shortTable(ticket.PivotOptions.Compare.Source)
		}
		for _, key := range notIn(is, was) {
			at := slices.IndexFunc(uses, func(use restrictedColumnUse) bool { return use.Column == key && use.Compared == compared })
			switch {
			case at < 0:
				out = append(out, key+from+" is restricted; this schedule does not send it")
			case unchanged:
				out = append(out, key+from+" was restricted and left in this schedule, which goes on sending it ("+strings.TrimPrefix(auditUseText(ticket, uses[at]), key+from+": ")+")")
			default:
				out = append(out, key+from+" is restricted, and this schedule sends it ("+strings.TrimPrefix(auditUseText(ticket, uses[at]), key+from+": ")+")")
			}
		}
		for _, key := range notIn(was, is) {
			out = append(out, key+from+" is no longer restricted")
		}
	}
	told(before.RestrictedColumns, after.RestrictedColumns, false)
	told(before.RestrictedCompared, after.RestrictedCompared, true)
	return out
}

// leftOutChanges say what a restriction took out of a part, or gave back.
func leftOutChanges(before, after *scheduleLeftOut) []string {
	columns := func(out *scheduleLeftOut) []string {
		var names []string
		if out != nil {
			for _, column := range out.Columns {
				names = append(names, column.Column)
			}
		}
		return names
	}
	was, now := columns(before), columns(after)
	var out []string
	if gone := notIn(now, was); len(gone) > 0 {
		out = append(out, "taken out because it was restricted: "+strings.Join(gone, ", "))
	}
	if back := notIn(was, now); len(back) > 0 {
		out = append(out, "no longer left out because of a restriction: "+strings.Join(back, ", "))
	}
	if !before.held() && after.held() {
		out = append(out, "held back while a column is restricted")
	}
	if before.held() && !after.held() {
		out = append(out, "no longer held back by a restriction")
	}
	return out
}

// schedulePart is a schedule's own export, or a sheet of its pack.
type schedulePart struct {
	name    string
	request exportRequest
	leftOut *scheduleLeftOut
}

func scheduleParts(schedule exportSchedule) []schedulePart {
	parts := []schedulePart{{schedule.Sheet, schedule.Request, schedule.LeftOut}}
	for _, sheet := range schedule.Sheets {
		parts = append(parts, schedulePart{sheet.Name, sheet.Request, sheet.LeftOut})
	}
	return parts
}

// scheduleExportChanges say what changed in what a schedule sends, sheet by
// sheet. Sheets are added at the end, and removed one at a time.
func scheduleExportChanges(before, after exportSchedule) []string {
	was, now := scheduleParts(before), scheduleParts(after)
	var out []string
	for len(was) > len(now) {
		at := 0
		for at < len(now) && was[at].name == now[at].name && sameJSON(was[at].request, now[at].request) {
			at++
		}
		out = append(out, "sheet removed: "+was[at].name)
		was = slices.Delete(slices.Clone(was), at, at+1)
	}
	for index, part := range now {
		if index >= len(was) {
			ticket := auditTicket(part.request)
			text := "sheet added: " + part.name + " (" + auditExportText(ticket) + ")"
			if columns := auditColumns(ticket); len(columns) > 0 {
				text += " with " + strings.Join(columns, ", ")
			}
			out = append(out, text)
			continue
		}
		var changes []string
		// One held back sends nothing, whatever its export is told.
		if !sameJSON(was[index].request, part.request) && !(was[index].leftOut.held() && part.leftOut.held()) {
			changes = append(exportChanges(was[index].request, part.request), restrictionChanges(was[index].request, part.request)...)
		}
		changes = append(changes, leftOutChanges(was[index].leftOut, part.leftOut)...)
		if len(changes) > 0 && len(now) > 1 {
			changes[0] = "in sheet " + firstNonEmpty(part.name, fmt.Sprint(index+1)) + ", " + changes[0]
		}
		out = append(out, changes...)
	}
	return out
}
