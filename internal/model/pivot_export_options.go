package model

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// PivotExportOptions make a full pivot export match the pivot as it is shown,
// not only the cells the warehouse returns: partial periods left out, and the
// value columns the pivot shows, each named and shown as it is there.
type PivotExportOptions struct {
	// WholePeriods leaves out the partial weeks, months, quarters or years at
	// the ends of the data. They are worked out again each time the file is
	// written, so a scheduled export follows the data as it grows.
	WholePeriods bool `json:"wholePeriods,omitempty"`
	// LatestPeriods, with WholePeriods, keeps only the latest that many whole
	// periods (1 for the latest whole month, 2 for it and the one before); 0
	// keeps them all.
	LatestPeriods int `json:"latestPeriods,omitempty"`
	// Values are the value columns to write, in order. A pivot can show one
	// summary twice (a sum, and the same sum as a % difference), and the
	// warehouse reads it once. With none, each summary is written as it is.
	Values []PivotExportValue `json:"values,omitempty"`
	// Compare is the pivot of a second table (targets, a budget) whose values
	// the pivot shows beside its own: the same fields in the same order, by
	// that table's names. Its summaries follow the pivot's in the numbering
	// Values use, so a value can be a % of a target.
	Compare *PivotSpec `json:"compare,omitempty"`
	// Layout is how an Excel file lays the pivot out, as it is shown: which
	// totals it has and where its subtotals sit. Text files have one line
	// per cell.
	Layout PivotExportLayout `json:"layout,omitzero"`
	// Chart is the chart shown with the pivot, drawn in an Excel file beside
	// it from its cells, so a scheduled file's chart follows the new data.
	Chart *PivotExportChart `json:"chart,omitempty"`
}

// PivotExportChart is a chart an Excel file draws from the pivot it holds.
type PivotExportChart struct {
	// Type is how it is drawn: bar, horizontal_bar, stacked_bar, line, pie
	// or donut, as the chart is on screen.
	Type string `json:"type"`
	// Title is the chart's heading; empty means none.
	Title string `json:"title,omitempty"`
	// TitlePeriods ends the heading with the periods the chart covers across
	// the pivot's columns (Aug 2026 and Sep 2026), as the default title on
	// screen does: worked out for each file, so a schedule names its own.
	TitlePeriods bool `json:"titlePeriods,omitempty"`
	// Value is the value plotted: its place among the values written (Values),
	// or among the pivot's summaries when Values is empty.
	Value int `json:"value"`
	// Lines are values also plotted as lines: over a bar chart's bars (a
	// combo chart), or beside a line chart's own, by the same numbering as
	// Value.
	Lines []int `json:"lines,omitempty"`
	// Target is the chart's target, drawn as a dashed line across it.
	Target *float64 `json:"target,omitempty"`
	// Sorted says the chart on screen orders its bars largest first; the
	// file's chart follows the sheet, so its record says so.
	Sorted bool `json:"sorted,omitempty"`
	// Area fills the space under a line chart's lines (an area chart).
	Area bool `json:"area,omitempty"`
	// XTitle and YTitle title the category and value axes; empty means none.
	XTitle string `json:"xTitle,omitempty"`
	YTitle string `json:"yTitle,omitempty"`
	// Switched draws the column labels (the months) along the axis and a
	// series for each row (each region), as Switch rows/columns does on screen.
	Switched bool `json:"switched,omitempty"`
	// Secondary measures the values drawn as lines (Lines) on an axis of
	// their own at the right.
	Secondary bool `json:"secondary,omitempty"`
	// LeaveOutOther draws the rows kept without the Other line, as the chart
	// on screen does when Include Other is cleared.
	LeaveOutOther bool `json:"leaveOutOther,omitempty"`
	// Labels says the chart on screen shows data labels, for its picture in
	// a scheduled email.
	Labels bool `json:"labels,omitempty"`
	ChartLook
}

// MaximumChartAxisTitle is how many characters an axis title may have.
const MaximumChartAxisTitle = 60

// Name is the chart's kind as the file's record names it: Area for a line
// chart drawn filled, else its type's name.
func (chart PivotExportChart) Name() string {
	if chart.Type == "line" && chart.Area {
		return "Area"
	}
	return PivotExportChartTypes[chart.Type]
}

// MaximumPivotExportChartLines is how many values a combo chart draws as lines.
const MaximumPivotExportChartLines = 4

// PivotExportChartTypes are the charts an Excel file can draw, by name.
var PivotExportChartTypes = map[string]string{
	"bar": "Bar", "horizontal_bar": "Horizontal bar", "stacked_bar": "Stacked bar",
	"line": "Line", "pie": "Pie", "donut": "Donut",
}

// Summaries is how many summaries Values may name: the pivot's, then the
// compared table's.
func (options PivotExportOptions) Summaries(pivot PivotSpec) int {
	if options.Compare == nil {
		return len(pivot.Measures)
	}
	return len(pivot.Measures) + len(options.Compare.Measures)
}

// ValidateComparedPivot checks a compared table's pivot: a valid pivot with
// as many row and column fields as the pivot it is matched to.
func ValidateComparedPivot(pivot PivotSpec, compare *PivotSpec) error {
	if compare == nil {
		return nil
	}
	if strings.TrimSpace(compare.Source) == "" {
		return errors.New("a compared table must be named")
	}
	if len(compare.Rows) != len(pivot.Rows) || len(compare.Columns) != len(pivot.Columns) {
		return errors.New("a compared table's pivot must match each row and column field of the pivot")
	}
	if compare.Search != "" || len(compare.CalculatedColumns) > 0 || compare.RowRule != nil {
		return errors.New("a compared table's pivot takes only fields, filters and values")
	}
	// The table beside a pivot that hides small groups hides its own, over its
	// own fields.
	compare.HideSmall = nil
	if pivot.HideSmall != nil {
		if strings.EqualFold(strings.TrimSpace(compare.Source), strings.TrimSpace(pivot.Source)) {
			return errors.New("a pivot that hides small groups cannot be compared with its own table: two views of the same rows can give a hidden one away")
		}
		compare.HideSmall = &PivotSmallGroups{Below: pivot.HideSmall.Below}
	}
	return ValidatePivotSpec(compare)
}

// PivotExportValue is one value column of a pivot export: the summary it
// shows (an index into the pivot's measures), its header, and how it is
// shown. Kind is "" (as it is) or one of ExportedShowAsKinds, against the
// summary CompareTo.
type PivotExportValue struct {
	Measure   int    `json:"measure"`
	Name      string `json:"name,omitempty"`
	Kind      string `json:"kind,omitempty"`
	CompareTo int    `json:"compareTo,omitempty"`
	// Code is how a spreadsheet shows the column's numbers, as the pivot
	// shows them: a number format code such as `"$"#,##0.00` or `0.0%`.
	Code string `json:"code,omitempty"`
	// Flag, on a value shown against another (attainment against a target),
	// asks an Excel file for the pivot's F or U beside it.
	Flag *PivotExportFlag `json:"flag,omitempty"`
}

// PivotExportFlag is how the pivot marks a value against another: favourable
// when it is higher ("higher", like sales) or lower ("lower", like cost), or
// never marked ("neither", like a headcount), with
// no mark within Tolerance percent of the other (on plan) or for a change
// smaller than Zero, which shows as none at the value's precision.
type PivotExportFlag struct {
	Direction string  `json:"direction"`
	Tolerance float64 `json:"tolerance,omitempty"`
	Zero      float64 `json:"zero,omitempty"`
}

// Mark is the flag of a value against its base, "better", "worse" or "" (none, on
// plan, a change too small to show, or nothing to compare), as the pivot
// marks it. kind is the way the value is shown.
func (flag PivotExportFlag) Mark(kind string, value, base float64) string {
	difference := value - base
	if flag.Direction == "neither" || base == 0 || difference == 0 || math.IsNaN(difference) || math.IsInf(difference, 0) {
		return ""
	}
	if flag.Tolerance > 0 && math.Abs(difference/base)*100 <= flag.Tolerance {
		return ""
	}
	shown := math.Abs(difference)
	if kind = BaseKind(kind); kind == "percentOfValue" || kind == "percentDiffFromValue" {
		shown = math.Abs(difference / base)
	}
	if shown < flag.Zero {
		return ""
	}
	if (flag.Direction == "lower") == (difference < 0) {
		return "better"
	}
	return "worse"
}

// maximumFormatCodeLength bounds a value column's number format code.
const maximumFormatCodeLength = 120

// validFormatCode is whether a number format code holds only what number
// formats are made of: digit places, separators, signs, brackets, spacing
// marks and quoted text. A code is only ever written into a file's styles,
// escaped, never evaluated.
func validFormatCode(code string) bool {
	if utf8.RuneCountInString(code) > maximumFormatCodeLength || strings.Count(code, `"`)%2 != 0 {
		return false
	}
	quoted, bracketed := false, false
	for _, r := range code {
		if r == '"' && !bracketed {
			quoted = !quoted
			continue
		}
		if quoted {
			if r < 0x20 {
				return false
			}
			continue
		}
		// A colour or condition in brackets, such as [Red] or [<0].
		if r == '[' || r == ']' {
			bracketed = r == '['
			continue
		}
		if bracketed {
			if !unicode.IsLetter(r) && !unicode.IsDigit(r) && !strings.ContainsRune("<>=.-$", r) {
				return false
			}
			continue
		}
		if !strings.ContainsRune(`0#?.,%$-+()_*;: /E@\[]ABDGHMSYdhmsy`, r) && r != '–' {
			return false
		}
	}
	return true
}

// PivotExportLayout is the pivot's layout switches, each off unless sent: a
// pivot shows its subtotals and grand totals, subtotals over their group.
type PivotExportLayout struct {
	HideSubtotals        bool   `json:"hideSubtotals,omitempty"`
	HideGrandTotalRow    bool   `json:"hideGrandTotalRow,omitempty"`
	HideGrandTotalColumn bool   `json:"hideGrandTotalColumn,omitempty"`
	SubtotalsAt          string `json:"subtotalsAt,omitempty"`
	// Order is the order of the rows when the pivot is sorted by a value: each
	// group's rows by that value as written, under one column or in total, so
	// a scheduled file ranks the rows again on each run. LabelOrder is "desc"
	// for labels Z to A; without either, rows follow their labels A to Z.
	Order      *PivotExportOrder `json:"order,omitempty"`
	LabelOrder string            `json:"labelOrder,omitempty"`
	// Other adds up the rows a Top N or value filter leaves out as one Other
	// line above the grand total, as the pivot shows it.
	Other bool `json:"other,omitempty"`
	// Flat ranks the innermost rows as one list, across their groups, when
	// subtotals are hidden ("Sort as one list"): each row names its groups.
	Flat bool `json:"flat,omitempty"`
}

// PivotExportOrder sorts a pivot's rows by Value, an index into the value
// columns written, "asc" or "desc". Column is the column's labels (Dec 2025),
// as the pivot read them; with none the rows sort by their totals.
//
// Limit and Operator with Threshold keep only some rows by that value as
// written, as the pivot's Top N and value filter do when they rank a value
// shown as something other than its amount (a % difference from the target),
// which the warehouse cannot rank: whole rows across the pivot, or with Field
// the items of that row field within each item above it.
type PivotExportOrder struct {
	Value     int    `json:"value"`
	Direction string `json:"direction"`
	// Shown is the order the rows Limit keeps are written in, when that is not
	// the one they are ranked in: a Top 10, smallest first.
	Shown     string  `json:"shown,omitempty"`
	Column    []any   `json:"column,omitempty"`
	Limit     int     `json:"limit,omitempty"`
	Operator  string  `json:"operator,omitempty"`
	Threshold float64 `json:"threshold,omitempty"`
	Field     string  `json:"field,omitempty"`
}

// Written is the direction the rows are written in.
func (order PivotExportOrder) Written() string {
	if order.Shown != "" {
		return order.Shown
	}
	return order.Direction
}

// Keeps says whether the order keeps only some rows.
func (order *PivotExportOrder) Keeps() bool {
	return order != nil && (order.Limit > 0 || order.Operator != "")
}

// Passes says whether a row's value passes the order's value filter.
func (order PivotExportOrder) Passes(value float64) bool {
	return ruleKeeps(&PivotRowRule{Operator: order.Operator, Value: order.Threshold}, value)
}

// maximumOrderColumnLabels bounds the labels of the column a pivot sorts by.
const maximumOrderColumnLabels = 8

// MaximumPivotExportValues bounds the value columns of one export.
const MaximumPivotExportValues = 24

// ExportedShowAsKinds are the ways of showing a value that an export can
// write: each needs only another summary of the same line. Other kinds
// (running totals, shares of a row) depend on lines around it, so the browser
// asks for those values as they are and says so in their headers.
var ExportedShowAsKinds = map[string]string{
	"diffFromValue":        "difference from",
	"percentDiffFromValue": "% difference from",
	"percentOfValue":       "% of",
}

// PreviousColumnKinds are the ways of showing a value against the same value
// in the column before it (last month against this one), with the way of
// showing against another value each is worked out as. Only a file laid out
// as the pivot is shown has columns to compare; one line per cell writes
// them as plain values.
var PreviousColumnKinds = map[string]string{
	"diffFromPreviousColumn":        "diffFromValue",
	"percentDiffFromPreviousColumn": "percentDiffFromValue",
}

// PreviousRowKinds are the ways of showing a value against the same value
// in the row before it, along the innermost row field (this week against
// last). A file laid out as shown works them out down its rows: periods
// against the period before, whatever the order; other rows against the one
// above. One line per cell writes them as plain values.
var PreviousRowKinds = map[string]string{
	"diffFromPreviousRow":        "diffFromValue",
	"percentDiffFromPreviousRow": "percentDiffFromValue",
}

// IsPreviousKind says a value is shown against itself a column or a row
// before.
func IsPreviousKind(kind string) bool {
	_, column := PreviousColumnKinds[kind]
	_, row := PreviousRowKinds[kind]
	return column || row
}

// ShareKinds are the ways of showing a value as a share of a total: of the
// grand total, of its row's or its column's total, or of the group one level
// above its row or column (ParentKinds). A file laid out
// as the pivot is shown works them out from its totals. Any other file
// leaves them out (LeftOutKind), as their amounts may be what the pivot was
// set up to keep back, such as pay shown only as a share.
var ShareKinds = map[string]bool{"percentOfGrand": true, "percentOfRow": true, "percentOfColumn": true, "percentOfParentRow": true, "percentOfParentColumn": true}

// ParentKinds are the shares of the group one level above: of a row's outer
// row field, or of its column's outer column field.
var ParentKinds = map[string]bool{"percentOfParentRow": true, "percentOfParentColumn": true}

// LeftOutKind is a value column written blank: a share in a file with one
// line per cell, which has no totals to divide by. Its heading says so.
const LeftOutKind = "leftOut"

// IsShareOrLeftOut says a value column never holds its amount.
func IsShareOrLeftOut(kind string) bool {
	return ShareKinds[kind] || kind == LeftOutKind
}

// BaseKind is how a value shown against another is worked out: a value
// shown against the previous column is worked out as against another value.
func BaseKind(kind string) string {
	if base, ok := PreviousColumnKinds[kind]; ok {
		return base
	}
	if base, ok := PreviousRowKinds[kind]; ok {
		return base
	}
	return kind
}

// ValidatePivotExportOptions checks the options of an export of a pivot with
// `measures` summaries (its own and a compared table's), and trims the value
// names.
func ValidatePivotExportOptions(options *PivotExportOptions, measures int) error {
	if options.LatestPeriods < 0 || options.LatestPeriods > MaximumLatestPeriods {
		return fmt.Errorf("keep the latest 1 to %d whole periods", MaximumLatestPeriods)
	}
	if options.LatestPeriods > 0 && !options.WholePeriods {
		return errors.New("the latest whole periods are kept only when partial periods are left out")
	}
	if at := options.Layout.SubtotalsAt; at != "" && at != "top" && at != "bottom" {
		return errors.New("subtotals sit at the top or the bottom of their group")
	}
	if order := options.Layout.LabelOrder; order != "" && order != "asc" && order != "desc" {
		return errors.New("labels sort A to Z or Z to A")
	}
	if order := options.Layout.Order; order != nil {
		written := measures
		if len(options.Values) > 0 {
			written = len(options.Values)
		}
		if order.Value < 0 || order.Value >= written || (order.Direction != "asc" && order.Direction != "desc") {
			return errors.New("rows sort by one of the values written, largest or smallest first")
		}
		if order.Shown != "" && order.Shown != "asc" && order.Shown != "desc" {
			return errors.New("the rows kept are written largest or smallest first")
		}
		if len(order.Column) > maximumOrderColumnLabels {
			return errors.New("rows sort under one column of the pivot")
		}
		if order.Limit < 0 || order.Limit > maximumPivotRankLimit || !knownRuleOperator(order.Operator) || math.IsNaN(order.Threshold) || math.IsInf(order.Threshold, 0) || utf8.RuneCountInString(order.Field) > 255 {
			return errors.New("rows are kept by a top or bottom count, or a value filter, on a value written")
		}
		for _, label := range order.Column {
			switch value := label.(type) {
			case nil, bool, float64:
			case string:
				if utf8.RuneCountInString(value) > 200 {
					return errors.New("a column label may be at most 200 characters")
				}
			default:
				return errors.New("a column label is text, a number or blank")
			}
		}
	}
	if len(options.Values) > MaximumPivotExportValues {
		return fmt.Errorf("an export can have at most %d value columns", MaximumPivotExportValues)
	}
	if chart := options.Chart; chart != nil {
		written := measures
		if len(options.Values) > 0 {
			written = len(options.Values)
		}
		if _, ok := PivotExportChartTypes[chart.Type]; !ok {
			return fmt.Errorf("an Excel file cannot draw a %q chart", chart.Type)
		}
		if chart.Value < 0 || chart.Value >= written {
			return errors.New("a chart plots one of the values written")
		}
		if chart.Area && chart.Type != "line" {
			return errors.New("only a line chart is drawn as an area")
		}
		if len(chart.Lines) > 0 && chart.Type != "bar" && chart.Type != "line" {
			return errors.New("only a bar or line chart draws values as lines")
		}
		if len(chart.Lines) > MaximumPivotExportChartLines {
			return fmt.Errorf("a chart draws at most %d values as lines", MaximumPivotExportChartLines)
		}
		for _, line := range chart.Lines {
			if line < 0 || line >= written || line == chart.Value {
				return errors.New("a chart's lines are other values written")
			}
		}
		if chart.Target != nil && (math.IsNaN(*chart.Target) || math.IsInf(*chart.Target, 0)) {
			return errors.New("a chart's target is a number")
		}
		chart.Title = strings.TrimSpace(chart.Title)
		if utf8.RuneCountInString(chart.Title) > 200 {
			return errors.New("a chart title may be at most 200 characters")
		}
		chart.XTitle, chart.YTitle = strings.TrimSpace(chart.XTitle), strings.TrimSpace(chart.YTitle)
		if utf8.RuneCountInString(chart.XTitle) > MaximumChartAxisTitle || utf8.RuneCountInString(chart.YTitle) > MaximumChartAxisTitle {
			return fmt.Errorf("an axis title may be at most %d characters", MaximumChartAxisTitle)
		}
		if (chart.XTitle != "" || chart.YTitle != "") && (chart.Type == "pie" || chart.Type == "donut") {
			return errors.New("a pie or donut chart has no axes to title")
		}
		if err := chart.ChartLook.validate(chart.Type); err != nil {
			return err
		}
	}
	for index := range options.Values {
		value := &options.Values[index]
		if value.Measure < 0 || value.Measure >= measures {
			return errors.New("a value column must name a value of the pivot")
		}
		value.Name = PlainName(value.Name)
		if utf8.RuneCountInString(value.Name) > 80 {
			return errors.New("a value name may be at most 80 characters")
		}
		if value.Code = strings.TrimSpace(value.Code); value.Code != "" && !validFormatCode(value.Code) {
			return errors.New("a value column's number format is not one a spreadsheet can show")
		}
		if value.Kind == "" {
			value.CompareTo = 0
			continue
		}
		previous := IsPreviousKind(value.Kind)
		if _, ok := ExportedShowAsKinds[value.Kind]; !ok && !previous && !IsShareOrLeftOut(value.Kind) {
			return fmt.Errorf("an export cannot show a value as %q", value.Kind)
		}
		if IsShareOrLeftOut(value.Kind) {
			// Of a total of itself, with no F or U.
			value.CompareTo, value.Flag = value.Measure, nil
		} else if previous {
			// Against itself, a column before.
			value.CompareTo = value.Measure
		} else if value.CompareTo < 0 || value.CompareTo >= measures || value.CompareTo == value.Measure {
			return errors.New("a value shown against another value must name another value of the pivot")
		}
		if flag := value.Flag; flag != nil {
			if flag.Direction != "higher" && flag.Direction != "lower" && flag.Direction != "neither" {
				return errors.New("a value's flag is favourable when it is higher, when it is lower or neither")
			}
			if !(flag.Tolerance >= 0 && flag.Tolerance <= 100) || !(flag.Zero >= 0 && flag.Zero < 1e15) {
				return errors.New("a value's on-plan band is 0 to 100 percent")
			}
		}
	}
	return nil
}

// differenceOf is value - base kept to the 15 significant digits its larger
// operand holds: two totals near 6e12 differ by 6959210.4, not the
// 6959210.4007 their float error leaves.
func differenceOf(value, base float64) float64 {
	difference := value - base
	scale := math.Max(math.Abs(value), math.Abs(base))
	if difference == 0 || scale < 1 || math.IsInf(difference, 0) || math.IsNaN(difference) {
		return difference
	}
	places := 15 - (int(math.Floor(math.Log10(scale))) + 1)
	if places < 0 {
		places = 0
	}
	rounded, err := strconv.ParseFloat(strconv.FormatFloat(difference, 'f', places, 64), 64)
	if err != nil {
		return difference
	}
	return rounded
}

// ShownValue is a value shown against another (`base`): their difference,
// the difference as a fraction of the other, or the value as a fraction of
// it. It is nil when either is blank, or for a fraction of zero.
func ShownValue(kind string, value, base float64, valueOK, baseOK bool) any {
	if !valueOK || !baseOK {
		return nil
	}
	switch BaseKind(kind) {
	case "diffFromValue":
		return differenceOf(value, base)
	case "percentDiffFromValue":
		if base == 0 {
			return nil
		}
		return (value - base) / abs(base)
	case "percentOfValue":
		if base == 0 {
			return nil
		}
		return value / base
	}
	return value
}

func abs(value float64) float64 {
	if value < 0 {
		return -value
	}
	return value
}

// WholePeriod is what one date field keeps when partial periods are left
// out: its dates from the first day of the first whole period to the last
// day of the last, as YYYY-MM-DD.
type WholePeriod struct {
	Column string
	Period string
	First  string
	Last   string
	// DataFirst and DataLast are the first and last days of the data.
	DataFirst string
	DataLast  string
	// Latest is how many of the latest whole periods First to Last holds, when
	// only those are kept (fewer than asked when the data has fewer); 0 when
	// every whole period is.
	Latest int
	// Monthly says every date is the first of a month: monthly figures.
	Monthly bool
}

// MaximumLatestPeriods is the most whole periods a pivot can be told to keep.
const MaximumLatestPeriods = 120

// HasPartial says whether `field`'s date has partial periods: data before
// its first whole period or after its last.
func (periods WholePeriods) HasPartial(field string) bool {
	period, ok := periods.Of(field)
	return ok && ((period.DataFirst != "" && period.DataFirst < period.First) || (period.DataLast != "" && period.DataLast > period.Last))
}

// WholePeriods are the date ranges that leave a pivot's partial periods out.
// None is set, with the period, when a field has no whole period at all;
// Kept then still holds each field's range, empty (First after Last) for a
// field with none, so Partial marks every one of its periods.
type WholePeriods struct {
	Kept   []WholePeriod
	None   bool
	Period string
}

var wholePeriodNames = map[string]bool{"week": true, "month": true, "quarter": true, "year": true}

// periodLengths orders the periods, shortest first.
var periodLengths = map[string]int{"week": 1, "month": 2, "quarter": 3, "year": 4}

// LatestWholePeriodsOf is WholePeriodsOf with only the latest `latest` whole
// periods of each date field kept, counted back from the last whole one the
// data has; 0 keeps them all. A date grouped two ways (year, then month) is
// counted by its shortest period, and only that one must be whole: the latest
// two months are two months of a year that is not over.
func LatestWholePeriodsOf(fields []string, spans []DateSpan, latest int) WholePeriods {
	if latest <= 0 {
		return WholePeriodsOf(fields, spans)
	}
	shortest := map[string]string{}
	for _, field := range fields {
		column, bucket := SplitDimension(field)
		column, bucket = strings.ToLower(column), strings.ToLower(bucket)
		if known, ok := shortest[column]; wholePeriodNames[bucket] && (!ok || periodLengths[bucket] < periodLengths[known]) {
			shortest[column] = bucket
		}
	}
	var counted []string
	for _, field := range fields {
		column, bucket := SplitDimension(field)
		if shortest[strings.ToLower(column)] == strings.ToLower(bucket) {
			counted = append(counted, field)
		}
	}
	periods := WholePeriodsOf(counted, spans)
	if periods.None {
		return periods
	}
	for index := range periods.Kept {
		period := &periods.Kept[index]
		last, err := time.Parse(isoDay, period.Last)
		if err != nil {
			continue
		}
		start := periodStart(last, period.Period)
		period.Latest = 1
		for period.Latest < latest && start.Format(isoDay) > period.First {
			start = periodStart(start.AddDate(0, 0, -1), period.Period)
			period.Latest++
		}
		period.First = start.Format(isoDay)
	}
	return periods
}

// PeriodBounds is the first and last day of the week, month, quarter or year
// holding a day (YYYY-MM-DD), or ok false for any other day or period.
func PeriodBounds(day, bucket string) (first, last time.Time, ok bool) {
	parsed, err := time.Parse(isoDay, prefix10(day))
	if err != nil || !wholePeriodNames[bucket] {
		return time.Time{}, time.Time{}, false
	}
	first = periodStart(parsed, bucket)
	return first, periodEnd(first, bucket), true
}

// WholePeriodsOf finds, for each date field grouped by week, month, quarter
// or year, the dates of its whole periods within the span of the data. A
// date grouped two ways keeps the days whole in both. Weeks start on Monday,
// as Snowflake's DATE_TRUNC does. This matches the browser's rule
// (web/app/partial-periods.js), so an export leaves out what the pivot does.
func WholePeriodsOf(fields []string, spans []DateSpan) WholePeriods {
	var kept []WholePeriod
	for _, field := range fields {
		column, bucket := SplitDimension(field)
		bucket = strings.ToLower(bucket)
		if !wholePeriodNames[bucket] {
			continue
		}
		span, found := spanOf(spans, column)
		if !found || span.First == "" {
			continue
		}
		if month, err := time.Parse(isoDay, prefix10(span.Last)); span.MonthStarts && err == nil {
			// Monthly figures are dated by the first of their month: the last
			// one stands for its whole month, as the pivot reads it.
			span.Last = periodEnd(periodStart(month, "month"), "month").Format(isoDay)
		}
		first, last, ok := wholePeriodRange(span, bucket)
		if !ok && first == "" {
			return WholePeriods{None: true, Period: bucket}
		}
		merged := false
		for index := range kept {
			if strings.EqualFold(kept[index].Column, column) {
				kept[index].First = max(kept[index].First, first)
				kept[index].Last = min(kept[index].Last, last)
				merged = true
			}
		}
		if !merged {
			kept = append(kept, WholePeriod{Column: column, Period: bucket, First: first, Last: last, DataFirst: span.First[:min(10, len(span.First))], DataLast: span.Last[:min(10, len(span.Last))], Monthly: span.MonthStarts})
		}
	}
	for _, period := range kept {
		if period.First > period.Last {
			return WholePeriods{Kept: kept, None: true, Period: period.Period}
		}
	}
	return WholePeriods{Kept: kept}
}

// Partial says whether a period of `field` (a week, month, quarter or year,
// labelled by its first day, "2025-10-01") is partial: before the first whole
// period of its date or after the last.
func (periods WholePeriods) Partial(field, day string) bool {
	column, bucket := SplitDimension(field)
	if !wholePeriodNames[strings.ToLower(bucket)] || day == "" {
		return false
	}
	for _, period := range periods.Kept {
		if strings.EqualFold(period.Column, column) {
			return day < period.First || day > period.Last
		}
	}
	return false
}

// Of is the whole periods of `field`'s date, when it has them.
func (periods WholePeriods) Of(field string) (WholePeriod, bool) {
	column, bucket := SplitDimension(field)
	if !wholePeriodNames[strings.ToLower(bucket)] {
		return WholePeriod{}, false
	}
	for _, period := range periods.Kept {
		if strings.EqualFold(period.Column, column) {
			return period, true
		}
	}
	return WholePeriod{}, false
}

// Filters are the date filters that keep only the whole periods, in one group
// of their own joined to the rest by AND.
func (periods WholePeriods) Filters() []Filter {
	filters := make([]Filter, 0, len(periods.Kept))
	for _, period := range periods.Kept {
		filters = append(filters, Filter{Column: period.Column, Operator: "between", Value: period.First, ValueTo: period.Last, Group: "whole-periods", GroupLogic: "and"})
	}
	return filters
}

func spanOf(spans []DateSpan, column string) (DateSpan, bool) {
	for _, span := range spans {
		if strings.EqualFold(span.Column, column) {
			return span, true
		}
	}
	return DateSpan{}, false
}

const isoDay = "2006-01-02"

// wholePeriodRange is the first and last day of the whole periods within a
// span: from the first period that starts on or after its first date to the
// last that ends on or before its last.
func wholePeriodRange(span DateSpan, bucket string) (string, string, bool) {
	firstDay, err := time.Parse(isoDay, prefix10(span.First))
	if err != nil {
		return "", "", false
	}
	lastDay, err := time.Parse(isoDay, prefix10(span.Last))
	if err != nil {
		return "", "", false
	}
	start := periodStart(firstDay, bucket)
	if !start.Equal(firstDay) {
		start = periodEnd(start, bucket).AddDate(0, 0, 1)
	}
	lastStart := periodStart(lastDay, bucket)
	end := periodEnd(lastStart, bucket)
	if !end.Equal(lastDay) {
		end = lastStart.AddDate(0, 0, -1)
	}
	if start.After(end) {
		// No whole period: the range is empty (first after last), so every
		// period of the data is partial.
		return start.Format(isoDay), end.Format(isoDay), false
	}
	return start.Format(isoDay), end.Format(isoDay), true
}

func prefix10(text string) string {
	if len(text) > 10 {
		return text[:10]
	}
	return text
}

func periodStart(day time.Time, bucket string) time.Time {
	year, month, _ := day.Date()
	switch bucket {
	case "week":
		return day.AddDate(0, 0, -((int(day.Weekday()) + 6) % 7))
	case "month":
		return time.Date(year, month, 1, 0, 0, 0, 0, time.UTC)
	case "quarter":
		return time.Date(year, ((month-1)/3)*3+1, 1, 0, 0, 0, 0, time.UTC)
	}
	return time.Date(year, 1, 1, 0, 0, 0, 0, time.UTC)
}

func periodEnd(start time.Time, bucket string) time.Time {
	switch bucket {
	case "week":
		return start.AddDate(0, 0, 6)
	case "month":
		return start.AddDate(0, 1, -1)
	case "quarter":
		return start.AddDate(0, 3, -1)
	}
	return start.AddDate(1, 0, -1)
}
