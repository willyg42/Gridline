package server

import (
	"context"
	"slices"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// A pivot by week or by day compared with a table by month (a plan or a
// target set once a month) shares each month out over its days, as the pivot
// on screen does: a week across September and October takes 3/30 of
// September's Sum and 4/31 of October's. Any other summary (an Average, a
// Max) holds for each day, so a week takes the average over its days.

// comparedSpread is how the compared table's months are shared out: the
// field that is by week or day in the pivot and by month in the compared
// table, how many days each of its values spans, the compared lines by their
// fields with that one as its month ("2026-10"), and which values add up.
type comparedSpread struct {
	field    int
	days     int
	byMonth  map[string]int
	additive []bool
	// cover is the days a date filter keeps, when it cuts a month.
	cover *model.DateCover
}

// spreadComparedCells notes, for a pivot by week or day compared with a
// table by month, how the table's months are shared out over those weeks or
// days. It leaves the cells as they are for any other pair of fields.
func spreadComparedCells(cells *comparedCells, pivot, compare model.PivotSpec) {
	if cells == nil {
		return
	}
	fields := append(append([]string(nil), pivot.Rows...), pivot.Columns...)
	theirs := append(append([]string(nil), compare.Rows...), compare.Columns...)
	if len(fields) != len(theirs) || len(fields) != cells.fields {
		return
	}
	for index, field := range fields {
		bucket, theirBucket := fieldBucket(field), fieldBucket(theirs[index])
		if theirBucket != "month" || (bucket != "week" && bucket != "day") {
			continue
		}
		spread := &comparedSpread{field: index, days: 1, byMonth: map[string]int{}, additive: make([]bool, len(compare.Measures)), cover: compare.Cover}
		if bucket == "week" {
			spread.days = 7
		}
		for measure, summary := range compare.Measures {
			name := strings.ToLower(strings.TrimSpace(summary.Function))
			spread.additive[measure] = name == "sum" || name == "count"
		}
		for line, values := range cells.lines {
			spread.byMonth[spreadKey(values[:cells.fields], index, monthText(values[index]))] = line
		}
		cells.spread = spread
		return
	}
}

// fieldBucket is the grouping of a pivot field ("week" of "BUSINESS_DATE@week"), or "".
func fieldBucket(field string) string {
	if at := strings.LastIndex(field, "@"); at > 0 {
		return strings.ToLower(field[at+1:])
	}
	return ""
}

// monthText is the month of a date field's value, as "2026-10".
func monthText(value any) string {
	text := csvValue(value)
	if len(text) < 7 {
		return ""
	}
	return text[:7]
}

// spreadKey is a line's fields as their key, with the spread field replaced.
func spreadKey(values []any, field int, month string) string {
	key := make([]any, len(values))
	copy(key, values)
	key[field] = month
	return fieldsKey(key)
}

// values are the compared table's values for one pivot line: each month's
// share for the days of the week or day the line is for, and the lines read.
// ok is false when no month of the table covers any of those days.
func (spread *comparedSpread) values(cells *comparedCells, fields []any) ([]any, bool) {
	text := csvValue(fields[spread.field])
	if len(text) < 10 {
		return nil, false
	}
	start, err := time.Parse("2006-01-02", text[:10])
	if err != nil {
		return nil, false
	}
	width := len(cells.columns)
	sums := make([]float64, width)
	counts := make([]int, width)
	hidden := make([]bool, width)
	found := false
	for offset := 0; offset < spread.days; offset++ {
		day := start.AddDate(0, 0, offset)
		if spread.cover != nil && !spread.cover.Covers(day) {
			continue
		}
		index, ok := spread.byMonth[spreadKey(fields, spread.field, day.Format("2006-01"))]
		if !ok {
			continue
		}
		cells.used[index] = true
		monthDays := float64(time.Date(day.Year(), day.Month()+1, 0, 0, 0, 0, 0, time.UTC).Day())
		line := cells.lines[index][cells.fields:]
		for value := 0; value < width && value < len(line); value++ {
			if model.IsHidden(line[value]) {
				hidden[value], found = true, true
				continue
			}
			number, ok := numericValue(line[value])
			if !ok {
				continue
			}
			if value < len(spread.additive) && spread.additive[value] {
				number /= monthDays
			}
			sums[value] += number
			counts[value]++
			found = true
		}
	}
	if !found {
		return nil, false
	}
	out := make([]any, width)
	for value := range out {
		switch {
		case hidden[value]:
			out[value] = model.HiddenAlso
		case counts[value] == 0:
			out[value] = nil
		case value < len(spread.additive) && spread.additive[value]:
			out[value] = sums[value]
		default:
			out[value] = sums[value] / float64(counts[value])
		}
	}
	return out, true
}

// months are the months of the days a week or day covers.
func (spread *comparedSpread) months(value any) []string {
	text := csvValue(value)
	if len(text) < 10 {
		return nil
	}
	start, err := time.Parse("2006-01-02", text[:10])
	if err != nil {
		return nil
	}
	first, last := start.Format("2006-01"), start.AddDate(0, 0, spread.days-1).Format("2006-01")
	if first == last {
		return []string{first}
	}
	return []string{first, last}
}

// comparedTotals makes a laid-out pivot's totals of a compared table add up
// its lines, as the pivot on screen does. Shared out over weeks or days, a
// Sum or Count of a total is the sum of what its weeks were given, so it
// covers the same days, not the whole months, which can run past the first
// and last week shown; any other summary (an Average) keeps the compared
// table's own. Kept to the pivot's own rows (ownRows), every total covers
// those rows alone (ownRowsTotals).
type comparedTotals struct {
	full     *comparedCells
	measures []model.AggregateMeasure
	leaf     [][]any
	rows     int
	fields   int
	ownRows  bool
	cover    *model.DateCover
	// filters are those the cells were read under besides the compared
	// table's own, which its totals are read under too.
	filters []model.Filter
	// all is, under a Top N, the same for the pivot without it, for the levels
	// that cover every row: those of up to `whole` row fields. Without it (too
	// large to read) shared-out totals keep the compared table's own, and
	// those kept to the pivot's rows are blank.
	all   *comparedTotals
	whole int
	ruled bool
}

// levelTotals is how one level of a compared table's totals is read and made
// to add up the lines.
type levelTotals struct {
	filters []model.Filter
	addUp   func(*comparedCells) *comparedCells
}

// forLevel is how a level's compared cells are made to add up its lines, or
// nil when they are right as they are read.
func (totals *comparedTotals) forLevel(rows int, columns bool) *levelTotals {
	if totals == nil || !columns {
		return totals.forParts(rows, 0)
	}
	return totals.forParts(rows, totals.fields-totals.rows)
}

// forWhole is forLevel for the total of every row of a level's groups, those a
// Top N leaves out too: what a share of a parent is of.
func (totals *comparedTotals) forWhole(rows int, columns bool) *levelTotals {
	if totals == nil || !totals.ruled {
		return totals.forLevel(rows, columns)
	}
	if totals.all == nil && totals.ownRows {
		return &levelTotals{addUp: blankTotals}
	}
	return totals.all.forLevel(rows, columns)
}

// forParts is forLevel for a level by the first `columns` column fields.
func (totals *comparedTotals) forParts(rows, columns int) *levelTotals {
	if totals == nil {
		return nil
	}
	if totals.ruled && rows <= totals.whole {
		if totals.all == nil && totals.ownRows {
			return &levelTotals{addUp: blankTotals}
		}
		return totals.all.forParts(rows, columns)
	}
	var kept []int
	for index := 0; index < totals.fields; index++ {
		if index < rows || (index >= totals.rows && index < totals.rows+columns) {
			kept = append(kept, index)
		}
	}
	if totals.ownRows {
		if len(kept) == totals.fields {
			return nil
		}
		return &levelTotals{filters: totals.filters, addUp: func(level *comparedCells) *comparedCells { return totals.ownRowsTotals(level, kept) }}
	}
	for _, index := range kept {
		if index == totals.full.spread.field {
			return nil
		}
	}
	return &levelTotals{addUp: func(level *comparedCells) *comparedCells { return totals.respread(level, kept) }}
}

func (totals *comparedTotals) respread(level *comparedCells, kept []int) *comparedCells {
	if level == nil || level.fields != len(kept) {
		return level
	}
	additive := totals.full.spread.additive
	width := len(level.columns)
	type sum struct {
		fields []any
		values []float64
		found  []bool
		hidden []bool
	}
	var order []string
	sums := map[string]*sum{}
	for _, line := range totals.leaf {
		if len(line) < totals.fields {
			continue
		}
		values, ok := totals.full.spread.values(totals.full, line[:totals.fields])
		if !ok {
			continue
		}
		fields := make([]any, len(kept))
		for at, index := range kept {
			fields[at] = line[index]
		}
		key := fieldsKey(fields)
		group := sums[key]
		if group == nil {
			group = &sum{fields: fields, values: make([]float64, width), found: make([]bool, width), hidden: make([]bool, width)}
			sums[key] = group
			order = append(order, key)
		}
		for value := 0; value < width && value < len(values); value++ {
			group.hidden[value] = group.hidden[value] || model.IsHidden(values[value])
			if number, ok := numericValue(values[value]); ok && value < len(additive) && additive[value] {
				group.values[value] += number
				group.found[value] = true
			}
		}
	}
	out := &comparedCells{columns: level.columns, fields: level.fields, byFields: map[string]int{}, truncated: level.truncated || totals.full.truncated, queryID: level.queryID}
	for _, key := range order {
		group := sums[key]
		line := make([]any, level.fields+width)
		copy(line, group.fields)
		if index, ok := level.byFields[key]; ok {
			copy(line[level.fields:], level.lines[index][level.fields:])
		}
		for value := 0; value < width; value++ {
			if value < len(additive) && additive[value] {
				line[level.fields+value] = nil
				if group.found[value] {
					line[level.fields+value] = group.values[value]
				}
				if group.hidden[value] {
					line[level.fields+value] = model.HiddenAlso
				}
			}
		}
		out.byFields[key] = len(out.lines)
		out.lines = append(out.lines, line)
	}
	// A total no week reached keeps the compared table's own line.
	for _, line := range level.lines {
		key := fieldsKey(line[:level.fields])
		if _, ok := out.byFields[key]; ok {
			continue
		}
		out.byFields[key] = len(out.lines)
		out.lines = append(out.lines, line)
	}
	out.used = make([]bool, len(out.lines))
	return out
}

// sharesMonths is whether a compared table by month is shared out over the
// pivot's weeks or days.
func sharesMonths(pivot, compare model.PivotSpec) bool {
	theirs := append(append([]string(nil), compare.Rows...), compare.Columns...)
	for index, field := range append(append([]string(nil), pivot.Rows...), pivot.Columns...) {
		if bucket := fieldBucket(field); index < len(theirs) && (bucket == "week" || bucket == "day") && fieldBucket(theirs[index]) == "month" {
			return true
		}
	}
	return false
}

// comparedTotalsOf is how a pivot's totals add up its lines beside a compared
// table by month shared out over its weeks or days, or one kept to its own
// rows; nil for any other. `leaf` are the pivot's lines read in full.
func (app application) comparedTotalsOf(ctx context.Context, provider any, ticket model.ExportTicket, leaf *pivotLines) (*comparedTotals, error) {
	compare := ticket.PivotOptions.Compare
	if compare == nil || leaf == nil || ticket.Pivot == nil {
		return nil, nil
	}
	fields := len(ticket.Pivot.Rows) + len(ticket.Pivot.Columns)
	if len(compare.Rows)+len(compare.Columns) != fields {
		return nil, nil
	}
	ownRows := comparedOwnRows(*ticket.Pivot, *compare)
	if !ownRows && !sharesMonths(*ticket.Pivot, *compare) {
		return nil, nil
	}
	asked, spec := *compare, *ticket.Pivot
	ruled := keepsSomeRows(spec)
	var all *comparedTotals
	var kept []model.Filter
	if (ruled || ownRows) && spec.HideSmall == nil {
		var err error
		if _, kept, err = keptRowsFilters(ctx, &model.SliceExportStream{Header: leaf.columns, Rows: leaf.lines}, spec, asked); err != nil {
			return nil, err
		}
		asked.Filters = append(slices.Clone(asked.Filters), kept...)
	}
	if ruled {
		// The kept rows add up to their own totals only; the grand total adds
		// up every row's, as without the rule.
		var err error
		if all, err = app.comparedTotalsOfAll(ctx, provider, ticket); err != nil {
			return nil, err
		}
	}
	full, err := app.readComparedCells(ctx, provider, asked)
	if err != nil {
		return nil, err
	}
	spreadComparedCells(full, *ticket.Pivot, *compare)
	if full.spread == nil && !ownRows {
		return nil, nil
	}
	return &comparedTotals{full: full, measures: compare.Measures, leaf: leaf.lines, rows: len(ticket.Pivot.Rows), fields: fields, ownRows: ownRows, cover: compare.Cover, filters: kept, all: all, whole: spec.OtherLevel(), ruled: ruled}, nil
}

// comparedTotalsOfAll is comparedTotalsOf for a ruled pivot without its rule,
// or nil when that pivot is too large to add up.
func (app application) comparedTotalsOfAll(ctx context.Context, provider any, ticket model.ExportTicket) (*comparedTotals, error) {
	spec := *ticket.Pivot
	spec.RowRule = nil
	ticket.Pivot = &spec
	lines, _, _, ok, err := app.readLevel(ctx, provider, levelTicket(ticket, len(spec.Rows), len(spec.Columns) > 0), ticket, nil)
	if err != nil || !ok {
		return nil, err
	}
	all, err := app.comparedTotalsOf(ctx, provider, ticket, lines)
	if err != nil || all == nil || all.full.truncated {
		return nil, err
	}
	return all, nil
}
