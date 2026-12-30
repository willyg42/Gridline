package model

import (
	"context"
	"strings"
)

// MaxExportRowLimit is the most rows any export may be configured to return.
const MaxExportRowLimit = 50_000_000

// MaxStagedExportRowLimit is the most rows an operator may allow a large
// export, which Snowflake writes to a file instead of streaming through the
// server. A large export starts at MaxExportRowLimit until
// GRIDLINE_EXPORT_STAGED_MAX_ROWS raises it.
const MaxStagedExportRowLimit = 1_000_000_000

// ExportColumn describes one column of an export.
type ExportColumn struct {
	Header string
	// Label is the column's name as the grid shows it (Target transactions
	// for target_transactions). An Excel sheet and a CSV or TSV file, which
	// people read, head the column with it; JSON Lines and Parquet files,
	// whose names programs read, keep Header. Empty means Header.
	Label string
	Type  string
	// Format is how a spreadsheet shows the column's numbers, as a number
	// format code such as `"$"#,##0.0,,"M"`; empty means by its type.
	Format string
	// Above is the heading the column shares with those beside it, such as
	// a pivot's month over each of its values. Header already begins with it
	// ("Oct 2025 · Sum of Net sales") for files with one header row; a
	// workbook writes it as a header row of its own, merged across the run.
	Above string
}

// Shown is the column's heading for a reader: its Label, else its Header.
func (column ExportColumn) Shown() string {
	if column.Label != "" {
		return column.Label
	}
	return column.Header
}

// ShownHeaders are the headings of a file people read: what each column is
// shown as, but for those shown alike, which keep their own names.
func ShownHeaders(columns []ExportColumn) []string {
	shown := map[string]int{}
	for _, column := range columns {
		shown[strings.ToLower(column.Shown())]++
	}
	headers := make([]string, len(columns))
	for index, column := range columns {
		headers[index] = column.Shown()
		if shown[strings.ToLower(headers[index])] > 1 {
			headers[index] = column.Header
		}
	}
	return headers
}

// ExportStream yields the rows of one export, one at a time.
type ExportStream interface {
	Columns() []ExportColumn
	// Next returns the next row, or ok=false when there are no more.
	Next() (row []any, ok bool, err error)
	// Truncated reports whether more rows matched than the limit allowed.
	// Valid once Next has returned ok=false.
	Truncated() bool
	QueryID() string
	Close() error
}

// RowExporter is implemented by providers that can stream a filtered result.
type RowExporter interface {
	// ValidateExport rejects a definition that could not be exported, without
	// running the export.
	ValidateExport(context.Context, QuerySpec) error
	OpenExport(ctx context.Context, spec QuerySpec, limit int64) (ExportStream, error)
}

// PivotExporter is implemented by providers that can stream every cell of a
// pivot, not only the cells the grid shows: one line per combination of row and
// column fields, with each value, after the pivot's filters and row rule.
type PivotExporter interface {
	OpenPivotExport(ctx context.Context, spec PivotSpec, limit int64) (ExportStream, error)
}

// SliceExportStream streams rows already in memory. It adapts a bounded result
// (such as a pivot computed by a provider without PivotExporter) to an export.
type SliceExportStream struct {
	Header    []ExportColumn
	Rows      [][]any
	Cut       bool
	position  int
	QueryText string
	// Hidden counts the values a pivot that hides small groups hides.
	Hidden *PivotHidden
	// Chart, when present, is drawn in an Excel file from these rows.
	Chart *ExportChart
	// Headline is a laid-out pivot's grand total of each value, for the text
	// of a message that carries the file.
	Headline []ExportHeadline
	// AllRowsTotal says the grand total covers rows a Top N or value filter
	// left out of the layout.
	AllRowsTotal bool
	// AllRowsBy says what left them out, to end a sentence: "the Top 3 leaves
	// out", "the value filter leaves out".
	AllRowsBy string
	// Period is the latest complete period of a pivot whose column field is
	// a date period (Sep 2026) and each value's total for it, the number a
	// reader looks at first; Partial names the periods the grand total
	// holds only part of (Oct 2026).
	Period         string
	PeriodHeadline []ExportHeadline
	Partial        []string
	// Periods is the run of periods the grand total covers (Nov 2025 – Sep 2026).
	Periods string
	// Lowest is the row (region) with the lowest value in Period, of the
	// value a reader ranks by (attainment), when the rows are one field.
	Lowest *ExportLowest
	// Highest is the row with the highest value there, of the same value.
	Highest *ExportLowest
	// Kept are the rows a Top N or value filter keeps, or all the rows of a
	// pivot with at most MaximumKeptRows, each with its values, for a message
	// to list (the exceptions a filter picks out): the innermost rows, named by
	// all their labels. KeptMore counts those past MaximumKeptRows. With column
	// fields, KeptColumns says which of the columns each row's values are of.
	// KeptBy names their labels: the row fields (Region · Restaurant).
	Kept        []ExportKeptRow
	KeptMore    int
	KeptBy      string
	KeptColumns *ExportKeptColumns
	// DataEnd is where the pivot's data ends, for a message to say how old it
	// is; nil when it is not known.
	DataEnd *DataEnd
	// DataRows is how many innermost lines were written: the data, without
	// the subtotal, Other and total lines.
	DataRows int64
	// OtherLines is how many Other lines add up rows a filter left out: one, or
	// one in each group.
	OtherLines int
	// Labels is how many of the first columns name a laid-out pivot's rows,
	// Leaves are its innermost lines among Rows, and ValueColumns are, for each
	// value written, its columns under the column fields (not the total's).
	Labels       int
	Leaves       []int
	ValueColumns [][]int
	// PartialCells are the cells, by row and column, of a month of the year
	// beside its year (October of 2025) that the data covers only in part: no
	// heading of theirs can say so. PartialNotes name those months and the days
	// covered: "October 2025: Oct 28 – Oct 31, 2025 only".
	PartialCells map[[2]int]bool
	PartialNotes []string
	// LeftOutOfCompare says what a pivot's compared table has values for and
	// the pivot no rows, "" when nothing.
	LeftOutOfCompare string
	// PeriodGaps names the whole months or quarters inside the pivot's range
	// that have no rows: "no rows in Mar or Apr 2026".
	PeriodGaps string
	// PeriodNewer is a complete period after Period that has no rows here.
	PeriodNewer string
	// Others is, for a pivot's cells under a Top N or value filter ranked in
	// the warehouse, how many rows it left out, when that was counted.
	Others *int64
	// GroupOthers is the same for each group, when the rule asks for an Other
	// row in each.
	GroupOthers []PivotGroupOther
	// Tied is how many of those left out by a Top N have the value of the last
	// one kept, when that was counted.
	Tied *int64
	// Rule is what a Top N or value filter did, in a pivot laid out as shown.
	Rule *RuleCount
}

// RuleCount is what a pivot's Top N or value filter did: how many rows (or
// members of the field it ranks) it kept, how many it left out and how many of
// those only tied with the last one kept. Kept is -1, and the others nil, when
// not counted.
type RuleCount struct {
	Kept int64
	Left *int64
	Tied *int64
}

// RuleCounter is an export stream that knows it, once read to its end.
type RuleCounter interface {
	RuleCount() (RuleCount, bool)
}

// TieCounter is an export stream of a pivot's cells that knows how many rows
// a Top N left out though they tie with the last one kept. Valid once Next has
// returned ok=false.
type TieCounter interface {
	TiedPastLimit() (count int64, ok bool)
}

// OtherCounter is an export stream of a pivot's cells that knows how many
// rows a Top N or value filter left out, for the Other row's name ("Other
// (9,290 items)"). ok is false when it was not counted. Valid once Next has
// returned ok=false.
type OtherCounter interface {
	OtherGroups() (count int64, ok bool)
}

// GroupOtherCounter is one that knows how many members of each group a Top N
// inside the group left out, for the group's own Other row. It is nil when
// they were not counted. Valid once Next has returned ok=false.
type GroupOtherCounter interface {
	OthersByGroup() []PivotGroupOther
}

// MaximumKeptRows is how many kept rows a message lists.
const MaximumKeptRows = 25

// MaximumKeptValues is how many values of a kept row a message lists when the
// pivot has column fields, its total among them: as many whole columns as fit.
const MaximumKeptValues = 9

// ExportKeptColumns are the columns (weeks) of a pivot a message lists its
// rows by: Shown of its Of columns, the latest ones when Latest and else the
// first, then the total column when Total. Name is what they are, "weeks", and
// Headings their names in order, the total's too.
type ExportKeptColumns struct {
	Shown, Of     int
	Name          string
	Latest, Total bool
	Headings      []string
}

// ExportKeptRow is one row a filter keeps: its label and its values.
type ExportKeptRow struct {
	Label string
	Items []ExportHeadline
	// Row is its line among the rows laid out, and Other says it adds up the
	// rows the filter left out.
	Row   int
	Other bool
}

// ExportLowest is the row with the lowest value in the latest period: its
// field (Region), its label (Southwest) and that value.
type ExportLowest struct {
	Field string
	Label string
	Item  ExportHeadline
	// Tied are the labels of the other rows with the same value, and All says
	// that every row has it.
	Tied []string
	All  bool
	// Of is how many rows were compared.
	Of int
	// Mark is its F or U against plan, when the value is flagged.
	Mark string
	// Also are the row's other values (its share of the total), for a pivot
	// without periods, so the message reads as its row does.
	Also []ExportHeadline
}

// ExportHeadline is one value's grand total: Column says how it reads, and
// Signed that a rise reads "+", as a difference does in the pivot.
type ExportHeadline struct {
	// Under is the column (Week of Oct 19, 2026, or Total) of a kept row's
	// value, when the pivot has column fields.
	Under  string
	Column ExportColumn
	Value  float64
	Signed bool
	// Largest names the column (or row) whose share this is: a total's own
	// share of itself is always 100%, so the message gives its largest part.
	Largest string
	// At is the value's column in the file; Mark its F or U against plan, and
	// Partial says it is of a month the data covers only in part.
	At      int
	Mark    string
	Partial bool
	// Look is how the sheet's conditional formatting shows it.
	Look CellLook
	// Hidden is the mark of a small group's value ("<5"), which has no Value.
	Hidden string
}

// CellLook is a cell's conditional formatting: its fill and text colour
// ("ffc7ce"), and its icon, each empty for none.
type CellLook struct {
	Fill, Text string
	Icon       RuleIcon
}

// ExportChart is a chart a workbook draws beside its data sheet from the
// sheet's own cells: the labels in one column and each series in another,
// over the rows that are not totals.
type ExportChart struct {
	Type     string
	Title    string
	Category int
	Series   []ExportChartSeries
	// Target, when set, is drawn as a dashed line across the chart.
	Target *float64
	// Grouped draws a series for each label of the first column (a pivot's
	// outer row field, such as Region) over the rows under it, with Category
	// (its inner field, such as Month) along the axis. Series holds the one
	// value column each group's series reads.
	Grouped bool
	// Sorted draws the bars largest first, as the chart on screen does, not
	// in the sheet's row order: by OrderBy, the row total column, when the
	// pivot has one (as on screen), else by the total of the bars drawn.
	Sorted  bool
	OrderBy *int
	// Area draws a line chart's series filled down to the axis.
	Area bool
	// XTitle and YTitle title the category and value axes.
	XTitle, YTitle string
	// Secondary measures the series drawn as lines (Line) on a value axis of
	// their own at the right, as a percentage over money is on screen.
	Secondary bool
	// Switched draws a series for each row, over Series' names along the
	// axis: rows and columns switched, as on screen.
	Switched bool
	// SkipRow is a written row the chart leaves out, counted from the first
	// row under the header: the Other line, when the chart on screen leaves
	// it out. Nil when none is.
	SkipRow *int
	// SkipRows are written rows a chart of a line for each group leaves out:
	// the groups' Other lines, which are none of its periods.
	SkipRows map[int]bool
	// Labels says the chart on screen writes each value beside its bar or
	// point; the file's chart and the picture in a scheduled email do too.
	Labels bool
	// CategoryField and GroupField are the pivot's row fields behind Category
	// and a grouped chart's first column, by which their labels are named.
	CategoryField, GroupField string
	// CategoryOrder is a grouped chart's custom or calendar order of the
	// labels along its axis, nil when they go by value.
	CategoryOrder []string
	// Partial are the plotted cells of periods the data covers only in part,
	// by row under the header and column: they are drawn dashed or paler, and
	// a trendline leaves them out. PartialNote says which they are.
	Partial     map[[2]int]bool
	PartialNote string
	// Changes says the chart sets two periods side by side, so the picture
	// in an email writes the change between each pair, as on screen.
	Changes bool
	ChartLook
}

// ExportChartSeries is one series of a chart: its name and its column, and
// whether it is drawn as a line over a bar chart's bars.
type ExportChartSeries struct {
	Name   string
	Column int
	Line   bool
	// Place is the series' place among those on screen, which gives its
	// colour: a combo chart's bars and lines alternate there, and here the
	// lines follow the bars.
	Place int
}

// ExportChart is the chart drawn from the rows, if any.
func (stream *SliceExportStream) ExportChart() *ExportChart { return stream.Chart }

func (stream *SliceExportStream) Columns() []ExportColumn { return stream.Header }
func (stream *SliceExportStream) Next() ([]any, bool, error) {
	if stream.position >= len(stream.Rows) {
		return nil, false, nil
	}
	stream.position++
	return stream.Rows[stream.position-1], true, nil
}
func (stream *SliceExportStream) Truncated() bool { return stream.Cut }
func (stream *SliceExportStream) OtherGroups() (int64, bool) {
	if stream.Others == nil {
		return 0, false
	}
	return *stream.Others, true
}
func (stream *SliceExportStream) TiedPastLimit() (int64, bool) {
	if stream.Tied == nil {
		return 0, false
	}
	return *stream.Tied, true
}
func (stream *SliceExportStream) RuleCount() (RuleCount, bool) {
	if stream.Rule == nil {
		return RuleCount{}, false
	}
	return *stream.Rule, true
}
func (stream *SliceExportStream) OthersByGroup() []PivotGroupOther { return stream.GroupOthers }
func (stream *SliceExportStream) QueryID() string                  { return stream.QueryText }
func (stream *SliceExportStream) Close() error                     { return nil }
