package server

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode"

	"github.com/willyg42/gridline/internal/formula"
	"github.com/willyg42/gridline/internal/model"
)

// What a file says of the columns its workbook restricts is worked out here,
// from what the file is made of: its columns, a pivot's fields and values (a
// compared table's too), filters, sort, search, and calculated columns that
// read one, directly or through another. The workbook's list only says which
// columns are restricted, never that a file is without them.

// restrictions tells which fields of one table an export reads that are
// restricted, or worked out from a restricted column.
type restrictions struct {
	// keys are the restricted columns, as given, in order.
	keys []string
	// references are the columns each calculated column's formula names, by
	// its lower-case key, and names the fields a plain name may stand for.
	references map[string][]string
	names      map[string][]string
}

// plainField is a field's name with only its letters and digits, so "Target
// transactions" and TARGET_TRANSACTIONS match when the table's labels are not
// known. Two columns alike but for their spaces are both taken as read.
func plainField(name string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, name)
}

func newRestrictions(labels map[string]string, keys []string, calculated []model.CalculatedColumnSpec) restrictions {
	r := restrictions{keys: restrictedKeys(keys), references: map[string][]string{}, names: map[string][]string{}}
	if len(r.keys) == 0 {
		return r
	}
	known := func(name, key string) {
		if name = plainField(name); name != "" && !slices.Contains(r.names[name], strings.ToLower(key)) {
			r.names[name] = append(r.names[name], strings.ToLower(key))
		}
	}
	for _, key := range r.keys {
		known(key, key)
	}
	for key, label := range labels {
		known(key, key)
		known(label, key)
	}
	for _, column := range calculated {
		known(column.Key, column.Key)
		known(column.Name, column.Key)
		r.references[strings.ToLower(column.Key)] = formulaReferences(column.Expression)
	}
	return r
}

// restrictionsOf are those of the table an export reads.
func restrictionsOf(ticket model.ExportTicket) restrictions {
	calculated := ticket.Spec.CalculatedColumns
	if ticket.Pivot != nil {
		calculated = ticket.Pivot.CalculatedColumns
	}
	return newRestrictions(ticket.Labels, ticket.RestrictedColumns, calculated)
}

// comparedRestrictionsOf are those of the table its pivot is compared with.
func comparedRestrictionsOf(ticket model.ExportTicket) restrictions {
	return newRestrictions(ticket.CompareLabels, ticket.RestrictedCompared, nil)
}

var bracketed = regexp.MustCompile(`\[([^\]]+)\]`)

// formulaReferences are the columns a formula names. One that cannot be read
// gives everything it has in brackets, quoted text included: too many rather
// than too few.
func formulaReferences(expression string) []string {
	var out []string
	node, err := formula.Parse(expression)
	if err != nil {
		for _, match := range bracketed.FindAllStringSubmatch(expression, -1) {
			out = append(out, match[1])
		}
		return out
	}
	var walk func(*formula.Node)
	walk = func(node *formula.Node) {
		if node == nil {
			return
		}
		if node.Kind == "reference" {
			out = append(out, node.Value)
		}
		for _, child := range node.Children {
			walk(child)
		}
	}
	walk(node)
	return out
}

// reached are the restricted columns a field reads: itself, or those its
// formula does, however many calculated columns lie between.
func (r restrictions) reached(field string) []string {
	if len(r.keys) == 0 || strings.TrimSpace(field) == "" {
		return nil
	}
	seen := map[string]bool{}
	var visit func(string)
	visit = func(key string) {
		if key = strings.ToLower(strings.TrimSpace(key)); seen[key] {
			return
		}
		seen[key] = true
		for _, name := range r.references[key] {
			visit(name)
			for _, other := range r.names[plainField(name)] {
				visit(other)
			}
		}
	}
	base, _ := model.SplitDimension(field)
	visit(field)
	visit(base)
	var out []string
	for _, key := range r.keys {
		if seen[strings.ToLower(key)] {
			out = append(out, key)
		}
	}
	return out
}

// withheld says that a filter on a field is told without its value.
func (r restrictions) withheld(field string) bool { return len(r.reached(field)) > 0 }

// searchWithheld says that a search looks in a restricted column, or in the
// table's own search columns, which are not known here and may have one.
func (r restrictions) searchWithheld(search string, columns []string) bool {
	if search == "" || len(r.keys) == 0 {
		return false
	}
	return len(columns) == 0 || slices.ContainsFunc(columns, r.withheld)
}

// restrictedColumnUse is how an export uses one restricted column. It names
// fields and headings, never a value.
type restrictedColumnUse struct {
	Column string `json:"column"`
	// Compared says it is a column of the table a pivot is compared with.
	Compared bool `json:"compared,omitempty"`
	// Own says the file has the column itself; ShownAs heads the columns
	// that show it otherwise: a pivot's values, a calculated column.
	Own      bool     `json:"own,omitempty"`
	ShownAs  []string `json:"shownAs,omitempty"`
	Filtered bool     `json:"filtered,omitempty"`
	Sorted   bool     `json:"sorted,omitempty"`
	// Searched says the search looks in it, or may.
	Searched bool `json:"searched,omitempty"`
	// Matched says it only matches the compared table's rows to the pivot's.
	Matched bool `json:"matched,omitempty"`
	// Read says it is read in some other way, such as a value's condition.
	Read bool `json:"read,omitempty"`
}

// restrictedUse is what a file may say of the restricted columns: those it
// uses in any form and, only of the others, that they are left out.
type restrictedUse struct {
	Uses []restrictedColumnUse
	Left []string
	// LeftCompared are those of the table a pivot is compared with.
	LeftCompared []string
	// Unchecked counts restricted columns a request gave no key for, as
	// earlier versions did: the file cannot say it is without them.
	Unchecked int
}

// note records that a field is used, for each restricted column it reads.
func (use *restrictedUse) note(r restrictions, compared bool, field string, change func(use *restrictedColumnUse)) {
	for _, key := range r.reached(field) {
		at := slices.IndexFunc(use.Uses, func(each restrictedColumnUse) bool { return each.Column == key && each.Compared == compared })
		if at < 0 {
			at = len(use.Uses)
			use.Uses = append(use.Uses, restrictedColumnUse{Column: key, Compared: compared})
		}
		change(&use.Uses[at])
	}
}

func filteredByIt(use *restrictedColumnUse) { use.Filtered = true }
func sortedByIt(use *restrictedColumnUse)   { use.Sorted = true }
func searchedIn(use *restrictedColumnUse)   { use.Searched = true }
func matchedBy(use *restrictedColumnUse)    { use.Matched = true }
func readOnly(use *restrictedColumnUse)     { use.Read = true }

func restrictedUseOf(ticket model.ExportTicket) restrictedUse {
	var out restrictedUse
	own := restrictionsOf(ticket)
	field := func(key string) {
		out.note(own, false, key, func(use *restrictedColumnUse) {
			if strings.EqualFold(strings.TrimSpace(key), use.Column) {
				use.Own = true
			} else {
				use.ShownAs = appendNew(use.ShownAs, []string{model.PlainName(fieldName(ticket.Labels, key))})
			}
		})
	}
	filters, search, searchColumns := ticket.Spec.Filters, ticket.Spec.Search, ticket.Spec.SearchColumns
	if pivot := ticket.Pivot; pivot != nil {
		filters, search, searchColumns = append(append([]model.Filter{}, pivot.Filters...), pivot.PivotFilters...), pivot.Search, pivot.SearchColumns
		for _, key := range append(append([]string{}, pivot.Rows...), pivot.Columns...) {
			field(key)
		}
		headings := measureHeadings(ticket)
		out.noteMeasures(own, false, pivot.Measures, headings)
		if compare := ticket.PivotOptions.Compare; compare != nil {
			compared := comparedRestrictionsOf(ticket)
			for _, key := range append(append([]string{}, compare.Rows...), compare.Columns...) {
				out.note(compared, true, key, matchedBy)
			}
			out.noteMeasures(compared, true, compare.Measures, headings[len(pivot.Measures):])
			for _, filter := range append(append([]model.Filter{}, compare.Filters...), compare.PivotFilters...) {
				out.note(compared, true, filter.Column, filteredByIt)
			}
		}
	} else {
		columns := ticket.Spec.Columns
		if len(columns) == 0 {
			// None listed means every column.
			columns = own.keys
		}
		for _, key := range columns {
			field(key)
		}
		out.note(own, false, ticket.Spec.Sort, sortedByIt)
		for _, key := range ticket.Spec.ThenBy {
			out.note(own, false, key.Column, sortedByIt)
		}
	}
	for _, filter := range filters {
		out.note(own, false, filter.Column, filteredByIt)
	}
	if search != "" {
		if len(searchColumns) == 0 {
			// The table's own search columns are not known here.
			searchColumns = own.keys
		}
		for _, key := range searchColumns {
			out.note(own, false, key, searchedIn)
		}
	}
	for _, key := range own.keys {
		if !slices.ContainsFunc(out.Uses, func(use restrictedColumnUse) bool { return use.Column == key && !use.Compared }) {
			out.Left = append(out.Left, key)
		}
	}
	for _, key := range restrictedKeys(ticket.RestrictedCompared) {
		if ticket.Pivot != nil && !slices.ContainsFunc(out.Uses, func(use restrictedColumnUse) bool { return use.Column == key && use.Compared }) {
			out.LeftCompared = append(out.LeftCompared, key)
		}
	}
	out.Unchecked = max(0, ticket.RestrictedLeftOut-len(own.keys))
	return out
}

func (use *restrictedUse) noteMeasures(r restrictions, compared bool, measures []model.AggregateMeasure, headings [][]string) {
	for index, measure := range measures {
		for _, key := range []string{measure.Column, measure.Denominator} {
			use.note(r, compared, key, func(each *restrictedColumnUse) {
				each.ShownAs = appendNew(each.ShownAs, headings[index])
				each.Read = true
			})
		}
		use.note(r, compared, measure.TimeColumn, readOnly)
		if measure.When != nil {
			use.note(r, compared, measure.When.Column, readOnly)
		}
	}
}

// measureHeadings are, for each value a pivot reads (its own, then a compared
// table's), the headings of the columns the file shows it in.
func measureHeadings(ticket model.ExportTicket) [][]string {
	var names []string
	for index, measure := range ticket.Pivot.Measures {
		name := defaultHeading(measure, ticket.Labels)
		if index < len(ticket.MeasureNames) {
			name = firstNonEmpty(ticket.MeasureNames[index], name)
		}
		names = append(names, model.PlainName(name))
	}
	if compare := ticket.PivotOptions.Compare; compare != nil {
		for _, measure := range compare.Measures {
			names = append(names, model.PlainName(defaultHeading(measure, ticket.CompareLabels)))
		}
	}
	out := make([][]string, len(names))
	if len(ticket.PivotOptions.Values) == 0 {
		for index, name := range names {
			out[index] = []string{name}
		}
		return out
	}
	for _, value := range ticket.PivotOptions.Values {
		read := []int{value.Measure}
		if value.Kind != "" && value.CompareTo != value.Measure {
			read = append(read, value.CompareTo)
		}
		for _, index := range read {
			if index >= 0 && index < len(out) {
				out[index] = appendNew(out[index], []string{firstNonEmpty(model.PlainName(value.Name), names[index])})
			}
		}
	}
	return out
}

// defaultHeading names a value by its summary: "Sum of Transactions".
func defaultHeading(measure model.AggregateMeasure, labels map[string]string) string {
	name := functionWords(measure.Function)
	if name != "" {
		name = strings.ToUpper(name[:1]) + name[1:]
	}
	if measure.Column != "" {
		name += " of " + fieldName(labels, measure.Column)
	}
	return name
}

// text is "Transactions (shown as Sum of Transactions; the rows are filtered
// by it)".
func (use restrictedColumnUse) text(ticket model.ExportTicket) string {
	name := fieldName(ticket.Labels, use.Column)
	if use.Compared {
		name = fieldName(ticket.CompareLabels, use.Column)
		if compare := ticket.PivotOptions.Compare; compare != nil {
			name += " from " + compare.Source[strings.LastIndex(compare.Source, ".")+1:]
		}
	}
	var how []string
	if use.Own {
		how = append(how, "its own values are in the file")
	}
	if len(use.ShownAs) > 0 {
		how = append(how, "shown as "+strings.Join(use.ShownAs, ", "))
	}
	if use.Filtered {
		how = append(how, "the rows are filtered by it")
	}
	if use.Sorted {
		how = append(how, "the rows are sorted by it")
	}
	if use.Searched {
		how = append(how, "the search may look in it")
	}
	if use.Matched {
		how = append(how, "matches the two tables")
	}
	if len(how) == 0 {
		how = append(how, "read to work out this pivot")
	}
	return model.PlainName(name) + " (" + strings.Join(how, "; ") + ")"
}

// usesText names the restricted columns a file uses and how, or "".
func (use restrictedUse) usesText(ticket model.ExportTicket) string {
	parts := make([]string, len(use.Uses))
	for index, each := range use.Uses {
		parts[index] = each.text(ticket)
	}
	return strings.Join(parts, ", ")
}

// leftNames name the restricted columns a file is without as the grid does,
// and count those that are no field of its table, which are not named.
func (use restrictedUse) leftNames(ticket model.ExportTicket) (names []string, unnamed int) {
	for _, key := range use.Left {
		if label := ticket.Labels[key]; label != "" {
			names = append(names, label)
		} else {
			unnamed++
		}
	}
	for _, key := range use.LeftCompared {
		names = append(names, comparedName(ticket, key))
	}
	return names, unnamed
}

// splitLeft parts the columns left out into those restricted in the workbook
// and those the table's rules restrict for everyone.
func (use restrictedUse) splitLeft(ticket model.ExportTicket) (own restrictedUse, everyone []string) {
	own = use
	own.Left = nil
	for _, key := range use.Left {
		if ticket.ForEveryone[key] != "" {
			everyone = append(everyone, key)
		} else {
			own.Left = append(own.Left, key)
		}
	}
	return own, everyone
}

// restrictedLines are the record's lines on the restricted columns.
func restrictedLines(ticket model.ExportTicket) [][2]string {
	var lines [][2]string
	use := restrictedUseOf(ticket)
	if text := use.usesText(ticket); text != "" {
		lines = append(lines, [2]string{"Uses restricted columns", text})
	}
	own, everyone := use.splitLeft(ticket)
	for _, key := range everyone {
		lines = append(lines, [2]string{"Restricted for everyone, left out", firstNonEmpty(ticket.Labels[key], key) + ", " + ticket.ForEveryone[key] + ": the file does not have its values"})
	}
	if names, unnamed := own.leftNames(ticket); len(names)+unnamed > 0 {
		text := fmt.Sprintf("%d", len(names)+unnamed)
		if len(names) > 0 {
			text += ": " + strings.Join(names, ", ")
			if unnamed > 0 {
				text += fmt.Sprintf(" and %d more", unnamed)
			}
		}
		lines = append(lines, [2]string{"Restricted columns left out", text + ", restricted in the workbook: the file does not have their values"})
	}
	if text := takenOutText(ticket); text != "" {
		lines = append(lines, [2]string{"Changed by a restriction", strings.ToUpper(text[:1]) + text[1:]})
	}
	if use.Unchecked > 0 {
		lines = append(lines, [2]string{"Restricted columns not checked", fmt.Sprintf("%d, saved without a name: this record cannot say whether the file uses any of them", use.Unchecked)})
	}
	return lines
}

// sheetRestricted is what a run's message says of one sheet's restricted
// columns; Sheet is empty for a file of one sheet.
type sheetRestricted struct {
	Sheet     string
	Uses      string
	Left      []string
	Unnamed   int
	Unchecked int
	// Everyone are the columns left out because they are restricted for everyone.
	Everyone []string
	// TakenOut is what a restriction took out besides the columns.
	TakenOut string
	// StillOut are columns no longer restricted that the schedule goes on
	// leaving out, as nobody has put them back.
	StillOut []string
	// Hidden are the columns left out because the sheet hid them.
	Hidden []string
}

// stillOut names the columns a part of a schedule leaves out though they are
// no longer restricted.
func stillOut(left *scheduleLeftOut, ticket model.ExportTicket) []string {
	if left == nil || left.Whole {
		return nil
	}
	var names []string
	for _, column := range left.Columns {
		restricted, labels := left.Request.RestrictedColumns, ticket.Labels
		if compare := ticket.PivotOptions.Compare; compare != nil && strings.EqualFold(compare.Source, column.Source) {
			restricted, labels = left.Request.RestrictedCompared, ticket.CompareLabels
		}
		if !slices.Contains(restricted, column.Column) {
			names = append(names, firstNonEmpty(labels[column.Column], column.Column))
		}
	}
	return names
}

func sheetRestrictedOf(ticket model.ExportTicket, sheet string) sheetRestricted {
	use := restrictedUseOf(ticket)
	out := sheetRestricted{Sheet: sheet, Uses: use.usesText(ticket), Unchecked: use.Unchecked, TakenOut: takenOutText(ticket), Hidden: hiddenLeftOut(ticket)}
	own, everyone := use.splitLeft(ticket)
	out.Left, out.Unnamed = own.leftNames(ticket)
	for _, key := range everyone {
		out.Everyone = append(out.Everyone, firstNonEmpty(ticket.Labels[key], key))
	}
	return out
}

// searchNotKept stands for the text of a search that may look in a
// restricted column.
const searchNotKept = "(text not kept)"

// valueNotKept is how a filter on a restricted column is told, as Query
// history tells it.
func valueNotKept(name string) string { return name + " filter (value not kept)" }

// withoutRestrictedValues takes out of a ticket what would tell a restricted
// column's values beside the data itself: the condition a value's heading
// names ("Sum of Net sales where Pay is 90,000"), and cells typed over the
// column. The request it came from is left as it is.
func withoutRestrictedValues(ticket model.ExportTicket) model.ExportTicket {
	own := restrictionsOf(ticket)
	if len(own.keys) > 0 && len(ticket.Edits) > 0 {
		kept := make([]model.ExportEdit, 0, len(ticket.Edits))
		for _, edit := range ticket.Edits {
			if slices.ContainsFunc(own.names[plainField(edit.Column)], own.withheld) {
				ticket.TypedLeftOut++
				continue
			}
			kept = append(kept, edit)
		}
		ticket.Edits = kept
	}
	if ticket.Pivot == nil {
		return ticket
	}
	measures, defaults, hidden := []model.AggregateMeasure{}, []string{}, map[int]string{}
	read := func(r restrictions, labels map[string]string, list []model.AggregateMeasure) {
		for _, measure := range list {
			if measure.When != nil && r.withheld(measure.When.Column) {
				hidden[len(measures)] = " where " + valueNotKept(fieldName(labels, measure.When.Column))
			}
			measures, defaults = append(measures, measure), append(defaults, defaultHeading(measure, labels))
		}
	}
	read(own, ticket.Labels, ticket.Pivot.Measures)
	if compare := ticket.PivotOptions.Compare; compare != nil {
		read(comparedRestrictionsOf(ticket), ticket.CompareLabels, compare.Measures)
	}
	if len(hidden) == 0 {
		return ticket
	}
	// plain is a heading without the condition of the value at `index`. One a
	// person typed may hold its value too, and then gives way to the default.
	plain := func(name string, index int) string {
		if before, _, found := strings.Cut(name, " where "); found {
			return before + hidden[index]
		}
		when := measures[index].When
		for _, value := range append([]string{when.Value, when.ValueTo}, when.Values...) {
			if value = plainField(value); value != "" && strings.Contains(plainField(name), value) {
				name = ""
			}
		}
		return firstNonEmpty(name, defaults[index]+hidden[index])
	}
	names := make([]string, len(ticket.Pivot.Measures))
	copy(names, ticket.MeasureNames)
	for index := range names {
		if hidden[index] != "" {
			names[index] = plain(names[index], index)
		}
	}
	ticket.MeasureNames = names
	values := slices.Clone(ticket.PivotOptions.Values)
	for at, value := range values {
		if hidden[value.Measure] != "" {
			values[at].Name = plain(values[at].Name, value.Measure)
		}
		if value.Kind != "" && hidden[value.CompareTo] != "" {
			values[at].Name = plain(values[at].Name, value.CompareTo)
		}
	}
	ticket.PivotOptions.Values = values
	if chart := ticket.PivotOptions.Chart; chart != nil {
		copied := *chart
		for index := range hidden {
			for _, title := range []*string{&copied.Title, &copied.XTitle, &copied.YTitle} {
				if *title != "" {
					*title = plain(*title, index)
				}
			}
		}
		ticket.PivotOptions.Chart = &copied
	}
	return ticket
}
