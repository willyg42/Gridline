package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// A pivot that hides small groups is read whole, with the count of rows behind
// every cell, and its small groups are taken out here, before a Top N, a page,
// a file or an email has any of it (internal/model/small_groups.go). Every
// read of the pivot, for the grid, for one level of a file's totals or for the
// totals a share divides by, goes through protectedPivot, so they all hide the
// same cells.

// tooManyToProtect refuses a pivot that cannot be read whole: what would give a
// hidden cell away is only known from all of it.
func tooManyToProtect(limit int) error {
	return model.ShownError{Message: fmt.Sprintf("This pivot has too many cells to hide its small groups: every one is checked, up to %s. Use fewer fields or add a filter", groupDigits(int64(limit)))}
}

// protectedPivot is a pivot read whole and what it hides.
type protectedPivot struct {
	app   application
	whole model.PivotSpec
	shown []model.AggregateMeasure
	// cell and own are the places among whole.Measures of the counts of rows.
	cell int
	own  []int
	// people is the count of the chosen column's different values, or -1.
	people int
	read   model.PivotResult
	mask   *model.SmallGroupMask
	// extremes is each value's place among the cells' extremes, or -1 for one
	// that does not add up; plain for any other.
	extremes []int
}

const addsUpOverParts = -2

// protectedReads holds the pivots a file has read whole, so that each level of
// its totals hides by the one reading, whatever changed in the table since.
type protectedReads struct {
	lock sync.Mutex
	held map[string]*protectedPivot
}

type protectedReadsKey struct{}

// protectingOnce has a file's levels share one reading of each pivot, read
// from the warehouse now, as every file is.
func protectingOnce(ctx context.Context) context.Context {
	if _, held := ctx.Value(protectedReadsKey{}).(*protectedReads); held {
		return ctx
	}
	return context.WithValue(readAfresh(ctx), protectedReadsKey{}, &protectedReads{held: map[string]*protectedPivot{}})
}

func (app application) protect(ctx context.Context, spec model.PivotSpec) (*protectedPivot, error) {
	if err := model.ValidatePivotSpec(&spec); err != nil {
		return nil, err
	}
	reads, _ := ctx.Value(protectedReadsKey{}).(*protectedReads)
	if reads == nil {
		return app.protectNow(ctx, spec)
	}
	whole := spec
	whole.Rows, whole.Columns, whole.RowRule, whole.Limit = nil, nil, nil, 0
	key, err := json.Marshal(whole)
	if err != nil {
		return nil, err
	}
	reads.lock.Lock()
	defer reads.lock.Unlock()
	if held := reads.held[string(key)]; held != nil {
		return held, nil
	}
	pivot, err := app.protectNow(ctx, spec)
	if err == nil {
		reads.held[string(key)] = pivot
	}
	return pivot, err
}

func (app application) protectNow(ctx context.Context, spec model.PivotSpec) (*protectedPivot, error) {
	out := &protectedPivot{app: app, shown: spec.Measures}
	whole := spec
	whole.Rows, whole.Columns = slices.Clone(spec.HideSmall.Rows), slices.Clone(spec.HideSmall.Columns)
	whole.RowRule, whole.HideSmall = nil, nil
	of := spec.HideSmall.Of
	whole.Measures, out.cell, out.people, out.own = model.WithRowSupport(spec.Measures, of)
	whole.Limit = model.PivotLeafLimit(len(spec.Measures))
	out.whole = whole
	read, err := app.pivot(ctx, whole)
	if err != nil {
		return nil, err
	}
	if read.Leaf.Truncated || read.RowTotals.Truncated || read.ColumnTotals.Truncated {
		return nil, tooManyToProtect(whole.Limit)
	}
	out.read = read
	supports := []int{out.cell}
	if out.people >= 0 {
		supports = append(supports, out.people)
	}
	for _, place := range out.own {
		if !slices.Contains(supports, place) {
			supports = append(supports, place)
		}
	}
	conditions := make([]string, len(supports))
	for index, place := range supports {
		measure := whole.Measures[place]
		measure.Column = ""
		conditions[index] = model.AggregateColumnKey(measure)
	}
	signs := []float64{}
	extremeKeys := []string{}
	for _, measure := range spec.Measures {
		place := addsUpOverParts
		switch strings.ToLower(measure.Function) {
		case "max", "min":
			place = len(signs)
			sign := 1.0
			if strings.EqualFold(measure.Function, "min") {
				sign = -1
			}
			signs, extremeKeys = append(signs, sign), append(extremeKeys, model.AggregateColumnKey(measure))
		default:
			if measure.TimeRule != "" {
				place = -1
			}
		}
		out.extremes = append(out.extremes, place)
	}
	cells := make([]model.SmallGroupCell, 0, len(read.Leaf.Rows))
	for _, row := range read.Leaf.Rows {
		cell, err := out.supportsOf(row, whole.Rows, whole.Columns, supports)
		if err != nil {
			return nil, err
		}
		for index, key := range extremeKeys {
			value, known := numericValue(row[key])
			cell.Extremes = append(cell.Extremes, model.SmallGroupExtreme{Value: signs[index] * value, Known: known})
		}
		cells = append(cells, cell)
	}
	if of == "" {
		out.mask = model.NewSmallGroupMask(spec.HideSmall.Below, conditions, cells)
		return out, nil
	}
	// The different values do not add up, so every total's are read.
	var totals []model.SmallGroupCell
	for rows := range len(whole.Rows) + 1 {
		for columns := range len(whole.Columns) + 1 {
			if rows == len(whole.Rows) && columns == len(whole.Columns) {
				continue
			}
			part, err := out.raw(ctx, rows, columns)
			if err != nil {
				return nil, err
			}
			for _, row := range part.Rows {
				total, err := out.supportsOf(row, whole.Rows[:rows], whole.Columns[:columns], supports)
				if err != nil {
					return nil, err
				}
				totals = append(totals, total)
			}
		}
	}
	out.mask = model.NewDistinctGroupMask(spec.HideSmall.Below, cells, totals)
	return out, nil
}

// supportsOf is a line's labels and the counts it is worked out from.
func (pivot *protectedPivot) supportsOf(row map[string]any, rows, columns []string, supports []int) (model.SmallGroupCell, error) {
	cell := model.SmallGroupCell{Rows: labelsOf(row, rows), Columns: labelsOf(row, columns), Supports: make([]int64, len(supports))}
	for index, place := range supports {
		count, ok := numericValue(row[model.AggregateColumnKey(pivot.whole.Measures[place])])
		if !ok && index == 0 {
			return cell, errors.New("the count of rows behind a pivot's cell could not be read")
		}
		cell.Supports[index] = int64(count)
	}
	return cell, nil
}

func labelsOf(row map[string]any, fields []string) []any {
	labels := make([]any, len(fields))
	for index, field := range fields {
		labels[index] = row[field]
	}
	return labels
}

// raw is a level as read, before anything is hidden.
func (pivot *protectedPivot) raw(ctx context.Context, rows, columns int) (model.AggregateResult, error) {
	whole := pivot.whole
	var part model.AggregateResult
	switch {
	case rows == len(whole.Rows) && columns == len(whole.Columns):
		part = pivot.read.Leaf
	case rows == len(whole.Rows) && columns == 0:
		part = pivot.read.RowTotals
	case rows == 0 && columns == len(whole.Columns):
		part = pivot.read.ColumnTotals
	case rows == 0 && columns == 0:
		part = pivot.read.GrandTotal
	default:
		var err error
		if part, err = pivot.app.aggregate(ctx, model.AggregateSpec{
			Source: whole.Source, Search: whole.Search, SearchColumns: whole.SearchColumns, Filters: whole.Filters, CalculatedColumns: whole.CalculatedColumns,
			Dimensions: append(slices.Clone(whole.Rows[:rows]), whole.Columns[:columns]...), Measures: whole.Measures, Limit: whole.Limit,
		}); err != nil {
			return part, err
		}
		if part.Truncated {
			return part, tooManyToProtect(whole.Limit)
		}
	}
	return part, nil
}

// level is the pivot by its first so many row and column fields, without its
// Top N or value filter: what is hidden is a mark, never a value.
func (pivot *protectedPivot) level(ctx context.Context, rows, columns int) (model.AggregateResult, error) {
	whole := pivot.whole
	part, err := pivot.raw(ctx, rows, columns)
	if err != nil {
		return part, err
	}
	part.Measures = pivot.shown
	part.Dimensions = append(slices.Clone(whole.Rows[:rows]), whole.Columns[:columns]...)
	support := map[string]bool{}
	for _, measure := range whole.Measures {
		if measure.Support {
			support[model.AggregateColumnKey(measure)] = true
		}
	}
	part.Columns = slices.DeleteFunc(slices.Clone(part.Columns), func(column model.Column) bool { return support[column.Key] })
	out := make([]map[string]any, len(part.Rows))
	for index, row := range part.Rows {
		out[index] = pivot.masked(row, whole.Rows[:rows], whole.Columns[:columns], support)
	}
	part.Rows = out
	return part, nil
}

// masked is a copy of a line without what it must hide, or the counts of rows
// read to tell. The line itself may be held for another reader.
func (pivot *protectedPivot) masked(row map[string]any, rows, columns []string, support map[string]bool) map[string]any {
	line := maps.Clone(row)
	maps.DeleteFunc(line, func(key string, _ any) bool { return support[key] })
	below := pivot.maskBelow()
	atRows, atColumns := labelsOf(row, rows), labelsOf(row, columns)
	mark := pivot.mask.Hidden(atRows, atColumns)
	for index, measure := range pivot.shown {
		key := model.AggregateColumnKey(measure)
		if mark != "" {
			line[key] = mark
			continue
		}
		// A balance on the last date may be of a few rows in a large total.
		if count, ok := numericValue(row[model.AggregateColumnKey(pivot.whole.Measures[pivot.own[index]])]); ok && count < below && (count > 0 || (pivot.people >= 0 && line[key] != nil)) {
			line[key] = model.HiddenBelow(int(below))
			continue
		}
		if at := pivot.extremes[index]; at != addsUpOverParts && pivot.mask.GivesAway(atRows, atColumns, at) {
			line[key] = model.HiddenAlso
		}
	}
	return line
}

func (pivot *protectedPivot) maskBelow() float64 { return float64(pivot.mask.Below()) }

// smallGroupsPivot is the pivot as asked for, with its small groups hidden: its
// rule ranks only the rows it shows, so that a hidden one is not placed between
// two others.
func (app application) smallGroupsPivot(ctx context.Context, spec model.PivotSpec) (model.PivotResult, error) {
	if err := model.ValidatePivotSpec(&spec); err != nil {
		return model.PivotResult{}, err
	}
	pivot, err := app.protect(ctx, spec)
	if err != nil {
		return model.PivotResult{}, err
	}
	rows, columns := len(spec.Rows), len(spec.Columns)
	result := model.PivotResult{Rows: spec.Rows, Columns: spec.Columns}
	for _, level := range []struct {
		into          *model.AggregateResult
		rows, columns int
	}{{&result.Leaf, rows, columns}, {&result.RowTotals, rows, 0}, {&result.ColumnTotals, 0, columns}, {&result.GrandTotal, 0, 0}} {
		if *level.into, err = pivot.level(ctx, level.rows, level.columns); err != nil {
			return model.PivotResult{}, err
		}
	}
	var ranked []map[string]any
	if request, needed := model.PivotRankRequest(spec); needed {
		level, err := pivot.level(ctx, len(request.Dimensions), 0)
		if err != nil {
			return model.PivotResult{}, err
		}
		ranked = level.Rows
	}
	model.ApplyPivotRowRule(&result, spec, ranked)
	limit := spec.Limit
	if limit <= 0 {
		limit = model.MaximumAggregateRows
	}
	cutTo(&result.Leaf, limit)
	cutTo(&result.RowTotals, model.PivotCap(limit))
	cutTo(&result.ColumnTotals, model.PivotCap(limit))
	return result, nil
}

// cutTo keeps the first rows of a part, up to a limit, saying how many it had.
func cutTo(part *model.AggregateResult, limit int) {
	if len(part.Rows) <= limit {
		return
	}
	all := int64(len(part.Rows))
	part.Rows, part.Truncated, part.Groups = part.Rows[:limit], true, &all
}

// smallGroupsLevels are the subtotals of its outer row fields.
func (app application) smallGroupsLevels(ctx context.Context, spec model.PivotSpec) ([]model.PivotLevelTotals, error) {
	requests := model.PivotLevelRequests(spec)
	if len(requests) == 0 {
		return nil, nil
	}
	pivot, err := app.protect(ctx, spec)
	if err != nil {
		return nil, err
	}
	levels := make([]model.PivotLevelTotals, 0, len(requests)/2)
	for index := 0; index < len(requests); index += 2 {
		level := model.PivotLevelTotals{Depth: len(requests[index].Dimensions)}
		if level.Rows, err = pivot.level(ctx, level.Depth, 0); err != nil {
			return nil, err
		}
		level.Cells = level.Rows
		if len(spec.Columns) > 0 {
			if level.Cells, err = pivot.level(ctx, level.Depth, len(spec.Columns)); err != nil {
				return nil, err
			}
		}
		for _, part := range []*model.AggregateResult{&level.Rows, &level.Cells} {
			cutTo(part, model.PivotCap(spec.Limit))
			// A balance's subtotals are not among a pivot's own (PivotLevelRequests).
			for _, measure := range spec.Measures {
				if measure.TimeRule == "" {
					continue
				}
				key := model.AggregateColumnKey(measure)
				for _, row := range part.Rows {
					delete(row, key)
				}
				part.Columns = slices.DeleteFunc(part.Columns, func(column model.Column) bool { return column.Key == key })
			}
		}
		levels = append(levels, level)
	}
	return levels, nil
}

// countHidden counts the values of cells and totals a result hides, each once.
func countHidden(result model.PivotResult, below int) *model.PivotHidden {
	hidden := &model.PivotHidden{Below: below}
	if len(result.Leaf.Measures) == 0 {
		return hidden
	}
	keys := make([]string, len(result.Leaf.Measures))
	for index, measure := range result.Leaf.Measures {
		keys[index] = model.AggregateColumnKey(measure)
	}
	count := func(part model.AggregateResult) {
		for _, row := range part.Rows {
			for _, key := range keys {
				hidden.Add(row[key])
			}
		}
	}
	parts := []model.AggregateResult{result.Leaf}
	if len(result.Columns) > 0 {
		parts = append(parts, result.RowTotals)
	}
	if len(result.Rows) > 0 {
		parts = append(parts, result.ColumnTotals)
	}
	if len(result.Rows) > 0 && len(result.Columns) > 0 {
		parts = append(parts, result.GrandTotal)
	}
	for _, level := range result.LevelTotals {
		parts = append(parts, level.Rows)
		if len(result.Columns) > 0 {
			parts = append(parts, level.Cells)
		}
	}
	for _, part := range parts {
		count(part)
	}
	return hidden
}

// openSmallGroupsExport is a pivot's cells for a file, small groups hidden.
func (app application) openSmallGroupsExport(ctx context.Context, spec model.PivotSpec, limit int64) (model.ExportStream, error) {
	if err := model.ValidatePivotSpec(&spec); err != nil {
		return nil, err
	}
	pivot, err := app.protect(ctx, spec)
	if err != nil {
		return nil, err
	}
	result := model.PivotResult{Rows: spec.Rows, Columns: spec.Columns}
	if result.Leaf, err = pivot.level(ctx, len(spec.Rows), len(spec.Columns)); err != nil {
		return nil, err
	}
	if spec.RowRule != nil {
		if result.RowTotals, err = pivot.level(ctx, len(spec.Rows), 0); err != nil {
			return nil, err
		}
		var ranked []map[string]any
		if request, needed := model.PivotRankRequest(spec); needed {
			level, err := pivot.level(ctx, len(request.Dimensions), 0)
			if err != nil {
				return nil, err
			}
			ranked = level.Rows
		}
		model.ApplyPivotRowRule(&result, spec, ranked)
	}
	cutTo(&result.Leaf, int(min(limit, int64(pivot.whole.Limit))))
	return pivotResultStream(result), nil
}

// withSmallGroups has a request for a pivot whose values are close to one
// row's in a small group (an average, a median, a largest) count its rows, so
// that the page can offer to hide small groups. rowsKey is "" for any other.
func withSmallGroups(spec model.PivotSpec) (counted model.PivotSpec, rowsKey string) {
	if spec.HideSmall != nil || !slices.ContainsFunc(spec.Measures, func(measure model.AggregateMeasure) bool { return closeToOneRow(measure.Function) }) {
		return spec, ""
	}
	rows := model.AggregateMeasure{Function: "count"}
	key := model.AggregateColumnKey(rows)
	if !slices.ContainsFunc(spec.Measures, func(measure model.AggregateMeasure) bool { return model.AggregateColumnKey(measure) == key }) {
		rows.Support = true
		spec.Measures = append(slices.Clone(spec.Measures), rows)
	}
	return spec, key
}

// closeToOneRow says a value of a few rows is close to, or is, one of them.
func closeToOneRow(function string) bool {
	switch strings.ToLower(function) {
	case "average", "median", "min", "max":
		return true
	}
	return model.IsPercentile(function)
}

// withoutSupport counts a result's small groups and takes out the counts read
// to tell, which the page did not ask for.
func withoutSupport(result *model.PivotResult, asked model.PivotSpec, rowsKey string) {
	for _, row := range result.Leaf.Rows {
		if rows, ok := numericValue(row[rowsKey]); ok && rows > 0 && rows < model.SmallGroupRows {
			result.SmallGroups++
		}
	}
	if slices.ContainsFunc(asked.Measures, func(measure model.AggregateMeasure) bool { return model.AggregateColumnKey(measure) == rowsKey }) {
		return
	}
	parts := pivotParts(result)
	for _, part := range parts {
		part.Measures = asked.Measures
		part.Columns = slices.DeleteFunc(slices.Clone(part.Columns), func(column model.Column) bool { return column.Key == rowsKey })
		rows := make([]map[string]any, len(part.Rows))
		for index, row := range part.Rows {
			rows[index] = maps.Clone(row)
			delete(rows[index], rowsKey)
		}
		part.Rows = rows
	}
}

// readAfresh marks a file's reads as newer than anything held before it: a
// file is read from the warehouse, as every other one is, and what one level
// of it read, the next takes.
func readAfresh(ctx context.Context) context.Context {
	if _, again := ctx.Value(readSinceKey{}).(time.Time); again {
		return ctx
	}
	return readingAgain(ctx, time.Now())
}

// hiddenOf is the mark for a value worked out from others, one of them hidden:
// its own mark where it has one.
func hiddenOf(own any, others ...any) (model.HiddenCell, bool) {
	if total, ok := own.(totalCell); ok {
		own = total.value
	}
	if mark, ok := own.(model.HiddenCell); ok {
		return mark, true
	}
	for _, other := range others {
		if total, ok := other.(totalCell); ok {
			other = total.value
		}
		if model.IsHidden(other) {
			return model.HiddenAlso, true
		}
	}
	return "", false
}

// smallGroupsItem is the record's line for what a pivot hides.
const smallGroupsItem = "Small groups hidden"

// smallGroupsText says which small groups a file hides, or "" for none asked:
// the rule and, once the file is written, how many values it hid.
func smallGroupsText(ticket model.ExportTicket, stream model.ExportStream) string {
	if ticket.Pivot == nil || ticket.Pivot.HideSmall == nil {
		return ""
	}
	if counter, ok := stream.(model.HiddenCounter); ok {
		if hidden := counter.HiddenValues(); hidden != nil {
			named := *hidden
			named.Of = smallGroupsOf(ticket)
			return named.Text()
		}
	}
	return (&model.PivotHidden{Below: ticket.Pivot.HideSmall.Below, Of: smallGroupsOf(ticket)}).Rule()
}

// smallGroupsOf names the column whose different values a file's pivot
// counts to hide its small groups, or "" for rows.
func smallGroupsOf(ticket model.ExportTicket) string {
	if ticket.Pivot == nil || ticket.Pivot.HideSmall == nil || ticket.Pivot.HideSmall.Of == "" {
		return ""
	}
	return fieldName(ticket.Labels, ticket.Pivot.HideSmall.Of)
}

func hiddenValuesOf(stream model.ExportStream) *model.PivotHidden {
	if counter, ok := stream.(model.HiddenCounter); ok {
		return counter.HiddenValues()
	}
	return nil
}

// countHiddenIn counts the hidden values of some lines written.
func countHiddenIn(rows [][]any, below int) *model.PivotHidden {
	hidden := &model.PivotHidden{Below: below}
	for _, row := range rows {
		for _, value := range row {
			if total, ok := value.(totalCell); ok {
				value = total.value
			}
			hidden.Add(value)
		}
	}
	return hidden
}
