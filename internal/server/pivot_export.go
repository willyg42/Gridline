package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/willyg42/gridline/internal/model"
)

// Full pivot export: "Export full pivot" streams every leaf cell of the pivot,
// one line per combination of row and column fields with each value, instead of
// only the cells the grid shows. It uses the same tickets, limits and download
// route as the full filtered export.

var errPivotExportUnsupported = errors.New("pivot export is not enabled for this data provider")

const maximumMeasureNameLength = 80

// measureHeaders checks the custom value names sent with a pivot export: at
// most one per value, each trimmed and at most 80 characters. "" keeps the
// value's own name.
func measureHeaders(names []string, measures int) ([]string, error) {
	if len(names) > measures {
		return nil, errors.New("there are more value names than values")
	}
	cleaned := make([]string, len(names))
	for index, name := range names {
		name = strings.TrimSpace(name)
		if utf8.RuneCountInString(name) > maximumMeasureNameLength {
			return nil, fmt.Errorf("a value name may be at most %d characters", maximumMeasureNameLength)
		}
		cleaned[index] = name
	}
	return cleaned, nil
}

// namedExport replaces the headers of the value columns, which are the last
// columns of a pivot export, with the names the person gave them.
type namedExport struct {
	model.ExportStream
	columns []model.ExportColumn
}

func (export namedExport) Columns() []model.ExportColumn { return export.columns }

func withMeasureHeaders(stream model.ExportStream, names []string, measures int) model.ExportStream {
	columns := append([]model.ExportColumn(nil), stream.Columns()...)
	first := len(columns) - measures
	if first < 0 || !slices.ContainsFunc(names, func(name string) bool { return name != "" }) {
		return stream
	}
	for index, name := range names {
		if name != "" {
			columns[first+index].Header = name
		}
	}
	return namedExport{ExportStream: stream, columns: columns}
}

// validatePivotExport checks a pivot definition and that the provider can
// export it, without running anything.
func validatePivotExport(provider any, spec *model.PivotSpec) error {
	if err := model.ValidatePivotSpec(spec); err != nil {
		return err
	}
	if _, ok := provider.(model.PivotExporter); ok {
		return nil
	}
	if _, ok := provider.(model.TableAggregator); ok {
		return nil
	}
	return errPivotExportUnsupported
}

// openPivotExport streams the pivot from a provider that can, or else builds it
// from grouped queries. That second path is a bounded adapter for providers
// without PivotExporter (the demo): it holds at most the largest pivot grid in
// memory and reports the export as cut short beyond that.
func (app application) openPivotExport(ctx context.Context, provider any, spec model.PivotSpec, limit int64) (model.ExportStream, error) {
	if spec.HideSmall != nil {
		return app.openSmallGroupsExport(ctx, spec, limit)
	}
	if exporter, ok := provider.(model.PivotExporter); ok {
		return exporter.OpenPivotExport(ctx, spec, limit)
	}
	if _, ok := provider.(model.TableAggregator); !ok {
		return nil, errPivotExportUnsupported
	}
	spec.Limit = int(min(limit, int64(model.PivotLeafLimit(len(spec.Measures)))))
	result, err := app.pivotFromAggregates(ctx, spec)
	if err != nil {
		return nil, err
	}
	return pivotResultStream(result), nil
}

// pivotResultStream gives a pivot's cells as an export's lines.
func pivotResultStream(result model.PivotResult) *model.SliceExportStream {
	leaf := result.Leaf
	header := make([]model.ExportColumn, len(leaf.Columns))
	for index, column := range leaf.Columns {
		header[index] = model.ExportColumn{Header: column.Label, Type: column.Type}
	}
	rows := make([][]any, 0, len(leaf.Rows))
	for _, cell := range leaf.Rows {
		row := make([]any, len(leaf.Columns))
		for index, column := range leaf.Columns {
			row[index] = cell[column.Key]
		}
		rows = append(rows, row)
	}
	return &model.SliceExportStream{Header: header, Rows: rows, Cut: leaf.Truncated, QueryText: leaf.QueryID, Others: result.OtherGroups, Tied: result.TiedPastLimit, GroupOthers: result.GroupOthers}
}

var errExportUnsupported = errors.New("export is not enabled for this data provider")

// openTicketStream opens what a ticket exports: its rows, or its pivot as
// the pivot is shown. notes are lines for the file's record that are known
// only now (the whole periods kept).
func (app application) openTicketStream(ctx context.Context, provider any, ticket model.ExportTicket) (model.ExportStream, [][2]string, error) {
	if ticket.Pivot == nil {
		exporter, ok := provider.(model.RowExporter)
		if !ok {
			return nil, nil, errExportUnsupported
		}
		stream, err := exporter.OpenExport(ctx, ticket.Spec, ticket.RowLimit)
		return stream, nil, err
	}
	ticket, notes, err := app.foldWholePeriods(ctx, provider, ticket, false)
	if err != nil {
		return nil, nil, err
	}
	stream, more, err := app.openPivotLines(ctx, provider, ticket, nil)
	return stream, append(notes, more...), err
}

// foldWholePeriods turns "leave out partial periods" into filters on the
// pivot (and on a compared table, by its own date), worked out from the data
// as it is now, so every summary of one file covers the same periods.
// The partial periods a pivot keeps are found too, for the file's record to
// name; with markPartial (an Excel file) the file marks them as well.
func (app application) foldWholePeriods(ctx context.Context, provider any, ticket model.ExportTicket, markPartial bool) (model.ExportTicket, [][2]string, error) {
	spec := *ticket.Pivot
	var compare *model.PivotSpec
	if ticket.PivotOptions.Compare != nil {
		copied := withoutKeptRows(spec, *ticket.PivotOptions.Compare)
		compare = &copied
	}
	var notes [][2]string
	// The filters the dates are read under, before any of its own are added.
	coverage, _ := model.CoverageSpec(spec)
	asked := coverage.Filters
	if len(model.PivotSpans(spec)) == 0 {
		// No date field is grouped into periods (it was taken out since): the
		// setting means nothing, and the record does not mention it.
		ticket.PivotOptions.WholePeriods, ticket.PivotOptions.LatestPeriods = false, 0
	}
	if ticket.PivotOptions.WholePeriods {
		periods, err := wholePeriodsOf(ctx, provider, spec, ticket.PivotOptions.LatestPeriods)
		if err != nil {
			return ticket, nil, err
		}
		if periods.None {
			// The pivot shows its partial periods then, tagged, rather than
			// nothing: the file has the same rows, marked the same way.
			if ticket.NoWhole != nil {
				*ticket.NoWhole = periods
			}
			ticket.PivotOptions.WholePeriods, ticket.PivotOptions.LatestPeriods = false, 0
			ticket, notes, err := app.foldWholePeriods(ctx, provider, ticket, markPartial)
			if !markPartial && !slices.ContainsFunc(notes, func(note [2]string) bool { return note[0] == partialPeriodsItem }) {
				notes = append(notes, [2]string{"Partial periods", fmt.Sprintf("kept: the data covers no whole %s", periods.Period)})
			}
			return ticket, notes, err
		}
		spec.PivotFilters = append(append([]model.Filter(nil), spec.PivotFilters...), periods.Filters()...)
		ticket.Covered = &periods
		ticket.DataEnd = model.DataEndOf(periods, asked, "", time.Now())
		if err := model.ValidatePivotSpec(&spec); err != nil {
			return ticket, nil, err
		}
		notes = append(notes, [2]string{"Partial periods", wholePeriodsText(periods)})
		if compare != nil {
			// The compared table covers the same whole periods, by its own date.
			compare.PivotFilters = append(append([]model.Filter(nil), compare.PivotFilters...), comparedFilters(spec, *compare, periods.Filters())...)
			if err := model.ValidatePivotSpec(compare); err != nil {
				return ticket, nil, err
			}
		}
	}
	if !ticket.PivotOptions.WholePeriods && len(model.PivotSpans(spec)) > 0 {
		// Partial periods kept are marked as the pivot marks them.
		periods, err := wholePeriodsOf(ctx, provider, spec, 0)
		switch {
		case err != nil:
			app.logger.Debug("export leaves partial periods unmarked", "error", err)
		case len(periods.Kept) > 0 && !markPartial:
			if ticket.TextPartial != nil {
				*ticket.TextPartial = periods
			}
			if text := partialPeriodsText(periods); text != "" {
				notes = append(notes, [2]string{partialPeriodsItem, strings.Replace(text, partialMarked, partialUnmarked, 1)})
			}
		case len(periods.Kept) > 0:
			// With no whole period at all every period is marked partial, so
			// none is called the latest complete one.
			ticket.Partial = &periods
			if ticket.TextPartial != nil {
				*ticket.TextPartial = periods
			}
			ticket.Covered = dataSpan(periods)
			ticket.DataEnd = model.DataEndOf(periods, asked, "", time.Now())
			if text := partialPeriodsText(periods); text != "" {
				notes = append(notes, [2]string{"Partial periods", text})
			}
		}
	}
	if compare != nil {
		covered := app.withDateCover(ctx, provider, spec, *compare, time.Now())
		compare = &covered
		against := " cover part of their period"
		for index := range notes {
			if notes[index][0] != partialPeriodsItem {
				continue
			}
			text, marked := strings.CutSuffix(notes[index][1], partialAlone)
			switch {
			case !marked:
			case covered.Cover != nil && !covered.Cover.Mixed:
				notes[index][1] = text + against + ", so they are not comparable with a whole period; " + strings.Replace(partialShared, "%s", monthsSharedItem, 1)
			default:
				notes[index][1] = text + against + ", so they are not comparable with a whole period's target"
			}
		}
	}
	ticket.Pivot = &spec
	ticket.PivotOptions.Compare = compare
	ticket.PivotOptions.WholePeriods, ticket.PivotOptions.LatestPeriods = false, 0
	return ticket, notes, nil
}

// openPivotLines streams a pivot's cells, one line per combination of its
// row and column fields, with its value columns as shown and any compared
// table's values beside them.
// `totals`, for a total level, makes its compared values add up the pivot's
// lines (comparedTotals); nil when they are right as they are read.
func (app application) openPivotLines(ctx context.Context, provider any, ticket model.ExportTicket, totals *levelTotals) (model.ExportStream, [][2]string, error) {
	spec := *ticket.Pivot
	var notes [][2]string
	var compared *comparedCells
	readCompared := func(kept []model.Filter) (err error) {
		compare := ticket.PivotOptions.Compare
		if compare == nil {
			return nil
		}
		asked := *compare
		if totals != nil && totals.filters != nil {
			kept = totals.filters
		}
		asked.Filters = append(slices.Clone(asked.Filters), kept...)
		if compared, err = app.readComparedCells(ctx, provider, asked); err != nil {
			return err
		}
		spreadComparedCells(compared, spec, *compare)
		if totals != nil {
			compared = totals.addUp(compared)
		}
		notes = append(notes, comparedNote(*compare, compared, ticket.CompareLabels))
		notes = append(notes, monthsSharedNotes(*compare, compared)...)
		return nil
	}
	// Read before the pivot's own cells, so that one connection is held at a
	// time; after them where it is read for their rows: under a Top N, or a
	// search or filter the other table lacks.
	ownRows := ticket.PivotOptions.Compare != nil && comparedOwnRows(spec, *ticket.PivotOptions.Compare)
	ruled := ownRows || (ticket.PivotOptions.Compare != nil && keepsSomeRows(spec))
	if !ruled {
		if err := readCompared(nil); err != nil {
			return nil, nil, err
		}
	}
	stream, err := app.openPivotExport(ctx, provider, spec, ticket.RowLimit)
	if err != nil {
		return nil, nil, err
	}
	source := stream
	if ruled && spec.HideSmall != nil {
		// Read for its every row, as its totals are: its values for some rows
		// less those for all would give away what it hides.
		if err := readCompared(nil); err != nil {
			source.Close()
			return nil, nil, err
		}
	} else if ruled {
		var kept []model.Filter
		if stream, kept, err = keptRowsFilters(ctx, stream, spec, *ticket.PivotOptions.Compare); err == nil {
			err = readCompared(kept)
		}
		if err != nil {
			source.Close()
			return nil, nil, err
		}
	}
	// The cells as read, which count the rows a Top N left out: the streams
	// that rename values or add a compared table's do not pass that on.
	cells := source
	leftOut, err := app.comparedLeftOutOf(ctx, provider, ticket, compared, ruled)
	if err != nil {
		source.Close()
		return nil, nil, err
	}
	stream = withMeasureHeaders(stream, ticket.MeasureNames, len(spec.Measures))
	if compared != nil {
		// Under a Top N or value filter only the rows it keeps are written, as
		// on screen: the other table's targets for the rest are left out.
		keptBy := 0
		if keepsSomeRows(spec) {
			keptBy = len(spec.Rows)
		}
		if stream, err = withComparedCells(stream, compared, len(spec.Measures), keptBy, ownRows); err != nil {
			source.Close()
			return nil, nil, err
		}
		if leftOut != nil && !keepsSomeRows(spec) {
			stream = &leftOutSeen{ExportStream: stream, found: leftOut}
		}
	}
	rowFields := spec.Rows
	if depth := ticket.AddUpRows; depth > 0 && depth < len(spec.Rows) {
		measures := spec.Measures
		if compare := ticket.PivotOptions.Compare; compared != nil && compare != nil {
			measures = append(append([]model.AggregateMeasure(nil), measures...), compare.Measures...)
		}
		if stream, err = addUpLines(stream, len(spec.Rows), len(spec.Columns), depth, measures); err != nil {
			return nil, nil, err
		}
		rowFields = spec.Rows[:depth]
	}
	var hidden *model.PivotHidden
	if spec.HideSmall != nil {
		hidden = &model.PivotHidden{Below: spec.HideSmall.Below}
	}
	return &otherCounting{hidden: hidden, ExportStream: withValueColumns(stream, ticket.PivotOptions.Values, ticket.PivotOptions.Summaries(spec), flagsOf(ticket, append(append([]string(nil), rowFields...), spec.Columns...))), cells: cells, kept: ruledItems(ticket), leftOut: leftOut}, notes, nil
}

// otherCounting keeps, through the streams that rename and add value
// columns, the count of rows the warehouse's Top N or value filter left out.
type otherCounting struct {
	model.ExportStream
	cells model.ExportStream
	// kept counts the rows a Top N or value filter keeps, as they are read,
	// and hidden the values of small groups that are not written.
	kept   *keptItems
	hidden *model.PivotHidden
	// leftOut finds what the compared table has and these lines do not.
	leftOut *comparedLeftOut
}

// HiddenValues is how many of the values read are hidden.
func (stream *otherCounting) HiddenValues() *model.PivotHidden { return stream.hidden }

func (stream *otherCounting) Next() ([]any, bool, error) {
	row, ok, err := stream.ExportStream.Next()
	if ok && err == nil {
		stream.kept.add(row)
		if stream.hidden != nil {
			for _, value := range row {
				stream.hidden.Add(value)
			}
		}
	}
	return row, ok, err
}

// RuleCount is what the rule did, once every line is read.
func (stream *otherCounting) RuleCount() (model.RuleCount, bool) {
	if stream.kept == nil {
		return model.RuleCount{}, false
	}
	count := model.RuleCount{Kept: stream.kept.count()}
	if left, ok := stream.OtherGroups(); ok {
		count.Left = &left
	}
	if tied, ok := stream.TiedPastLimit(); ok {
		count.Tied = &tied
	}
	return count, true
}

func (stream *otherCounting) TiedPastLimit() (int64, bool) {
	if counter, ok := stream.cells.(model.TieCounter); ok {
		return counter.TiedPastLimit()
	}
	return 0, false
}

func (stream *otherCounting) OtherGroups() (int64, bool) {
	if counter, ok := stream.cells.(model.OtherCounter); ok {
		return counter.OtherGroups()
	}
	return 0, false
}

func (stream *otherCounting) OthersByGroup() []model.PivotGroupOther {
	if counter, ok := stream.cells.(model.GroupOtherCounter); ok {
		return counter.OthersByGroup()
	}
	return nil
}

// maximumKeptCounted bounds the rows a value filter keeps that are counted
// by their names; past it the record says no number.
const maximumKeptCounted = 100_000

// keptItems counts the rows a rule keeps in lines of one cell each, by the
// labels that name a row.
type keptItems struct {
	depth int
	seen  map[string]bool
}

// ruledItems counts what a pivot's rule in the warehouse keeps, or is nil
// when it has none.
func ruledItems(ticket model.ExportTicket) *keptItems {
	rule, ok := pivotRuleOf(ticket)
	if !ok || rule.laidOnly {
		return nil
	}
	return &keptItems{depth: rule.depth, seen: map[string]bool{}}
}

func (kept *keptItems) add(row []any) {
	if kept == nil || len(kept.seen) > maximumKeptCounted || len(row) < kept.depth {
		return
	}
	kept.seen[labelKey(row[:kept.depth])] = true
}

func (kept *keptItems) count() int64 {
	if len(kept.seen) > maximumKeptCounted {
		return -1
	}
	return int64(len(kept.seen))
}

// dataSpan is the days the data covers, field by field: its first to its
// last, partial periods and all.
func dataSpan(periods model.WholePeriods) *model.WholePeriods {
	covered := model.WholePeriods{Period: periods.Period}
	for _, period := range periods.Kept {
		period.First, period.Last = period.DataFirst, period.DataLast
		covered.Kept = append(covered.Kept, period)
	}
	return &covered
}

// wholePeriodsOf works out, from the first and last date the data has under
// the pivot's date filters (model.CoverageSpec), which of its weeks, months, quarters or years are whole. It
// asks the warehouse for the dates with a one-row total, as the pivot on
// screen learns them from its grand total. latest, when not 0, keeps only that
// many of the latest whole ones.
func wholePeriodsOf(ctx context.Context, provider any, spec model.PivotSpec, latest int) (model.WholePeriods, error) {
	spans := model.PivotSpans(spec)
	if len(spans) == 0 {
		return model.WholePeriods{}, nil
	}
	aggregator, ok := provider.(model.TableAggregator)
	if !ok {
		return model.WholePeriods{}, errExportUnsupported
	}
	coverage, _ := model.CoverageSpec(spec)
	result, err := aggregator.Aggregate(ctx, model.AggregateSpec{
		Source: spec.Source, Filters: coverage.Filters, CalculatedColumns: spec.CalculatedColumns,
		Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 1, Spans: spans,
	})
	if err != nil {
		return model.WholePeriods{}, err
	}
	return model.LatestWholePeriodsOf(append(append([]string(nil), spec.Rows...), spec.Columns...), result.Spans, latest), nil
}

// wholePeriodsText says what an export that leaves partial periods out
// covers: "left out: only whole months are included, Nov 2025 to Sep 2026".
func wholePeriodsText(periods model.WholePeriods) string {
	if len(periods.Kept) == 0 {
		return "left out (there were none)"
	}
	parts := make([]string, 0, len(periods.Kept))
	for _, period := range periods.Kept {
		which := "only whole " + period.Period + "s are included"
		switch {
		case period.Latest == 1:
			which = "only the latest whole " + period.Period + " is included"
		case period.Latest > 1:
			which = fmt.Sprintf("only the latest %d whole %ss are included", period.Latest, period.Period)
		}
		if span := wholeSpanText(period); span != "" {
			which += ", " + span
		}
		parts = append(parts, which)
	}
	return "left out: " + strings.Join(parts, "; ")
}

// wholeSpanText is the periods a kept range runs over, named as the pivot
// names them ("Aug 2026 to Sep 2026"); weeks, by their first and last days.
func wholeSpanText(period model.WholePeriod) string {
	name := func(day string) string {
		if period.Period == "week" {
			if at, err := time.Parse(time.DateOnly, day); err == nil {
				return at.Format("Jan 2, 2006")
			}
		}
		return periodLabel(day, "date@"+period.Period)
	}
	first, last := name(period.First), name(period.Last)
	if first == last {
		return first
	}
	return first + " to " + last
}

// partialAlone ends the record of partial periods kept; with a compared table
// it says how that table's figures stand against them.
const (
	// How a record begins the partial periods of a file that marks them, and
	// of one that cannot.
	partialMarked   = "kept and marked (partial), as the pivot marks them: "
	partialUnmarked = "kept, with no mark in this file: "
	partialInColumn = "kept, with yes in the Partial period column: "
	partialAlone    = " cover part of their period, so they are not comparable with a whole period"
	partialShared   = "the compared table's figures for them are shared by the same days, so those are like for like (see %s)"
)

// partialPeriodsText says which periods a file keeps that the data covers
// only in part: "kept and marked (partial): months before 2025-11-01 or after
// 2026-09-30". Empty when every period is whole.
func partialPeriodsText(periods model.WholePeriods) string {
	parts := make([]string, 0, len(periods.Kept))
	for _, period := range periods.Kept {
		if period.First == "" || period.Last == "" {
			continue
		}
		if period.First > period.Last {
			parts = append(parts, fmt.Sprintf("all %ss (the data covers %s to %s, so no %s is whole)", period.Period, period.DataFirst, period.DataLast, period.Period))
			continue
		}
		parts = append(parts, fmt.Sprintf("%ss before %s or after %s", period.Period, period.First, period.Last))
	}
	if len(parts) == 0 {
		return ""
	}
	return partialMarked + strings.Join(parts, "; ") + partialAlone
}

// partialColumn heads the last column of a CSV or TSV file of a pivot that
// keeps partial periods: "yes" on a line of one. The periods themselves stay
// plain dates, so the other columns read as they always did.
const partialColumn = "Partial period"

// partialColumnSink writes that column after the file's own.
type partialColumnSink struct {
	rowSink
	marks partialMarks
	row   []any
}

func (sink *partialColumnSink) WriteRow(row []any) error {
	mark := ""
	if sink.marks.partialLine(row) {
		mark = "yes"
	}
	sink.row = append(append(sink.row[:0], row...), mark)
	return sink.rowSink.WriteRow(sink.row)
}

// partialMarks tells which lines of a file are of partial periods, by the
// date fields they start with.
type partialMarks struct {
	fields  []string
	periods model.WholePeriods
}

func (marks partialMarks) partialLine(row []any) bool {
	labels := slices.Clone(row[:min(len(row), len(marks.fields))])
	for index, label := range labels {
		text, isText := label.(string)
		// A period held as text says so itself in a file laid out as shown.
		if isText && strings.HasSuffix(text, " (partial)") {
			return true
		}
		if day, ok := labelDay(label); ok && marks.periods.Partial(marks.fields[index], day) {
			return true
		}
		// A month of the year is named by now; beside its year it is one month.
		if _, bucket := model.SplitDimension(marks.fields[index]); bucket == "monthofyear" && isText {
			if month, err := time.Parse("January", text); err == nil {
				labels[index] = int(month.Month())
			} else if month, err := time.Parse("Jan", text); err == nil {
				labels[index] = int(month.Month())
			}
		}
	}
	return partialMonth(labels, marks.fields, marks.periods) != ""
}

// withPartialColumn adds the Partial period column to a CSV or TSV file whose
// lines have partial periods (ticket.TextPartial, as the stream was opened),
// and has the file's record say where they are marked.
func withPartialColumn(format exportFormat, ticket model.ExportTicket, stream model.ExportStream, notes [][2]string) exportFormat {
	if ticket.Pivot == nil || ticket.TextPartial == nil {
		return format
	}
	fields := append([]string(nil), ticket.Pivot.Rows...)
	if depth := ticket.AddUpRows; depth > 0 && depth < len(fields) {
		fields = fields[:depth]
	}
	// A file laid out as the pivot is shown has its column fields as headings.
	if laid, ok := stream.(*model.SliceExportStream); !ok || laid.Labels == 0 {
		fields = append(fields, ticket.Pivot.Columns...)
	}
	periods := *ticket.TextPartial
	if !slices.ContainsFunc(fields, periods.HasPartial) && !(crossesMonths(fields, fields) && len(periods.Kept) > 0) {
		return format
	}
	for index := range notes {
		if notes[index][0] == partialPeriodsItem {
			notes[index][1] = strings.NewReplacer(partialUnmarked, partialInColumn, partialMarked, partialInColumn).Replace(notes[index][1])
		}
	}
	open := format.Open
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		sink, err := open(w, append(slices.Clone(columns), model.ExportColumn{Header: partialColumn, Type: "text"}))
		if err != nil {
			return nil, err
		}
		return &partialColumnSink{rowSink: sink, marks: partialMarks{fields: fields, periods: periods}}, nil
	}
	return format
}

// wantsPartialColumn says whether a format's file takes that column: a text
// file, which has no other way to mark a line.
func wantsPartialColumn(format string) bool { return format == "csv" || format == "tsv" }

// flagHeading ends the heading of the column beside a value that says whether
// its change is better or worse.
const flagHeading = " better/worse"

// valueColumnsExport writes the value columns a pivot shows instead of the
// summaries the warehouse returns: a summary may appear twice, under its own
// name, or shown against another summary of the same line (a difference, a
// % difference, a % of it). The summaries are the last columns of a pivot
// export.
type valueColumnsExport struct {
	model.ExportStream
	values  []model.PivotExportValue
	first   int
	columns []model.ExportColumn
	row     []any
	flags   *lineFlags
}

// lineFlags is what an Excel pivot's lines need for their F and U: the
// fields of these lines (a total's are fewer), all the pivot's fields, and
// its whole periods. A line of a partial period, or a total over one, is not
// marked against a whole period's value, as on screen.
type lineFlags struct {
	fields  []string
	all     []string
	partial *model.WholePeriods
}

// flagsOf is the flags of a ticket's lines with `fields`, or nil when its
// file does not mark values.
func flagsOf(ticket model.ExportTicket, fields []string) *lineFlags {
	if len(ticket.FlagFields) == 0 {
		return nil
	}
	return &lineFlags{fields: fields, all: ticket.FlagFields, partial: ticket.Partial}
}

// partialLine says whether a line covers a partial period: its own date
// label is one, or it totals over a date that has them.
func (flags *lineFlags) partialLine(labels []any) bool {
	if flags.partial == nil {
		return false
	}
	for index, field := range flags.fields {
		if index >= len(labels) {
			break
		}
		if day, ok := labelDay(labels[index]); ok && flags.partial.Partial(field, day) {
			return true
		}
	}
	for _, field := range flags.all {
		if !slices.Contains(flags.fields, field) && flags.partial.HasPartial(field) {
			return true
		}
	}
	return false
}

func withValueColumns(stream model.ExportStream, values []model.PivotExportValue, measures int, flags *lineFlags) model.ExportStream {
	source := stream.Columns()
	first := len(source) - measures
	if first < 0 || len(values) == 0 {
		return stream
	}
	columns := append([]model.ExportColumn(nil), source[:first]...)
	for _, value := range values {
		column := source[first+value.Measure]
		if value.Name != "" {
			column.Header = value.Name
		}
		// A difference of money is money; a share or a % change is a number.
		if value.Kind != "" && !(model.BaseKind(value.Kind) == "diffFromValue" && column.Type == "currency") {
			column.Type = "number"
		}
		column.Format = value.Code
		columns = append(columns, column)
		if flags != nil && value.Flag != nil && value.Kind != "" {
			columns = append(columns, model.ExportColumn{Header: column.Header + flagHeading, Type: "text"})
		}
	}
	return &valueColumnsExport{ExportStream: stream, values: values, first: first, columns: columns, row: make([]any, len(columns)), flags: flags}
}

func (export *valueColumnsExport) Columns() []model.ExportColumn { return export.columns }

func (export *valueColumnsExport) Next() ([]any, bool, error) {
	source, ok, err := export.ExportStream.Next()
	if !ok || err != nil {
		return source, ok, err
	}
	if len(source) < export.first+1 {
		return nil, false, errors.New("a pivot export line is shorter than its columns")
	}
	copy(export.row, source[:export.first])
	summaries := source[export.first:]
	partial := export.flags != nil && export.flags.partialLine(source[:export.first])
	at := export.first
	for _, value := range export.values {
		if value.Measure >= len(summaries) || value.CompareTo >= len(summaries) {
			return nil, false, errors.New("a pivot export line is shorter than its columns")
		}
		if value.Kind == "" {
			export.row[at] = summaries[value.Measure]
			at++
			continue
		}
		if value.Kind == model.LeftOutKind {
			// Never the amount a share was shown in place of.
			export.row[at] = nil
			at++
			continue
		}
		if model.ShareKinds[value.Kind] {
			// Divided by its total once the file is laid out (shareCells).
			export.row[at] = summaries[value.Measure]
			at++
			continue
		}
		if model.IsPreviousKind(value.Kind) {
			// Worked out across the columns or down the rows once the file
			// is laid out; a line holds the value itself.
			export.row[at] = summaries[value.Measure]
			at++
			if export.flags != nil && value.Flag != nil {
				export.row[at] = ""
				at++
			}
			continue
		}
		number, numberOK := numericValue(summaries[value.Measure])
		other, otherOK := numericValue(summaries[value.CompareTo])
		export.row[at] = model.ShownValue(value.Kind, number, other, numberOK, otherOK)
		if mark, hidden := hiddenOf(summaries[value.Measure], summaries[value.CompareTo]); hidden {
			export.row[at] = mark
		}
		at++
		if export.flags != nil && value.Flag != nil {
			mark := ""
			if numberOK && otherOK && !partial {
				mark = value.Flag.Mark(value.Kind, number, other)
			}
			export.row[at] = mark
			at++
		}
	}
	return export.row, true, nil
}

// comparedFilters are the pivot's filters for the compared table: each on a
// date field of the pivot moves to the compared table's field in the same
// place (Business date by month, Month by month).
func comparedFilters(pivot, compare model.PivotSpec, filters []model.Filter) []model.Filter {
	fields := append(append([]string(nil), pivot.Rows...), pivot.Columns...)
	others := append(append([]string(nil), compare.Rows...), compare.Columns...)
	var moved []model.Filter
	for _, filter := range filters {
		for index, field := range fields {
			column, _ := model.SplitDimension(field)
			if index < len(others) && strings.EqualFold(column, filter.Column) {
				var bucket string
				filter.Column, bucket = model.SplitDimension(others[index])
				// Weeks or days shared out from months keep the whole month a
				// range starts in: whole weeks from Nov 3 still need
				// November's line, dated Nov 1.
				if spread := fieldBucket(field); (spread == "week" || spread == "day") && strings.EqualFold(bucket, "month") {
					filter = fromMonthStart(filter)
				}
				moved = append(moved, filter)
				break
			}
		}
	}
	return moved
}

// fromMonthStart moves the start of a date range back to the first of its
// month ("2025-11-03" to "2025-11-01").
func fromMonthStart(filter model.Filter) model.Filter {
	switch filter.Operator {
	case "between", "greater_than", "greater_than_or_equal", "after", "on_or_after":
	default:
		return filter
	}
	if text := filter.Value; len(text) >= 10 && text[4] == '-' && text[7] == '-' {
		filter.Value = text[:8] + "01"
	}
	return filter
}

// comparedCells are the cells of a compared table's pivot, held to be joined
// to the pivot's lines by their field values, as the pivot on screen does. A
// compared table's pivot is bounded by the pivot cell limit, as on screen.
type comparedCells struct {
	columns   []model.ExportColumn
	fields    int
	lines     [][]any
	byFields  map[string]int
	used      []bool
	truncated bool
	queryID   string
	// spread, for a pivot by week or day compared with a table by month,
	// shares each month out over its days.
	spread *comparedSpread
	// shared is how the months a date filter cuts were shared by days.
	shared *sharedMonths
}

func (app application) readComparedCells(ctx context.Context, provider any, spec model.PivotSpec) (*comparedCells, error) {
	stream, err := app.openPivotExport(ctx, provider, spec, int64(model.PivotLeafLimit(len(spec.Measures))))
	if err != nil {
		return nil, err
	}
	defer stream.Close()
	columns := stream.Columns()
	fields := len(columns) - len(spec.Measures)
	if fields < 0 {
		return nil, errors.New("the compared table's pivot has fewer columns than values")
	}
	cells := &comparedCells{columns: columns[fields:], fields: fields, byFields: map[string]int{}, queryID: stream.QueryID()}
	for {
		row, ok, err := stream.Next()
		if err != nil {
			return nil, err
		}
		if !ok {
			break
		}
		line := append([]any(nil), row...)
		cells.byFields[fieldsKey(line[:fields])] = len(cells.lines)
		cells.lines = append(cells.lines, line)
	}
	cells.used = make([]bool, len(cells.lines))
	cells.truncated = stream.Truncated()
	if err := app.shareCoveredMonths(ctx, provider, cells, spec, spec.Rows, spec.Columns); err != nil {
		return nil, err
	}
	return cells, nil
}

// fieldsKey is the text of a line's field values, the key it is matched by.
func fieldsKey(values []any) string {
	parts := make([]string, len(values))
	for index, value := range values {
		if value == nil {
			parts[index] = "\x00"
			continue
		}
		parts[index] = csvValue(value)
	}
	return strings.Join(parts, "\x1f")
}

// comparedNote names the compared table and the fields its values are matched
// by, as the grid names them ("Region, Month (month)"); `labels` are its
// columns' labels.
func comparedNote(spec model.PivotSpec, cells *comparedCells, labels map[string]string) [2]string {
	text := fmt.Sprintf("values from %s, matched by %s", spec.Source, listOrNone(fieldNames(labels, append(append([]string(nil), spec.Rows...), spec.Columns...))))
	if cells.truncated {
		text += fmt.Sprintf("; only its first %d cells, as on screen", model.PivotLeafLimit(len(spec.Measures)))
	}
	if cells.spread != nil {
		text += "; each month shared out over its days"
	}
	if cells.queryID != "" {
		text += "; warehouse query ID " + cells.queryID
	}
	return [2]string{"Compared table", text}
}

// comparedExport adds a compared table's values to each line of a pivot
// export, matched by the field values; a combination only the compared table
// has (a target for a region with no sales) follows as a line of its own.
type comparedExport struct {
	model.ExportStream
	cells    *comparedCells
	columns  []model.ExportColumn
	fields   int
	measures int
	done     bool
	next     int
	// keptBy, under a Top N, is how many leading fields make a row: only
	// combinations of the rows written (kept) follow, a month with a target
	// and no sales yet, and no row the rule left out.
	keptBy int
	kept   map[string]bool
	// ownRows writes the pivot's own lines only (comparedOwnRows).
	ownRows bool
}

func withComparedCells(stream model.ExportStream, cells *comparedCells, measures int, keptBy int, ownRows bool) (model.ExportStream, error) {
	columns := stream.Columns()
	fields := len(columns) - measures
	if fields != cells.fields {
		return nil, errors.New("the compared table's pivot does not match the pivot's fields")
	}
	return &comparedExport{ExportStream: stream, cells: cells, columns: append(append([]model.ExportColumn(nil), columns...), cells.columns...), fields: fields, measures: measures, keptBy: keptBy, kept: map[string]bool{}, ownRows: ownRows}, nil
}

func (export *comparedExport) Columns() []model.ExportColumn { return export.columns }

func (export *comparedExport) Truncated() bool {
	return export.ExportStream.Truncated() || export.cells.truncated
}

func (export *comparedExport) Next() ([]any, bool, error) {
	width := len(export.columns)
	if !export.done {
		row, ok, err := export.ExportStream.Next()
		if err != nil {
			return nil, false, err
		}
		if ok {
			if len(row) < export.fields+export.measures {
				return nil, false, errors.New("a pivot export line is shorter than its columns")
			}
			if export.keptBy > 0 {
				export.kept[fieldsKey(row[:export.keptBy])] = true
			}
			line := make([]any, width)
			copy(line, row[:export.fields+export.measures])
			if spread := export.cells.spread; spread != nil {
				if values, found := spread.values(export.cells, row[:export.fields]); found {
					copy(line[export.fields+export.measures:], values)
				}
			} else if index, found := export.cells.byFields[fieldsKey(row[:export.fields])]; found {
				export.cells.used[index] = true
				copy(line[export.fields+export.measures:], export.cells.lines[index][export.cells.fields:])
			}
			return line, true, nil
		}
		export.done = true
	}
	// Shared out over weeks, a month with no week in the pivot has none to be shown in.
	for !export.ownRows && export.cells.spread == nil && export.next < len(export.cells.lines) {
		index := export.next
		export.next++
		if export.cells.used[index] {
			continue
		}
		other := export.cells.lines[index]
		if export.keptBy > 0 && !export.kept[fieldsKey(other[:export.keptBy])] {
			continue
		}
		line := make([]any, width)
		copy(line, other[:export.fields])
		copy(line[export.fields+export.measures:], other[export.cells.fields:])
		return line, true, nil
	}
	return nil, false, nil
}
