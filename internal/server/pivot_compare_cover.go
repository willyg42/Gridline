package server

import (
	"context"
	"slices"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// A date filter can start or end inside a month, and a table by month (a
// target) has one figure for it, dated its first day. Read under that filter
// as it is, the month's target would be left out while its sales are not. So
// the months the filter cuts are read whole and their Sum or Count is shared
// by the days the filter covers, in the cells and in every total; a value that
// does not add up over days is blank there. The page does the same
// (web/app/pivot-blend-cover.js).

// monthsSharedItem is the record's line for it.
const monthsSharedItem = "Months covered in part"

// withDateCover reads a compared table by whole months where the pivot's date
// filters or the data's own first and last days cut them, noting which days
// they cover. The table is left as it is
// when no month is cut, or when it has more than one date a month: the
// filter then picks its days itself.
func (app application) withDateCover(ctx context.Context, provider any, pivot, compare model.PivotSpec, today time.Time) model.PivotSpec {
	if compare.Cover != nil {
		return compare
	}
	theirs := append(append([]model.Filter(nil), compare.Filters...), compare.PivotFilters...)
	lacking := filtersNotReached(pivot, compare)
	has := func(column string) bool {
		return !slices.ContainsFunc(lacking, func(filter model.Filter) bool { return strings.EqualFold(filter.Column, column) })
	}
	for _, pair := range comparedDates(pivot, compare, theirs) {
		cover := model.DateCoverOf(pivot.Filters, pivot.PivotFilters, pair[0], pair[1], has, app.dataSpanOf(ctx, provider, pivot, pair[0]), today)
		if cover == nil {
			continue
		}
		cover.Spread = sharesMonths(pivot, compare)
		cover.Hides = compare.HideSmall != nil
		if !cover.Spread && !app.byMonth(ctx, provider, compare, cover) {
			continue
		}
		if !cover.Mixed && cover.Filtered() {
			compare.Filters = append(withoutDateFilters(compare.Filters, cover.Other), cover.Widened()...)
			compare.PivotFilters = withoutDateFilters(compare.PivotFilters, cover.Other)
		}
		compare.Cover = cover
		return compare
	}
	return compare
}

// dataSpanOf is the first and last date the whole of a pivot's table has,
// whatever the pivot is filtered to (a restaurant that closed still has its
// targets); zero when it cannot be read.
func (app application) dataSpanOf(ctx context.Context, provider any, pivot model.PivotSpec, column string) model.DateSpan {
	aggregator, ok := provider.(model.TableAggregator)
	if !ok {
		return model.DateSpan{}
	}
	result, err := aggregator.Aggregate(ctx, model.AggregateSpec{
		Source: pivot.Source, CalculatedColumns: pivot.CalculatedColumns,
		Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 1, Spans: []string{column},
	})
	if err != nil || len(result.Spans) == 0 {
		app.logger.Debug("the data's dates were not read", "error", err)
		return model.DateSpan{}
	}
	return result.Spans[0]
}

// comparedDates are the date columns a pivot is filtered by that its compared
// table has too, each with that table's own.
func comparedDates(pivot, compare model.PivotSpec, theirs []model.Filter) [][2]string {
	fields := append(append([]string(nil), pivot.Rows...), pivot.Columns...)
	others := append(append([]string(nil), compare.Rows...), compare.Columns...)
	var pairs [][2]string
	for _, filter := range append(append([]model.Filter(nil), pivot.Filters...), pivot.PivotFilters...) {
		if slices.ContainsFunc(pairs, func(pair [2]string) bool { return strings.EqualFold(pair[0], filter.Column) }) {
			continue
		}
		grouped := false
		for index, field := range fields {
			column, bucket := model.SplitDimension(field)
			if index < len(others) && bucket != "" && !model.IsNumberBand(bucket) && strings.EqualFold(column, filter.Column) {
				other, _ := model.SplitDimension(others[index])
				pairs, grouped = append(pairs, [2]string{filter.Column, other}), true
				break
			}
		}
		if grouped {
			continue
		}
		// Not a field of the pivot: the filter that table was given for it.
		at := slices.IndexFunc(theirs, func(other model.Filter) bool {
			return strings.EqualFold(filter.Column, other.Column) && sameCondition(filter, other)
		})
		if at < 0 {
			at = slices.IndexFunc(theirs, func(other model.Filter) bool { return sameCondition(filter, other) })
		}
		if at >= 0 {
			pairs = append(pairs, [2]string{filter.Column, theirs[at].Column})
		}
	}
	return pairs
}

// withoutDateFilters leaves out the filters on a date column, but for those
// joined by OR to another column's.
func withoutDateFilters(filters []model.Filter, column string) []model.Filter {
	mixed := map[string]bool{}
	for _, filter := range filters {
		if model.NormalizedFilterGroupLogic(filter) == "or" && !strings.EqualFold(filter.Column, column) {
			mixed[model.NormalizedFilterGroup(filter)] = true
		}
	}
	return slices.DeleteFunc(slices.Clone(filters), func(filter model.Filter) bool {
		return strings.EqualFold(filter.Column, column) && !mixed[model.NormalizedFilterGroup(filter)]
	})
}

// byMonth asks whether a compared table has one date a month at most, from
// the dates in the cut months and the one before them.
func (app application) byMonth(ctx context.Context, provider any, compare model.PivotSpec, cover *model.DateCover) bool {
	stream, err := app.openPivotExport(ctx, provider, model.PivotSpec{
		Source: compare.Source, CalculatedColumns: compare.CalculatedColumns, Filters: cover.ProbeFilters(),
		Rows: []string{cover.Other + "@day"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: model.ProbeLimit,
	}, model.ProbeLimit)
	if err != nil {
		// Not a date after all, or not readable: the read itself says so.
		app.logger.Debug("the compared table's dates were not read", "error", err)
		return false
	}
	defer stream.Close()
	var dates []string
	for {
		row, ok, err := stream.Next()
		if err != nil || !ok || len(row) == 0 {
			return err == nil && model.ByMonth(dates)
		}
		dates = append(dates, csvValue(row[0]))
	}
}

// sharedMonths is what sharing a compared table's cut months by days did: the
// months it has a value for, whether a value was left blank, and whether there
// were too many values to share.
type sharedMonths struct {
	months  []string
	blanks  bool
	tooMany bool
}

// addsOverDays is whether a value adds up over days, so a month's can be shared.
func addsOverDays(measure model.AggregateMeasure) bool {
	name := strings.ToLower(strings.TrimSpace(measure.Function))
	return (name == "sum" || name == "count") && measure.TimeRule == ""
}

// shareCoveredMonths turns cells read over whole months into those of the days
// the pivot's filters cover. `rows` and `columns` are the fields the cells are
// by, which for a total are fewer than the pivot's.
func (app application) shareCoveredMonths(ctx context.Context, provider any, cells *comparedCells, spec model.PivotSpec, rows, columns []string) error {
	cover := spec.Cover
	if cover == nil {
		return nil
	}
	if cover.Mixed {
		for _, line := range cells.lines {
			clear(line[cells.fields:])
		}
		cells.shared = &sharedMonths{}
		return nil
	}
	month := cover.Other + "@month"
	fields := append(append([]string(nil), rows...), columns...)
	at := slices.IndexFunc(fields, func(field string) bool { return strings.EqualFold(field, month) })
	if cover.Spread && at >= 0 {
		// Shared out over each week or day instead, those covered alone.
		return nil
	}
	parts := cells
	switch {
	case at < 0 && cover.Hides:
		// The cut part of a month beside its whole ones could be a small
		// group, or give one away: what would need it is blank.
		parts = nil
	case at < 0:
		var err error
		if parts, err = app.readCutMonths(ctx, provider, spec, rows, columns, month); err != nil {
			return err
		}
		if parts != nil {
			at = len(fields)
		}
	}
	shareMonths(cells, parts, spec, at)
	return nil
}

// readCutMonths reads a level of a compared table by its cut months too, as
// its last field, or gives nil when they are too many.
func (app application) readCutMonths(ctx context.Context, provider any, spec model.PivotSpec, rows, columns []string, month string) (*comparedCells, error) {
	if len(rows)+len(columns) >= maximumCoverFields {
		return nil, nil
	}
	cover := spec.Cover
	spec.Cover, spec.RowRule = nil, nil
	spec.Filters = append(slices.Clone(spec.Filters), cover.CutFilters()...)
	spec.Rows, spec.Columns = slices.Clone(rows), slices.Clone(columns)
	reordered := false
	if len(columns) < 3 {
		spec.Columns = append(spec.Columns, month)
	} else {
		spec.Rows = append(spec.Rows, month)
		reordered = true
	}
	parts, err := app.readComparedCells(ctx, provider, spec)
	if err != nil {
		return nil, err
	}
	if parts.truncated {
		return nil, nil
	}
	if reordered {
		for _, line := range parts.lines {
			value := line[len(rows)]
			copy(line[len(rows):parts.fields-1], line[len(rows)+1:parts.fields])
			line[parts.fields-1] = value
		}
	}
	return parts, nil
}

// maximumCoverFields is the most fields a pivot has: one that has them all
// has no room for the month its cells are shared by.
const maximumCoverFields = 6

// shareMonths takes from each cell what its cut months have for the days not
// covered. `parts` are the cells by month (field `at`), themselves when they
// are by month already; nil when they could not be read, which blanks them.
func shareMonths(cells, parts *comparedCells, spec model.PivotSpec, at int) {
	cover := spec.Cover
	shared := &sharedMonths{}
	cells.shared = shared
	width := len(cells.columns)
	if parts == nil {
		shared.tooMany = true
		for _, line := range cells.lines {
			clear(line[cells.fields:])
		}
		return
	}
	adds := make([]bool, width)
	for index := range adds {
		adds[index] = index < len(spec.Measures) && addsOverDays(spec.Measures[index])
	}
	type cut struct{ lost []float64 }
	cuts := map[string]*cut{}
	seen := map[string]bool{}
	gone := map[string]bool{}
	for _, line := range parts.lines {
		month := monthText(line[at])
		covered, days := cover.Share(month)
		if days == 0 || covered == days {
			continue
		}
		values := line[parts.fields:]
		if parts == cells {
			key := fieldsKey(line[:cells.fields])
			if covered == 0 {
				gone[key] = true
				continue
			}
			for index := 0; index < width && index < len(values); index++ {
				number, ok := numericValue(values[index])
				if ok || model.IsHidden(values[index]) {
					seen[month] = true
				}
				switch {
				case ok && adds[index]:
					values[index] = number * float64(covered) / float64(days)
				case !adds[index] && !cover.Spread:
					shared.blanks = shared.blanks || ok
					values[index] = nil
				}
			}
			continue
		}
		key := fieldsKey(line[:cells.fields])
		found := cuts[key]
		if found == nil {
			found = &cut{lost: make([]float64, width)}
			cuts[key] = found
		}
		for index := 0; index < width && index < len(values); index++ {
			if number, ok := numericValue(values[index]); ok {
				if covered > 0 {
					seen[month] = true
				}
				found.lost[index] += number * float64(days-covered) / float64(days)
			}
		}
	}
	if len(gone) > 0 {
		cells.lines = slices.DeleteFunc(cells.lines, func(line []any) bool { return gone[fieldsKey(line[:cells.fields])] })
		cells.byFields = map[string]int{}
		for index, line := range cells.lines {
			cells.byFields[fieldsKey(line[:cells.fields])] = index
		}
		cells.used = make([]bool, len(cells.lines))
	}
	for _, line := range cells.lines {
		found := cuts[fieldsKey(line[:cells.fields])]
		if found == nil {
			continue
		}
		values := line[cells.fields:]
		for index := range values {
			number, ok := numericValue(values[index])
			switch {
			case ok && adds[index]:
				values[index] = number - found.lost[index]
			case !adds[index] && !cover.Spread:
				shared.blanks = shared.blanks || ok
				values[index] = nil
			}
		}
	}
	for month := range seen {
		shared.months = append(shared.months, month)
	}
	slices.Sort(shared.months)
}

// monthsSharedNotes are the record's line on the months shared by days, if any.
func monthsSharedNotes(spec model.PivotSpec, cells *comparedCells) [][2]string {
	if spec.Cover == nil || cells == nil || cells.shared == nil {
		return nil
	}
	table := spec.Source[strings.LastIndex(spec.Source, ".")+1:]
	if text := spec.Cover.Text(table, cells.shared.months, cells.shared.blanks, cells.shared.tooMany); text != "" {
		return [][2]string{{monthsSharedItem, text}}
	}
	return nil
}
