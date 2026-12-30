package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// The pivots a report sheet's formulas read (='Pivot'!E2 and GETPIVOTDATA). A
// schedule keeps each pivot's structured definition; a run works the whole
// pivot out again, as a scheduled pivot file does, and reads each figure by
// the fields and items it is for, never by where it once sat, so rows added
// since cannot move another figure under a label. Ranges of a pivot are not
// taken: a total of fixed cells would leave out the rows added since.

const (
	maximumReportPivots     = 5
	maximumReportPivotCells = 500
)

type reportPivot struct {
	Sheet         string          `json:"sheet"`
	Spec          model.PivotSpec `json:"spec"`
	WholePeriods  bool            `json:"wholePeriods,omitempty"`
	LatestPeriods int             `json:"latestPeriods,omitempty"`
	// Fields are the names each row and column field goes by, and Values those
	// of each value as shown, as GETPIVOTDATA may write them.
	Fields []reportPivotField `json:"fields"`
	Values []reportPivotValue `json:"values"`
	// Cells are the value cells formulas point at, by their place on the sheet.
	Cells map[string]reportPivotCell `json:"cells,omitempty"`
	// Restricted are the columns of its table restricted in the workbook.
	Restricted []string `json:"restricted,omitempty"`
	// HideBelow is the strictest "Hide groups of fewer than" of any pivot of
	// its table, this one's included. A pivot that hides small groups is read
	// with its own limit only; where this is stricter, none of it is given.
	HideBelow int `json:"hideBelow,omitempty"`
	// noLevels is set for a grouped summary's pivot, which shows no subtotals.
	noLevels bool
}

type reportPivotField struct {
	Dimension string   `json:"dimension"`
	Names     []string `json:"names"`
}

type reportPivotValue struct {
	Names []string `json:"names"`
	// Measure is its place among the pivot's summaries.
	Measure int `json:"measure"`
	// ShownAs, when set, says the value is shown as something the browser works
	// out (a share, a rank, a comparison), which a run cannot.
	ShownAs string `json:"shownAs,omitempty"`
}

type reportPivotCell struct {
	Value int              `json:"value"`
	Path  []reportPivotKey `json:"path"`
}

type reportPivotKey struct {
	Dimension string `json:"dimension"`
	Value     any    `json:"value"`
}

// pivotReader reads a pivot as the grid does: its cells and totals, and the
// subtotals of its outer row fields.
type pivotReader func(context.Context, model.PivotSpec, reportPivot) (model.PivotResult, []model.PivotLevelTotals, error)

// copyReportPivot is a pivot that shares nothing with the one given.
func copyReportPivot(pivot reportPivot) (reportPivot, error) {
	data, err := json.Marshal(pivot)
	if err != nil {
		return reportPivot{}, err
	}
	var copied reportPivot
	err = json.Unmarshal(data, &copied)
	return copied, err
}

func checkReportPivot(pivot *reportPivot) error {
	if strings.TrimSpace(pivot.Sheet) == "" || strings.TrimSpace(pivot.Spec.Source) == "" || len(pivot.Cells) > maximumReportPivotCells || len(pivot.Fields) > 12 || len(pivot.Values) > 64 {
		return errors.New("a pivot the sheet reads is not described; open that sheet and try again")
	}
	spec := pivot.Spec
	spec.Rows, spec.Columns = slices.Clone(spec.Rows), slices.Clone(spec.Columns)
	spec.Filters, spec.PivotFilters = slices.Clone(spec.Filters), slices.Clone(spec.PivotFilters)
	if err := model.ValidatePivotSpec(&spec); err != nil {
		return fmt.Errorf("the pivot %s cannot be read: %w", pivot.Sheet, err)
	}
	for _, value := range pivot.Values {
		if value.Measure < 0 || value.Measure >= len(pivot.Spec.Measures) {
			return fmt.Errorf("the pivot %s names a value it has not; open that sheet and try again", pivot.Sheet)
		}
	}
	for _, cell := range pivot.Cells {
		if cell.Value < 0 || cell.Value >= len(pivot.Values) {
			return fmt.Errorf("the pivot %s names a value it has not; open that sheet and try again", pivot.Sheet)
		}
	}
	return nil
}

func foldName(text string) string { return strings.ToLower(strings.TrimSpace(text)) }

// valueNamed is the pivot's value of a name, or -1.
func (pivot reportPivot) valueNamed(name string) int {
	return slices.IndexFunc(pivot.Values, func(value reportPivotValue) bool {
		return slices.ContainsFunc(value.Names, func(each string) bool { return foldName(each) == foldName(name) })
	})
}

func (pivot reportPivot) dimensionNamed(name string) string {
	for _, field := range pivot.Fields {
		if slices.ContainsFunc(field.Names, func(each string) bool { return foldName(each) == foldName(name) }) {
			return field.Dimension
		}
	}
	return ""
}

func shownAsRefusal(pivot reportPivot, value reportPivotValue) error {
	name := ""
	if len(value.Names) > 0 {
		name = value.Names[0]
	}
	return fmt.Errorf("reads %s of the pivot %s, shown as %s, which only the browser works out; read the plain summary", name, pivot.Sheet, value.ShownAs)
}

// pivotOf is the report's pivot a reference names, or nil.
func (plan *sheetPlan) pivotOf(ref *reportRef) *reportPivot {
	if ref == nil || !ref.hasSheet {
		return nil
	}
	return plan.pivots[strings.ToLower(ref.Sheet)]
}

// checkPivotRef takes a single value cell of a pivot.
func (plan *sheetPlan) checkPivotRef(pivot *reportPivot, ref *reportRef) error {
	if ref.isRange {
		return fmt.Errorf("totals cells of the pivot %s, which would leave out rows added since; name single values (GETPIVOTDATA) or total the table's columns with SUMIFS", pivot.Sheet)
	}
	cell, known := pivot.Cells[reportPlace{ref.FromRow, ref.FromColumn}.name()]
	if !known {
		return fmt.Errorf("reads %s, a heading, a label or an empty cell of the pivot %s; a scheduled sheet reads a pivot's values only, so type the label", ref.written, pivot.Sheet)
	}
	if value := pivot.Values[cell.Value]; value.ShownAs != "" {
		return shownAsRefusal(*pivot, value)
	}
	return nil
}

func (plan *sheetPlan) checkPivotData(node *reportExpr, questions, reads *int) error {
	args := node.Children
	if len(args) < 2 || len(args) > 14 || len(args)%2 != 0 || args[1].Kind != "ref" {
		return errors.New("gives GETPIVOTDATA a value, a cell of the pivot, then pairs of field and item")
	}
	pivot := plan.pivotOf(args[1].Ref)
	if pivot == nil {
		return fmt.Errorf("asks GETPIVOTDATA of %s, which is not a pivot sheet", args[1].Ref.written)
	}
	for index, child := range args {
		if index == 1 {
			continue
		}
		if err := plan.check(child, false, questions, reads); err != nil {
			return err
		}
	}
	if args[0].Kind == "text" {
		if at := pivot.valueNamed(args[0].Text); at >= 0 && pivot.Values[at].ShownAs != "" {
			return shownAsRefusal(*pivot, pivot.Values[at])
		}
	}
	*questions++
	*reads++
	return nil
}

// reportPivotRun is a pivot as worked out for a run.
type reportPivotRun struct {
	spec   model.PivotSpec
	result model.PivotResult
	levels []model.PivotLevelTotals
}

// restrictedIn are the restricted columns a pivot reaches through any of its
// fields, filters or its rule, which leave all of it out.
func (pivot reportPivot) restrictedIn(measure model.AggregateMeasure) []string {
	spec := pivot.Spec
	restrictions := newRestrictions(nil, pivot.Restricted, spec.CalculatedColumns)
	var fields []string
	fields = append(append(fields, spec.Rows...), spec.Columns...)
	for _, filter := range append(slices.Clone(spec.Filters), spec.PivotFilters...) {
		fields = append(fields, filter.Column)
	}
	fields = append(fields, spec.SearchColumns...)
	fields = append(fields, measureReads(measure)...)
	if spec.RowRule != nil {
		// The rule may rank by any value: the pivot is not read where one is restricted.
		for _, each := range spec.Measures {
			fields = append(fields, measureReads(each)...)
		}
	}
	var out []string
	for _, field := range fields {
		if field == "" {
			continue
		}
		column, _ := model.SplitDimension(field)
		out = appendNew(out, restrictions.reached(column))
	}
	if spec.Search != "" && restrictions.searchWithheld(spec.Search, spec.SearchColumns) {
		out = appendNew(out, pivot.Restricted)
	}
	return out
}

func measureReads(measure model.AggregateMeasure) []string {
	out := []string{measure.Column, measure.Denominator}
	if measure.When != nil {
		out = append(out, measure.When.Column)
	}
	return out
}

// pivotData reads one value of a pivot by its fields and items. match says
// whether a row's label of a field is the one asked for.
func (run *reportRun) pivotData(pivot *reportPivot, at int, asked []string, match func(dimension string, label any) bool) any {
	value := pivot.Values[at]
	if value.ShownAs != "" {
		return reportError("#VALUE!")
	}
	measure := pivot.Spec.Measures[value.Measure]
	if reached := pivot.restrictedIn(measure); len(reached) > 0 {
		run.left = appendNew(run.left, reached)
		return reportRestricted{}
	}
	// A pivot shows totals of its first row fields, and of all its column
	// fields or none.
	rows, columns := 0, 0
	for rows < len(pivot.Spec.Rows) && slices.Contains(asked, pivot.Spec.Rows[rows]) {
		rows++
	}
	for _, field := range pivot.Spec.Columns {
		if slices.Contains(asked, field) {
			columns++
		}
	}
	if len(asked) != rows+columns || columns != 0 && columns != len(pivot.Spec.Columns) {
		return reportError("#REF!")
	}
	// Another limit than its own would hide other cells than the pivot does,
	// and could give one it hides.
	if own := pivot.Spec.HideSmall; own != nil && pivot.HideBelow > own.Below {
		run.hidden = appendNew(run.hidden, []string{pivot.Sheet})
		return reportRestricted{hidden: true}
	}
	read := run.readPivotOnce(pivot)
	if read == nil {
		return reportError("#REF!")
	}
	var part model.AggregateResult
	result := read.result
	switch {
	case rows == len(pivot.Spec.Rows) && columns == len(pivot.Spec.Columns) && columns > 0:
		part = result.Leaf
	case rows == len(pivot.Spec.Rows) && columns == 0 && rows > 0:
		part = result.RowTotals
		if len(pivot.Spec.Columns) == 0 {
			part = result.Leaf
		}
	case rows == 0 && columns > 0:
		part = result.ColumnTotals
	case rows == 0:
		part = result.GrandTotal
	default:
		level := slices.IndexFunc(read.levels, func(level model.PivotLevelTotals) bool { return level.Depth == rows })
		if level < 0 {
			return reportError("#REF!")
		}
		part = read.levels[level].Rows
		if columns > 0 {
			part = read.levels[level].Cells
		}
	}
	for _, row := range part.Rows {
		if !run.visit(1) {
			return reportError("#REF!")
		}
		if slices.ContainsFunc(asked, func(dimension string) bool { return !match(dimension, row[dimension]) }) {
			continue
		}
		figure := row[model.AggregateColumnKey(measure)]
		switch typed := figure.(type) {
		case nil:
			return ""
		case model.HiddenCell:
			run.hidden = appendNew(run.hidden, []string{pivot.Sheet})
			return reportRestricted{hidden: true}
		case string:
			return typed
		}
		if number, ok := numericValue(figure); ok {
			return number
		}
		return textOf(figure)
	}
	if part.Truncated {
		run.failed = reportLimit(fmt.Sprintf("the pivot %s has more cells than can be read at once; add a filter or use fewer fields", pivot.Sheet))
	}
	return reportError("#REF!")
}

func (run *reportRun) readPivotOnce(pivot *reportPivot) *reportPivotRun {
	name := strings.ToLower(pivot.Sheet)
	if read, known := run.pivots[name]; known {
		return read
	}
	if run.readPivot == nil {
		run.failed = errors.New("this data cannot be pivoted on the server")
		return nil
	}
	spec := pivot.Spec
	spec.Rows, spec.Columns, spec.Measures = slices.Clone(spec.Rows), slices.Clone(spec.Columns), slices.Clone(spec.Measures)
	spec.Filters, spec.PivotFilters = slices.Clone(spec.Filters), slices.Clone(spec.PivotFilters)
	// Summaries of a restricted column are not asked for at all.
	restrictions := newRestrictions(nil, pivot.Restricted, spec.CalculatedColumns)
	spec.Measures = slices.DeleteFunc(spec.Measures, func(measure model.AggregateMeasure) bool {
		return slices.ContainsFunc(measureReads(measure), func(field string) bool { return field != "" && restrictions.withheld(field) })
	})
	// The pivot's own limit and count, so that it hides what it does on screen;
	// one that hides none, of a table that does, hides by that table's limit.
	if own := spec.HideSmall; own != nil {
		spec.HideSmall = &model.PivotSmallGroups{Below: own.Below, Of: own.Of, Rows: spec.Rows, Columns: spec.Columns}
	} else if pivot.HideBelow > 0 {
		spec.HideSmall = &model.PivotSmallGroups{Below: min(max(pivot.HideBelow, 2), 1000), Rows: spec.Rows, Columns: spec.Columns}
	}
	spec.Limit = model.PivotLeafLimit(len(spec.Measures))
	result, levels, err := run.readPivot(run.ctx, spec, *pivot)
	if err != nil {
		run.failed = err
		return nil
	}
	run.noteQuery(result.Leaf.QueryID)
	read := &reportPivotRun{spec: spec, result: result, levels: levels}
	run.pivots[name] = read
	return read
}

// sameDay compares a date label with a date written out.
func sameDay(label string, item string) bool {
	return len(label) >= 10 && len(item) >= 10 && plainDate.MatchString(label[:10]) && plainDate.MatchString(item[:10]) && label[:10] == item[:10] && (len(item) == 10 || len(label) == len(item))
}

// labelMatches says whether a label is the one a pivot cell was for.
func labelMatches(label any, wanted any) bool {
	if wanted == nil || label == nil {
		return wanted == nil && label == nil
	}
	a, b := csvValue(label), textOf(wanted)
	if number, ok := numericValue(label); ok {
		other, isNumber := looseNumber(b)
		return isNumber && number == other
	}
	return a == b || sameDay(a, b) || sameDay(b, a)
}

// itemMatches says whether a label is the item GETPIVOTDATA writes: as the
// pivot shows it ("Jan 2026") or as the data holds it.
func itemMatches(label any, dimension, item string) bool {
	if label == nil {
		return item == "" || foldName(item) == "(blank)"
	}
	raw := csvValue(label)
	if foldName(raw) == foldName(item) || sameDay(raw, item) || foldName(periodLabel(label, dimension)) == foldName(item) {
		return true
	}
	if number, ok := numericValue(label); ok {
		other, isNumber := looseNumber(item)
		return isNumber && item != "" && number == other
	}
	return false
}
