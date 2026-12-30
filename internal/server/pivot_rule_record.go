package server

import (
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// A pivot's Top N or value filter keeps only some of its rows. It is no
// filter of the rows read, so everything that describes a file says it apart:
// the record, the email and a run's details each have a "Rows kept" line, and
// none calls the file complete without it.

const (
	rowsKeptItem       = "Rows kept"
	partialPeriodsItem = "Partial periods"
	allIncludedItem    = "All matching rows included"
	// partialLeftOut begins the Partial periods line when some are left out.
	partialLeftOut = "left out: "
)

// pivotRule is the Top N or value filter of a pivot export.
type pivotRule struct {
	limit     int
	bottom    bool
	operator  string
	threshold string
	// value heads the value it ranks by; withheld says that its threshold is
	// not told, as the value reads a restricted column.
	value    string
	withheld bool
	// rows name what it keeps ("Restaurant"), and depth is how many row fields
	// it takes to name one; within is the field each group of them is under.
	rows   string
	depth  int
	within string
	// laidOnly says it ranks a value as it is shown, which is worked out only
	// in a file laid out as the pivot is.
	laidOnly bool
	// other is "group" for an Other line in each group, "all" for one line.
	other string
}

// pivotRuleOf is the rule of a pivot export, and whether it has one.
func pivotRuleOf(ticket model.ExportTicket) (pivotRule, bool) {
	pivot := ticket.Pivot
	if pivot == nil || len(pivot.Rows) == 0 {
		return pivotRule{}, false
	}
	layout := ticket.PivotOptions.Layout
	var rule pivotRule
	var threshold float64
	field, percent := "", false
	summaries := []int{}
	switch order, own := layout.Order, pivot.RowRule; {
	case own != nil && (own.Limit > 0 || strings.TrimSpace(own.Operator) != ""):
		rule = pivotRule{limit: own.Limit, bottom: own.Direction == "asc", operator: own.Operator, value: valueHeading(ticket, own.MeasureIndex)}
		threshold, field, summaries = own.Value, own.Field, append(summaries, own.MeasureIndex)
	case order.Keeps() && order.Value >= 0 && order.Value < len(ticket.PivotOptions.Values):
		value := ticket.PivotOptions.Values[order.Value]
		rule = pivotRule{limit: order.Limit, bottom: order.Direction == "asc", operator: order.Operator, value: firstNonEmpty(value.Name, valueHeading(ticket, value.Measure)), laidOnly: true}
		threshold, field, summaries = order.Threshold, order.Field, append(summaries, value.Measure)
		if value.Kind != "" {
			summaries = append(summaries, value.CompareTo)
			percent = strings.HasPrefix(model.BaseKind(value.Kind), "percent")
		}
	default:
		return pivotRule{}, false
	}
	rule.value = model.PlainName(rule.value)
	rule.threshold = groupedNumber(threshold)
	if percent {
		rule.threshold = groupedNumber(threshold*100) + "%"
	}
	own, compared := restrictionsOf(ticket), comparedRestrictionsOf(ticket)
	for _, index := range summaries {
		of, measure, ok := own, model.AggregateMeasure{}, true
		if index < len(pivot.Measures) {
			measure = pivot.Measures[max(0, index)]
		} else if compare := ticket.PivotOptions.Compare; compare != nil && index-len(pivot.Measures) < len(compare.Measures) {
			of, measure = compared, compare.Measures[index-len(pivot.Measures)]
		} else {
			ok = false
		}
		if ok && (of.withheld(measure.Column) || of.withheld(measure.Denominator) || (measure.When != nil && of.withheld(measure.When.Column))) {
			rule.withheld = true
		}
	}
	rule.depth = len(pivot.Rows)
	rule.rows = strings.Join(fieldNames(ticket.Labels, pivot.Rows), " · ")
	if field != "" {
		rule.depth = ruledDepth(pivot.Rows, field) + 1
		rule.rows = fieldName(ticket.Labels, pivot.Rows[rule.depth-1])
		if rule.depth > 1 {
			rule.within = fieldName(ticket.Labels, pivot.Rows[rule.depth-2])
		}
	}
	switch {
	case !laidOutAs(ticket.Format, ticket):
	case pivot.OtherLevel() > 0:
		rule.other = "group"
	case layout.Other && !layout.HideGrandTotalRow:
		rule.other = "all"
	}
	return rule, true
}

// valueHeading heads a value read, by its place among the pivot's and then the
// compared table's, as the file does.
func valueHeading(ticket model.ExportTicket, index int) string {
	for _, value := range ticket.PivotOptions.Values {
		if value.Measure == index && value.Kind == "" && value.Name != "" {
			return value.Name
		}
	}
	if index >= 0 && index < len(ticket.MeasureNames) && ticket.MeasureNames[index] != "" {
		return ticket.MeasureNames[index]
	}
	if index >= 0 && index < len(ticket.Pivot.Measures) {
		return defaultHeading(ticket.Pivot.Measures[index], ticket.Labels)
	}
	if compare := ticket.PivotOptions.Compare; compare != nil && index >= len(ticket.Pivot.Measures) && index-len(ticket.Pivot.Measures) < len(compare.Measures) {
		return defaultHeading(compare.Measures[index-len(ticket.Pivot.Measures)], ticket.CompareLabels)
	}
	return fmt.Sprintf("value %d", index+1)
}

// groupedNumber is a number as a person typed it, grouped in thousands:
// "305,960,000", "-2.5".
func groupedNumber(value float64) string {
	value = fifteenDigits(value)
	text := strconv.FormatFloat(math.Abs(value), 'f', -1, 64)
	_, fraction, _ := strings.Cut(text, ".")
	text = groupedDecimal(math.Abs(value), len(fraction))
	if value < 0 {
		return "-" + text
	}
	return text
}

// text words the rule: "Top 10 Restaurant by Sum of Transactions, only where
// it is greater than 305,960,000".
func (rule pivotRule) text() string {
	each := ""
	if rule.within != "" {
		each = " in each " + rule.within
	}
	test := ""
	if rule.operator != "" {
		test = operatorWords(rule.operator) + " " + rule.threshold
		if rule.withheld {
			test = "passes a value filter (value not kept)"
		}
	}
	if rule.limit == 0 {
		return fmt.Sprintf("Only %s%s where %s %s", rule.rows, each, rule.value, test)
	}
	end := "Top"
	if rule.bottom {
		end = "Bottom"
	}
	text := fmt.Sprintf("%s %d %s%s by %s", end, rule.limit, rule.rows, each, rule.value)
	if test != "" {
		text += ", only where it " + test
	}
	return text
}

// rankedFieldText says which of a file's row fields is in the order of the
// value its Top N or value filter ranks, when the others follow their labels.
func rankedFieldText(ticket model.ExportTicket) string {
	rows := ticket.Pivot.Rows
	if len(rows) < 2 || !keepsWarehouseRank(ticket) {
		return ""
	}
	if ticket.Pivot.RowRule.Field == "" {
		return "across all groups"
	}
	at := ruledDepth(rows, ticket.Pivot.RowRule.Field)
	return fieldNames(ticket.Labels, rows[at:at+1])[0] + " only; the other fields A to Z"
}

// ruleLeavesOut says what of a pivot's own rule leaves rows out, to end a
// sentence: "the Top 2 leaves out". A filter on the source's rows is none: the
// total does not cover what that leaves out.
func ruleLeavesOut(ticket model.ExportTicket) string {
	rule, ok := pivotRuleOf(ticket)
	if !ok {
		return ""
	}
	end := "Top"
	if rule.bottom {
		end = "Bottom"
	}
	switch {
	case rule.limit == 0:
		return "the value filter leaves out"
	case rule.operator == "":
		return fmt.Sprintf("the %s %d leaves out", end, rule.limit)
	}
	return fmt.Sprintf("the %s %d and the value filter leave out", end, rule.limit)
}

// ruleCountOf is what a file's stream knows of its rule once it is read.
func ruleCountOf(stream model.ExportStream) (model.RuleCount, bool) {
	if counter, ok := stream.(model.RuleCounter); ok {
		return counter.RuleCount()
	}
	return model.RuleCount{}, false
}

// ruleApplied says whether the file leaves rows out by the rule. stream is nil
// before the file is written.
func (rule pivotRule) applied(ticket model.ExportTicket, stream model.ExportStream) bool {
	if !rule.laidOnly {
		return true
	}
	if stream == nil {
		return laidOutAs(ticket.Format, ticket)
	}
	laid, ok := stream.(*model.SliceExportStream)
	return ok && laid.Rule != nil
}

// rowsKeptText says which of its rows a pivot's file has, or "" when it has
// them all: the rule and, once the file is written, the rows kept of how many,
// where the others went and what became of a tie at the edge.
func rowsKeptText(ticket model.ExportTicket, stream model.ExportStream) string {
	rule, ok := pivotRuleOf(ticket)
	if !ok {
		return ""
	}
	text := rule.text()
	if !rule.applied(ticket, stream) {
		return "every row: the pivot's own rule (" + text + ") ranks a value as it is shown, which this file does not apply"
	}
	count, counted := ruleCountOf(stream)
	switch {
	case counted && count.Kept >= 0 && count.Left != nil && *count.Left == 0:
		return fmt.Sprintf("%s; all %s kept, none left out", text, groupDigits(count.Kept))
	case counted && count.Kept >= 0 && count.Left != nil:
		text += fmt.Sprintf("; %s kept of %s", groupDigits(count.Kept), groupDigits(count.Kept+*count.Left))
	case counted && count.Kept >= 0:
		text += fmt.Sprintf("; %s kept", groupDigits(count.Kept))
	}
	switch rule.otherIn(stream) {
	case "group":
		text += "; the rest of each " + rule.within + " is added up in its Other line"
	case "all":
		text += "; the others are added up in the Other line"
	default:
		text += "; the others are not in the file"
	}
	if rule.limit > 0 {
		switch {
		case !counted || count.Tied == nil:
			text += "; a tie for the last place goes by label order"
		case *count.Tied == 1:
			text += fmt.Sprintf("; 1 other ties with the %s, left out by label order", ordinalText(rule.limit))
		case *count.Tied > 1:
			text += fmt.Sprintf("; %s more tie with the %s, left out by label order", groupDigits(*count.Tied), ordinalText(rule.limit))
		}
	}
	return text
}

// otherIn is where the rows left out are added up: as asked, once the file is
// known to have such a line.
func (rule pivotRule) otherIn(stream model.ExportStream) string {
	if stream != nil {
		if laid, ok := stream.(*model.SliceExportStream); !ok || laid.OtherLines == 0 {
			return ""
		}
	}
	return rule.other
}

// ordinalText is 1st, 2nd, 3rd, 4th … 11th, 12th, 13th, 21st.
func ordinalText(number int) string {
	suffix := "th"
	if tens := number % 100; tens < 11 || tens > 13 {
		switch number % 10 {
		case 1:
			suffix = "st"
		case 2:
			suffix = "nd"
		case 3:
			suffix = "rd"
		}
	}
	return strconv.Itoa(number) + suffix
}

// allIncludedText answers "All matching rows included": a plain yes only when
// the file has a line for every row that matched.
func allIncludedText(ticket model.ExportTicket, lines [][2]string, stream model.ExportStream) string {
	text := ownRowsIncluded(ticket, lines, stream)
	if leftOutOf(stream) == "" {
		return text
	}
	// Every row of its own table: what only the other one has is not here.
	table := ticket.Pivot.Source[strings.LastIndex(ticket.Pivot.Source, ".")+1:]
	return text + map[bool]string{true: " for " + table, false: ""}[text == "yes"] + "; not what only the compared table has (see " + leftOutItem + ")"
}

// ownRowsIncluded is that answer for the pivot's own table.
func ownRowsIncluded(ticket model.ExportTicket, lines [][2]string, stream model.ExportStream) string {
	if stream.Truncated() {
		return "no: stopped at the row limit"
	}
	read := "every matching source row was read"
	periods := slices.ContainsFunc(lines, func(line [2]string) bool {
		return line[0] == partialPeriodsItem && strings.HasPrefix(line[1], partialLeftOut)
	})
	if periods {
		read = "only the matching source rows of whole periods were read (see " + partialPeriodsItem + ")"
	}
	if rule, ok := pivotRuleOf(ticket); ok && rule.applied(ticket, stream) {
		count, counted := ruleCountOf(stream)
		switch {
		case counted && count.Left != nil && *count.Left == 0:
		case rule.otherIn(stream) != "":
			return "in part: " + read + ", but the pivot's own rule keeps some of its rows and only adds up the others as Other (see " + rowsKeptItem + ")"
		default:
			return "no: " + read + ", but the pivot's own rule leaves some of its rows out of the file (see " + rowsKeptItem + ")"
		}
	}
	if periods {
		return "in part: " + read
	}
	return "yes"
}

// narrowedLines are what a message says a file was narrowed by, a line each:
// its search and filters, the pivot's own rule, and partial periods left out.
func narrowedLines(ticket model.ExportTicket, notes [][2]string, stream model.ExportStream) string {
	var lines []string
	if text := filteredText(ticket); text != "" {
		lines = append(lines, text)
	}
	if text := notReachedText(ticket); text != "" {
		lines = append(lines, text)
	}
	if text := parentTotalsAbsentText(ticket); text != "" {
		lines = append(lines, text)
	}
	if text := periodGapsOf(stream); text != "" {
		lines = append(lines, "There are "+text+".")
	}
	if text := leftOutOf(stream); text != "" {
		lines = append(lines, text)
	}
	if text := ticket.ComparedLeftOut.Text(); text != "" && ticket.Pivot != nil {
		lines = append(lines, text)
	}
	if text := rowsKeptText(ticket, stream); text != "" {
		lines = append(lines, rowsKeptItem+": "+text)
	}
	if text := smallGroupsText(ticket, stream); text != "" {
		lines = append(lines, smallGroupsItem+": "+text)
	}
	for _, note := range notes {
		if note[0] == partialPeriodsItem && strings.HasPrefix(note[1], partialLeftOut) {
			lines = append(lines, partialPeriodsItem+" "+note[1])
			break
		}
	}
	for _, note := range notes {
		if note[0] == monthsSharedItem {
			lines = append(lines, note[1])
			break
		}
	}
	return strings.Join(lines, "\n")
}

// functionWords is a value's function as it is read: "25th percentile", not p25.
func functionWords(function string) string {
	if at, ok := model.Percentiles[function]; ok {
		return fmt.Sprintf("%.0fth percentile", at*100)
	}
	return function
}

// measureText names a value as it is read, with what narrows it: "sum of Net
// sales where Region equals West", "ratio of Net sales to Transactions".
func measureText(measure model.AggregateMeasure, labels map[string]string, restricted restrictions) string {
	text := functionWords(measure.Function)
	if measure.Column != "" {
		text += " of " + fieldName(labels, measure.Column)
	}
	if measure.Denominator != "" {
		text += " to " + fieldName(labels, measure.Denominator)
	}
	if rule, ok := model.MeasureTimeRules[measure.TimeRule]; ok {
		text += " (" + rule + " of " + fieldName(labels, measure.TimeColumn) + ")"
	}
	if measure.When != nil {
		text += " where " + filterText(labels, restricted, *measure.When)
	}
	return text
}

// parentTotalsAbsentText says that a file of one line per cell (JSON Lines,
// Parquet) has none of the
// totals its shares are of, such as each group's share of the whole, or "".
func parentTotalsAbsentText(ticket model.ExportTicket) string {
	if ticket.Pivot == nil || ticket.Format == "" || laidOutAs(ticket.Format, ticket) ||
		!slices.ContainsFunc(ticket.PivotOptions.Values, func(value model.PivotExportValue) bool { return model.ParentKinds[value.Kind] }) {
		return ""
	}
	return "Subtotals and the grand total, with each group's own share, are not in this file: an Excel file has them"
}

// totalsLeftOutText names the totals an Excel pivot is laid out without, or "".
func totalsLeftOutText(ticket model.ExportTicket) string {
	layout := ticket.PivotOptions.Layout
	var left []string
	if layout.HideSubtotals && len(ticket.Pivot.Rows) > 1 {
		left = append(left, "the subtotals")
	}
	if layout.HideGrandTotalRow && len(ticket.Pivot.Rows) > 0 {
		left = append(left, "the grand total row")
	}
	if layout.HideGrandTotalColumn && len(ticket.Pivot.Columns) > 0 {
		left = append(left, "the grand total column")
	}
	return andList(left)
}
