package server

import (
	"bytes"
	"image/color"
	"image/png"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// A scheduled email shows each pivot's chart in its body, as a picture drawn
// here from the same rows, series and limits as the chart in the Excel file
// (collectChart, chartCategoryLimit): a reader on a phone sees the trend
// without opening the file. Bars standing or lying, stacked bars and lines are
// drawn; other charts (pies) are left to the file.

const (
	mailChartWidth  = 800
	mailChartHeight = 450
	// mailChartScale is how many of the picture's pixels a unit of the drawing
	// takes each way, so it stays sharp on a dense screen.
	mailChartScale = 2
	// maximumMailCharts is how many charts one message shows; the rest are in
	// the file.
	maximumMailCharts = 4
	// maximumMailChartBytes bounds one picture; a larger one is left out.
	maximumMailChartBytes = 1 << 20
)

var (
	chartBackground = color.RGBA{0xff, 0xff, 0xff, 0xff}
	chartInk        = color.RGBA{0x1f, 0x2a, 0x44, 0xff}
	chartMuted      = color.RGBA{0x52, 0x60, 0x7a, 0xff}
	chartGrid       = color.RGBA{0xe3, 0xe7, 0xee, 0xff}
	chartAxis       = color.RGBA{0x9a, 0xa4, 0xb5, 0xff}
	chartTarget     = color.RGBA{0x59, 0x59, 0x59, 0xff}
)

// mailChartSeries is one series as drawn: its values along the categories
// (NaN where it has none), and how.
type mailChartSeries struct {
	name   string
	values []float64
	line   bool
	right  bool
	dashed bool
	// dotted is a trendline's entry in the legend.
	dotted bool
	colour color.RGBA
	// place is its place on screen, which gives its colour, when it is not
	// its place here.
	place int
	// partial says which values are of a partial period, which the trendline
	// leaves out.
	partial []bool
	// column says how its values read in data labels.
	column model.ExportColumn
}

// partialAt says whether the value at a category is of a partial period.
func (series mailChartSeries) partialAt(at int) bool {
	return at < len(series.partial) && series.partial[at]
}

// paler is a bar's colour for a partial period, as on screen: two fifths of
// it over the background.
func paler(colour color.RGBA) color.RGBA {
	mix := func(over, under uint8) uint8 { return uint8(math.Round(0.4*float64(over) + 0.6*float64(under))) }
	return color.RGBA{mix(colour.R, chartBackground.R), mix(colour.G, chartBackground.G), mix(colour.B, chartBackground.B), 0xff}
}

// drawBar draws a bar; one of a partial period is paler, in a dashed outline.
func drawBar(canvas *chartCanvas, box chartBox, colour color.RGBA, partial bool) {
	if !partial {
		canvas.fill(box.x0, box.y0, box.x1, box.y1, colour)
		return
	}
	canvas.fill(box.x0, box.y0, box.x1, box.y1, paler(colour))
	if box.x1-box.x0 < 4 || box.y1-box.y0 < 4 {
		return
	}
	corners := []penPoint{{box.x0 + 0.5, box.y0 + 0.5}, {box.x1 - 0.5, box.y0 + 0.5}, {box.x1 - 0.5, box.y1 - 0.5}, {box.x0 + 0.5, box.y1 - 0.5}}
	for at, corner := range corners {
		next := corners[(at+1)%len(corners)]
		canvas.line(corner.x, corner.y, next.x, next.y, 1, colour, 3)
	}
}

// whole is the series' values with those of partial periods left out (NaN).
func (series mailChartSeries) whole() []float64 {
	if !slices.Contains(series.partial, true) {
		return series.values
	}
	out := slices.Clone(series.values)
	for at := range out {
		if at < len(series.partial) && series.partial[at] {
			out[at] = math.NaN()
		}
	}
	return out
}

// axisKind says how a value axis's numbers read.
type axisKind struct {
	currency, percent bool
}

func axisKindOf(column model.ExportColumn) axisKind {
	return axisKind{currency: column.Type == "currency", percent: column.Type == "percent" || strings.Contains(column.Format, "%")}
}

// mailChartPlan is a chart ready to draw.
type mailChartPlan struct {
	title          string
	kind           string
	categories     []string
	series         []mailChartSeries
	left, right    axisKind
	xTitle, yTitle string
	// labels writes each value beside its bar or point, as on screen; dates
	// says the categories are dates, which read on when some are skipped.
	labels, dates bool
	look          model.ChartLook
	// colours are the series' colours by their places on screen.
	colours []color.RGBA
	// note is the line under the chart, naming its partial periods.
	note string
	// changes writes the change between each pair of two periods' bars.
	changes bool
}

// mailChartOf plans the chart a laid-out pivot draws in its Excel file, or
// nil when it has none or one this picture does not draw.
func mailChartOf(laid *model.SliceExportStream) *mailChartPlan {
	if laid == nil || laid.Chart == nil || len(laid.Chart.Series) == 0 {
		return nil
	}
	chart := laid.Chart
	kind := chart.Type
	switch kind {
	case "":
		kind = "bar"
	case "bar", "horizontal_bar", "stacked_bar", "line":
	default:
		return nil
	}
	if chart.Category < 0 || chart.Category >= len(laid.Header) {
		return nil
	}
	for _, series := range chart.Series {
		if series.Column < 0 || series.Column >= len(laid.Header) {
			return nil
		}
	}
	// The rows the file's chart plots, gathered as the file gathers them.
	sink := &xlsxSink{chart: chart, columns: laid.Header, headerRows: 1}
	for _, row := range laid.Rows {
		sink.rows++
		sink.collectChart(row)
	}
	return chartPlanOf(sink)
}

// chartPlanOf plans the chart of the rows a sheet has gathered: its series
// along the categories, in their colours. The file takes its colours and
// trendlines from it too. nil when it draws none, or a pie.
func chartPlanOf(sink *xlsxSink) *mailChartPlan {
	chart, header, rows := sink.chart, sink.columns, sink.chartRows
	kind := chart.Type
	if kind == "" {
		kind = "bar"
	}
	if rows.broken || len(rows.labels) == 0 {
		return nil
	}
	plan := &mailChartPlan{title: chart.Title, kind: kind, xTitle: chart.XTitle, yTitle: chart.YTitle, labels: chart.Labels, look: chart.ChartLook, note: chart.PartialNote}
	category := header[chart.Category]
	// The names the colours go by, at the series' places on screen.
	var colourNames []string
	named := func(place int, name string) {
		for len(colourNames) <= place {
			colourNames = append(colourNames, "")
		}
		colourNames[place] = name
	}
	labels := func(values []any) []string {
		years := map[int]bool{}
		for _, value := range values {
			if day, ok := chartDay(value); ok {
				years[day.Year()] = true
			}
		}
		plan.dates = len(years) > 0
		out := make([]string, len(values))
		for at, value := range values {
			out[at] = chartLabel(value, category, len(years) > 1)
		}
		return out
	}
	plan.left = axisKindOf(header[chart.Series[0].Column])
	switch {
	case chart.Grouped:
		axis := groupedAxis(rows.blocks, chart.CategoryOrder)
		if axis == nil && len(rows.blocks) > 0 {
			axis = rows.blocks[0].labels
		}
		plan.categories = labels(axis)
		for _, block := range rows.blocks {
			at := map[string]int{}
			for row, label := range block.labels {
				at[labelKey([]any{label})] = row
			}
			for valueAt, series := range chart.Series {
				name := csvValue(block.name)
				if len(chart.Series) > 1 {
					name += " · " + series.Name
				}
				values, partial := make([]float64, len(axis)), make([]bool, len(axis))
				for point, label := range axis {
					values[point] = math.NaN()
					if row, ok := at[labelKey([]any{label})]; ok {
						values[point] = chartNumber(block.values[row][valueAt])
						partial[point] = block.partial[row][valueAt]
					}
				}
				colourName := rowColourName(block.name, chart.GroupField)
				if len(chart.Series) > 1 {
					colourName += " · " + series.Name
				}
				named(len(plan.series), colourName)
				plan.series = append(plan.series, mailChartSeries{name: name, values: values, partial: partial, line: kind == "line", column: header[series.Column]})
			}
		}
	case chart.Switched:
		// A series for each row, over the values' names.
		for _, series := range chart.Series {
			plan.categories = append(plan.categories, series.Name)
		}
		names := labels(rows.labels)
		plan.dates = false
		for at := range rows.labels[:min(len(rows.labels), maximumChartSeries)] {
			values := make([]float64, len(chart.Series))
			for point := range chart.Series {
				values[point] = chartNumber(rows.values[at][point])
			}
			named(at, rowColourName(rows.labels[at], chart.CategoryField))
			plan.series = append(plan.series, mailChartSeries{name: names[at], values: values, partial: rows.partial[at], line: kind == "line", column: header[chart.Series[0].Column]})
		}
	default:
		order := make([]int, len(rows.labels))
		for at := range order {
			order[at] = at
		}
		axis := rows.labels
		if chart.Sorted {
			axis = sortedAxis(rows, chart)
			at := map[string]int{}
			for row, label := range rows.labels {
				at[labelKey([]any{label})] = row
			}
			for point, label := range axis {
				order[point] = at[labelKey([]any{label})]
			}
		}
		plan.categories = labels(axis)
		rightSet := false
		for index, series := range chart.Series {
			named(seriesPlace(series, index), seriesColourName(series.Name))
			drawn := mailChartSeries{name: series.Name, line: kind == "line" || series.Line, right: series.Line && chart.Secondary, column: header[series.Column], place: seriesPlace(series, index)}
			if kind == "horizontal_bar" && drawn.line {
				// Lines across lying bars are left to the file.
				continue
			}
			if drawn.right && !rightSet {
				plan.right, rightSet = axisKindOf(header[series.Column]), true
			}
			drawn.values, drawn.partial = make([]float64, len(order)), make([]bool, len(order))
			for point, row := range order {
				drawn.values[point] = chartNumber(rows.values[row][index])
				drawn.partial[point] = rows.partial[row][index]
			}
			plan.series = append(plan.series, drawn)
		}
	}
	plan.colours = chartColours(plan.look, colourNames)
	for at := range plan.series {
		place := at
		if plan.series[at].place > 0 {
			place = plan.series[at].place
		}
		plan.series[at].colour = plan.colours[place]
	}
	if chart.Target != nil && !math.IsNaN(*chart.Target) && !math.IsInf(*chart.Target, 0) {
		values := make([]float64, len(plan.categories))
		for at := range values {
			values[at] = *chart.Target
		}
		name := "Target " + targetText(*chart.Target, header[chart.Series[0].Column])
		plan.series = append(plan.series, mailChartSeries{name: name, values: values, line: true, dashed: true, colour: chartTarget})
	}
	if len(plan.series) == 0 || len(plan.categories) == 0 {
		return nil
	}
	plan.changes = chart.Changes
	return plan
}

// changeTexts are the change from the first series to the second at each
// category, "+1.5%", or "" where there is nothing to compare. None at all for
// a chart that does not set two whole periods side by side: a month so far is
// not a fall, and a percentage's change is not a percentage of it.
func (plan *mailChartPlan) changeTexts() []string {
	if !plan.changes {
		return nil
	}
	var pair []mailChartSeries
	for _, series := range plan.series {
		if !series.line {
			pair = append(pair, series)
		}
	}
	if len(pair) != 2 || axisKindOf(pair[0].column).percent {
		return nil
	}
	for _, series := range pair {
		if slices.Contains(series.partial, true) {
			return nil
		}
	}
	out, found := make([]string, len(plan.categories)), false
	for at := range out {
		from, to := pair[0].values[at], pair[1].values[at]
		if math.IsNaN(from) || math.IsNaN(to) || from == 0 {
			continue
		}
		change := (to - from) / math.Abs(from)
		sign := ""
		if rounded := math.Round(change*1000) / 1000; rounded > 0 {
			sign = "+"
		} else if rounded < 0 {
			sign = "−"
		}
		out[at], found = sign+strconv.FormatFloat(math.Abs(change)*100, 'f', 1, 64)+"%", true
	}
	if !found {
		return nil
	}
	return out
}

// seriesPlace is a chart series' place on screen: where it is in the list,
// unless a combo chart's bars and lines alternate there.
func seriesPlace(series model.ExportChartSeries, index int) int {
	if series.Place > 0 {
		return series.Place
	}
	return index
}

// drawsTrends says whether the plan draws a trendline over any series.
func (plan *mailChartPlan) drawsTrends() bool {
	return plan.look.Trendline && slices.ContainsFunc(plan.series, func(series mailChartSeries) bool {
		_, _, _, _, ok := trendEnds(series.whole())
		return ok && !series.dashed
	})
}

// chartNumber is a plotted cell's number, or NaN when it has none.
func chartNumber(value any) float64 {
	if total, ok := value.(totalCell); ok {
		value = total.value
	}
	number, ok := numericValue(value)
	if !ok || math.IsNaN(number) || math.IsInf(number, 0) {
		return math.NaN()
	}
	return number
}

// chartDay is a label's date, when it is one.
func chartDay(label any) (time.Time, bool) {
	if day, ok := label.(time.Time); ok {
		return day, true
	}
	if label == nil || !dateLabel(label) {
		return time.Time{}, false
	}
	text := csvValue(label)
	day, err := time.Parse("2006-01-02", text[:min(10, len(text))])
	return day, err == nil
}

// chartLabel is a category's label along the axis: a day or week as "Oct 19"
// (with its year when the chart crosses years), a month as "Oct 2026", other
// labels as they are.
func chartLabel(label any, column model.ExportColumn, withYear bool) string {
	if label == nil {
		return "(blank)"
	}
	if day, ok := chartDay(label); ok && column.Type == "date" {
		// The format's own words ("Week of ") are not its day or month.
		format := column.Format
		for {
			start := strings.IndexByte(format, '"')
			end := strings.IndexByte(format[start+1:], '"')
			if start < 0 || end < 0 {
				break
			}
			format = format[:start] + format[start+1+end+1:]
		}
		if format != "" && !strings.ContainsAny(strings.ToLower(format), "d") {
			return day.Format("Jan 2006")
		}
		if withYear {
			return day.Format("Jan 2, 2006")
		}
		return day.Format("Jan 2")
	}
	return model.PlainName(csvValue(label))
}

// mailChartPNG draws the plan as a PNG picture.
func mailChartPNG(plan *mailChartPlan) ([]byte, error) {
	canvas := newChartCanvas(mailChartWidth, mailChartHeight, mailChartScale)
	drawChart(canvas, plan)
	var out bytes.Buffer
	encoder := png.Encoder{CompressionLevel: png.BestCompression}
	if err := encoder.Encode(&out, canvas.picture); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

const (
	chartMargin = 16.0
	// The height of a capital in the chart's text, its data labels and its
	// title, and the room a line of text takes.
	chartText      = 10.0
	chartLabelText = 9.0
	chartTitle     = 12.5
	chartLine      = 16.0
	// slantAngle is how far long names under the bars are turned.
	slantAngle = 38.0
)

func drawChart(canvas *chartCanvas, plan *mailChartPlan) {
	width, height := canvas.width, canvas.height
	muted := textStyle{size: chartText, ink: chartMuted}
	top := chartMargin
	if plan.title != "" {
		// Bold letters are a little wider than their shapes say.
		canvas.text(chartMargin+1, top, fitText(model.PlainName(plan.title), width-2*chartMargin-4, chartTitle), textStyle{size: chartTitle, ink: chartInk, bold: true})
		top += chartTitle + 18
	}
	if plan.yTitle != "" || plan.rightTitle() != "" {
		// Each over its own axis.
		room := width - 2*chartMargin
		if plan.yTitle != "" && plan.rightTitle() != "" {
			room = room/2 - 8
		}
		canvas.text(chartMargin, top, fitText(model.PlainName(plan.yTitle), room, chartText), muted)
		right := fitText(model.PlainName(plan.rightTitle()), room, chartText)
		canvas.text(width-chartMargin-textWidth(right, chartText), top, right, muted)
		top += chartLine + 8
	}
	bottom := height - chartMargin
	if plan.note != "" {
		// The foot of the chart says what is dashed or paler, over two lines at most.
		lines, whole := wrapText(model.PlainName(plan.note), width-2*chartMargin, chartText, 2)
		if !whole {
			lines = []string{fitText(model.PlainName(plan.note), width-2*chartMargin, chartText)}
		}
		bottom -= float64(len(lines)) * (chartLine - 1)
		for at, text := range lines {
			canvas.text(chartMargin, bottom+float64(at)*(chartLine-1)+4, text, muted)
		}
		bottom -= 8
	}
	if plan.legend() {
		bottom -= drawLegend(canvas, plan.legendSeries(), bottom)
	}
	if plan.xTitle != "" {
		bottom -= chartLine
		text := fitText(model.PlainName(plan.xTitle), width-2*chartMargin, chartText)
		canvas.text((width-textWidth(text, chartText))/2, bottom, text, muted)
		bottom -= 8
	}
	if plan.kind == "horizontal_bar" {
		drawLyingBars(canvas, plan, top, bottom)
		return
	}
	drawStandingChart(canvas, plan, top, bottom)
}

// rightTitle is the title of the axis at the right, when there is one.
func (plan *mailChartPlan) rightTitle() string {
	for _, series := range plan.series {
		if series.right {
			return plan.look.RightTitle
		}
	}
	return ""
}

// legend says whether the series are named under the chart.
func (plan *mailChartPlan) legend() bool { return len(plan.series) > 1 || plan.drawsTrends() }

// legendSeries are the series the legend names, and one entry for the
// trendlines, each dotted in its own series' colour.
func (plan *mailChartPlan) legendSeries() []mailChartSeries {
	if !plan.drawsTrends() {
		return plan.series
	}
	trend := mailChartSeries{name: "Linear trends", line: true, dotted: true, colour: chartInk}
	if len(plan.series) == 1 {
		trend.name, trend.colour = "Linear trend", plan.series[0].colour
	}
	for _, series := range plan.series {
		if slices.Contains(series.partial, true) {
			trend.name += " (partial periods left out)"
			break
		}
	}
	return append(slices.Clone(plan.series), trend)
}

// legendName is a series' name in the legend; one measured on the axis at
// the right says so, as on screen, since the scales differ.
func legendName(series mailChartSeries) string {
	name := fitText(model.PlainName(series.name), 380, chartText)
	if series.right {
		name += " (right axis)"
	}
	return name
}

// drawLegend lays the series' names out in rows above `bottom` and returns
// the height it takes.
func drawLegend(canvas *chartCanvas, series []mailChartSeries, bottom float64) float64 {
	const swatch, rowHeight = 12.0, chartLine + 6
	type entry struct {
		x      float64
		row    int
		name   string
		series mailChartSeries
	}
	var entries []entry
	x, row := chartMargin, 0
	for _, item := range series {
		name := legendName(item)
		size := swatch + 7 + textWidth(name, chartText)
		if x > chartMargin && x+size > canvas.width-chartMargin {
			x, row = chartMargin, row+1
		}
		if row == 3 {
			// Three rows at most; the file names every series.
			break
		}
		entries = append(entries, entry{x: x, row: row, name: name, series: item})
		x += size + 22
	}
	rows := float64(entries[len(entries)-1].row + 1)
	first := bottom - rows*rowHeight + 8
	for _, item := range entries {
		y := first + float64(item.row)*rowHeight
		middle := y + chartText/2
		if item.series.line {
			dash := 0.0
			if item.series.dashed {
				dash = 4
			}
			if item.series.dotted {
				dash = 2.5
			}
			canvas.line(item.x, middle, item.x+swatch, middle, 2.5, item.series.colour, dash)
		} else {
			canvas.fill(item.x, middle-swatch/2, item.x+swatch, middle+swatch/2, item.series.colour)
		}
		canvas.text(item.x+swatch+7, y, item.name, textStyle{size: chartText, ink: chartInk})
	}
	return rows*rowHeight + 6
}

// valueScale is a value axis: its ticks, and the range they span.
type valueScale struct {
	low, high float64
	ticks     []float64
	step      float64
	kind      axisKind
}

func (axis valueScale) at(value float64, from, to float64) float64 {
	value = math.Max(axis.low, math.Min(axis.high, value))
	return from + (value-axis.low)/(axis.high-axis.low)*(to-from)
}

// newValueScale is an axis over low to high with a few rounded ticks,
// through zero when `zero`.
func newValueScale(low, high float64, zero bool, kind axisKind) valueScale {
	if math.IsInf(low, 0) || math.IsInf(high, 0) || math.IsNaN(low) || math.IsNaN(high) {
		low, high = 0, 1
	}
	if zero {
		low, high = math.Min(low, 0), math.Max(high, 0)
	}
	if low == high {
		switch {
		case low == 0:
			high = 1
		case low > 0:
			low = 0
		default:
			high = 0
		}
	}
	step := niceStep((high - low) / 4)
	// Shares that add up to 1.0000000000000002 still end the axis at 100%.
	axis := valueScale{low: math.Floor(low/step+1e-9) * step, high: math.Ceil(high/step-1e-9) * step, step: step, kind: kind}
	if axis.high <= axis.low {
		axis.high = axis.low + step
	}
	for at := 0; at <= 12; at++ {
		tick := axis.low + float64(at)*step
		if tick > axis.high+step/1e6 {
			break
		}
		// Rounded so a tick of 0.30000000000000004 reads 0.3.
		axis.ticks = append(axis.ticks, math.Round(tick/step)*step)
	}
	return axis
}

// niceStep is the step of 1, 2, 2.5 or 5 times a power of ten nearest above raw.
func niceStep(raw float64) float64 {
	if raw <= 0 || math.IsNaN(raw) || math.IsInf(raw, 0) {
		return 1
	}
	power := math.Pow(10, math.Floor(math.Log10(raw)))
	switch fraction := raw/power - 1e-9; {
	case fraction <= 1:
		return power
	case fraction <= 2:
		return 2 * power
	case fraction <= 2.5:
		return 2.5 * power
	case fraction <= 5:
		return 5 * power
	}
	return 10 * power
}

// label is a tick as the axis reads it: money and counts in thousands to
// trillions by the axis's largest tick ($1.8M), percentages as percents.
func (axis valueScale) label(value float64) string {
	decimals := func(step float64) int {
		for places := 0; places < 3; places++ {
			shifted := step * math.Pow(10, float64(places))
			if math.Abs(shifted-math.Round(shifted)) < 1e-6*math.Max(1, shifted) {
				return places
			}
		}
		return 3
	}
	if axis.kind.percent {
		text := strconv.FormatFloat(math.Abs(value*100), 'f', decimals(axis.step*100), 64) + "%"
		if value < 0 && text != strconv.FormatFloat(0, 'f', decimals(axis.step*100), 64)+"%" {
			text = "-" + text
		}
		return text
	}
	largest := math.Max(math.Abs(axis.low), math.Abs(axis.high))
	size, suffix := 1.0, ""
	switch {
	case largest >= 1e12:
		size, suffix = 1e12, "T"
	case largest >= 1e9:
		size, suffix = 1e9, "B"
	case largest >= 1e6:
		size, suffix = 1e6, "M"
	case largest >= 1e4:
		size, suffix = 1e3, "K"
	}
	if value == 0 {
		if axis.kind.currency {
			return "$0"
		}
		return "0"
	}
	places := decimals(axis.step / size)
	text := groupedDecimal(math.Abs(value)/size, places)
	if strings.Trim(text, "0.,") != "" {
		text += suffix
	}
	if axis.kind.currency {
		text = "$" + text
	}
	if value < 0 && strings.Trim(text, "$0.,") != "" {
		text = "-" + text
	}
	return text
}

// ranges are the lowest and highest values the series put on each axis:
// stacked bars by their stacks.
func (plan *mailChartPlan) ranges(right bool) (float64, float64, bool) {
	low, high, found := math.Inf(1), math.Inf(-1), false
	note := func(value float64) {
		if math.IsNaN(value) {
			return
		}
		low, high, found = math.Min(low, value), math.Max(high, value), true
	}
	stacked := plan.kind == "stacked_bar"
	for point := range plan.categories {
		up, down := 0.0, 0.0
		for _, series := range plan.series {
			if series.right != right || point >= len(series.values) {
				continue
			}
			value := series.values[point]
			if stacked && !series.line {
				if math.IsNaN(value) {
					continue
				}
				if value >= 0 {
					up += value
				} else {
					down += value
				}
				note(up)
				note(down)
				continue
			}
			note(value)
		}
	}
	for _, series := range plan.series {
		if series.right != right || series.dashed || !plan.look.Trendline {
			continue
		}
		if _, _, from, to, ok := trendEnds(series.whole()); ok {
			note(from)
			note(to)
		}
	}
	return low, high, found
}

// scaleOf is the axis of the left or right series: bars from zero; lines
// from zero too unless their values sit in a narrow band far from it.
func (plan *mailChartPlan) scaleOf(right bool) (valueScale, bool) {
	low, high, found := plan.ranges(right)
	if !found {
		return valueScale{}, false
	}
	bars := false
	for _, series := range plan.series {
		bars = bars || (!series.line && series.right == right)
	}
	zero := bars || low <= 0 || (high-low) > high/6
	kind := plan.left
	if right {
		kind = plan.right
	}
	least, most := plan.look.AxisMin, plan.look.AxisMax
	if right {
		least, most = plan.look.RightMin, plan.look.RightMax
	}
	return newValueScale(low, high, zero, kind).bounded(least, most), true
}

// bounded is the axis with a minimum or maximum set by hand put in its place;
// its ticks start from the minimum, as on screen.
func (axis valueScale) bounded(least, most *float64) valueScale {
	if least == nil && most == nil {
		return axis
	}
	if least != nil {
		axis.low = *least
	}
	if most != nil {
		axis.high = *most
	}
	if axis.low >= axis.high {
		if least != nil {
			axis.high = axis.low + max(math.Abs(axis.low), 1)
		} else {
			axis.low = axis.high - max(math.Abs(axis.high), 1)
		}
	}
	axis.step = niceStep((axis.high - axis.low) / 4)
	axis.ticks = nil
	// Counted, not summed: bounds too close for their size would never be reached.
	for at := 0; at <= 20; at++ {
		tick := axis.low + float64(at)*axis.step
		if tick > axis.high+axis.step/1e3 {
			break
		}
		axis.ticks = append(axis.ticks, tick)
	}
	return axis
}

// labelStep is every how many categories a label is written so labels the
// width of `widest` do not run into each other in slots `slot` wide: each
// one when they fit or a slot holds eight characters (a longer label is cut
// to its slot), else with a wider gap, so the ones written stand apart.
func labelStep(widest, slot float64) int {
	if slot <= 0 || widest+12 <= slot || slot >= textWidth("12345678", chartText)+12 {
		return 1
	}
	return max(1, int(math.Ceil((widest+24)/slot)))
}

// widestText is the width of the widest of some texts.
func widestText(texts []string, size float64) float64 {
	most := 0.0
	for _, text := range texts {
		most = max(most, textWidth(text, size))
	}
	return most
}

// tickLabels are an axis's ticks as text.
func (axis valueScale) tickLabels() []string {
	out := make([]string, len(axis.ticks))
	for at, tick := range axis.ticks {
		out[at] = axis.label(tick)
	}
	return out
}

// categoryText is how the names under a standing chart are written: on one
// line, over several, or slanted, every `step` of them, in `height`.
type categoryText struct {
	lines   [][]string
	slanted bool
	step    int
	height  float64
}

// categoryTextOf fits the names under slots `slot` wide: whole on one line
// where they fit, else over up to three lines, else slanted. Dates are
// skipped instead, as the ones between read on; so are more names than
// slanted lines have room for.
func categoryTextOf(categories []string, slot float64, dates bool) categoryText {
	widest := widestText(categories, chartText)
	out := categoryText{lines: make([][]string, len(categories)), step: 1, height: chartText}
	for at, label := range categories {
		out.lines[at] = []string{label}
	}
	if widest+6 <= slot {
		return out
	}
	if !dates || slot >= textWidth("12345678", chartText)+12 {
		wrapped, most, whole := make([][]string, len(categories)), 1, true
		for at, label := range categories {
			lines, ok := wrapText(label, slot-10, chartText, 3)
			if !ok {
				whole = false
				break
			}
			wrapped[at], most = lines, max(most, len(lines))
		}
		if whole {
			out.lines, out.height = wrapped, chartText+float64(most-1)*(chartLine-1)
			return out
		}
	}
	sin, cos := math.Sincos(slantAngle * math.Pi / 180)
	if dates || slot*sin < chartText+3 {
		out.step = labelStep(min(widest, 220), slot)
		gap := 24.0
		if out.step == 1 {
			gap = 12
		}
		for at, label := range categories {
			out.lines[at] = []string{fitText(label, max(slot*float64(out.step)-gap, textWidth("W…", chartText)), chartText)}
		}
		return out
	}
	out.slanted = true
	most := 0.0
	for at, label := range categories {
		out.lines[at] = []string{fitText(label, 200, chartText)}
		most = max(most, textWidth(out.lines[at][0], chartText))
	}
	out.height = most*sin + chartText*cos
	return out
}

func drawStandingChart(canvas *chartCanvas, plan *mailChartPlan, top, bottom float64) {
	width := canvas.width
	muted := textStyle{size: chartText, ink: chartMuted}
	left, okLeft := plan.scaleOf(false)
	right, okRight := plan.scaleOf(true)
	if !okLeft && okRight {
		left, okRight = right, false
	}
	x0, x1 := chartMargin+widestText(left.tickLabels(), chartText)+10, width-chartMargin-8
	if okRight {
		x1 = width - chartMargin - widestText(right.tickLabels(), chartText) - 10
	}
	count := float64(len(plan.categories))
	names := categoryTextOf(plan.categories, (x1-x0)/count, plan.dates)
	if names.slanted {
		// A slanted name ends under its bar and starts to the left of it; the
		// plot moves over for the first ones, up to a limit.
		_, cos := math.Sincos(slantAngle * math.Pi / 180)
		moved := x0
		for at, lines := range names.lines {
			place := (float64(at) + 0.5) / count
			moved = max(moved, (chartMargin+4+textWidth(lines[0], chartText)*cos-place*x1)/(1-place))
		}
		x0 = min(moved, x0+140)
	}
	y0, y1 := top+chartLine/2, bottom-names.height-18
	if plan.labels {
		y0 += 2 * chartLabelText
	}
	changes := plan.changeTexts()
	if changes != nil {
		y0 += chartLabelText + 4
	}
	if x1-x0 < 40 || y1-y0 < 40 {
		return
	}
	slot := (x1 - x0) / count
	for _, tick := range left.ticks {
		y := left.at(tick, y1, y0)
		colour := chartGrid
		if tick == 0 && left.low < 0 {
			colour = chartAxis
		}
		canvas.rule(x0, y, x1, y, colour)
		text := left.label(tick)
		canvas.text(x0-10-textWidth(text, chartText), y-chartText/2, text, muted)
	}
	if okRight {
		for _, tick := range right.ticks {
			canvas.text(x1+10, right.at(tick, y1, y0)-chartText/2, right.label(tick), muted)
		}
	}
	canvas.rule(x0, y1, x1, y1, chartAxis)
	for at, lines := range names.lines {
		if at%names.step != 0 {
			continue
		}
		center := x0 + (float64(at)+0.5)*slot
		if names.slanted {
			sin, cos := math.Sincos(slantAngle * math.Pi / 180)
			text := fitText(lines[0], (center-chartMargin-2)/cos, chartText)
			size := textWidth(text, chartText)
			canvas.text(center-size*cos-2, y1+9+size*sin, text, textStyle{size: chartText, ink: chartMuted, turned: -slantAngle})
			continue
		}
		for row, text := range lines {
			size := textWidth(text, chartText)
			x := max(chartMargin, min(center-size/2, width-chartMargin-size))
			canvas.text(x, y1+12+float64(row)*(chartLine-1), text, muted)
		}
	}
	axisOf := func(series mailChartSeries) valueScale {
		if series.right && okRight {
			return right
		}
		return left
	}
	labels := &chartLabels{left: 2, right: width - 2, top: top - 4, bottom: y1 + 6}
	drawStandingBars(canvas, plan, axisOf, labels, x0, slot, y0, y1)
	// Each pair's change stands over its taller bar and that bar's label.
	for at, text := range changes {
		if text == "" || textWidth(text, chartLabelText)+4 > slot {
			continue
		}
		center, highest := x0+(float64(at)+0.5)*slot, y1
		for _, series := range plan.series {
			if value := series.values[at]; !series.line && !math.IsNaN(value) {
				highest = min(highest, axisOf(series).at(max(value, 0), y1, y0))
			}
		}
		for _, label := range labels.placed {
			if math.Abs(label.x-center) < slot/2 {
				highest = min(highest, label.y)
			}
		}
		labels.placed = append(labels.placed, dataLabel{x: center, y: highest - chartLabelText - 4, text: text})
	}
	// A line's label keeps clear of every line's points.
	for _, series := range plan.series {
		for at, value := range series.values {
			if series.line && !series.dashed && !math.IsNaN(value) {
				x, y := x0+(float64(at)+0.5)*slot, axisOf(series).at(value, y1, y0)
				labels.points = append(labels.points, chartBox{x - 3, y - 3, x + 3, y + 3})
			}
		}
	}
	for _, series := range plan.series {
		if !series.line {
			continue
		}
		axis := axisOf(series)
		if series.dashed {
			y := axis.at(series.values[0], y1, y0)
			canvas.line(x0, y, x1, y, 1.6, series.colour, 7)
			continue
		}
		drawSeriesLine(canvas, plan, series, axis, labels, x0, slot, y0, y1)
	}
	if plan.look.Trendline {
		for _, series := range plan.series {
			first, last, from, to, ok := trendEnds(series.whole())
			if series.dashed || !ok {
				continue
			}
			drawTrend(canvas, axisOf(series), series.colour, [2]float64{x0 + (float64(first)+0.5)*slot, x0 + (float64(last)+0.5)*slot}, from, to, y0, y1)
		}
	}
	labels.draw(canvas)
}

// drawTrend draws a series' trendline, cut where it leaves an axis whose
// bounds were set by hand.
func drawTrend(canvas *chartCanvas, axis valueScale, colour color.RGBA, x [2]float64, from, to, y0, y1 float64) {
	if max(from, to) < axis.low || min(from, to) > axis.high {
		return
	}
	end := func(value float64) (float64, float64) {
		kept := math.Max(axis.low, math.Min(axis.high, value))
		place := x[0]
		if to != from {
			place += (kept - from) / (to - from) * (x[1] - x[0])
		}
		return place, axis.at(kept, y1, y0)
	}
	startX, startY := end(from)
	endX, endY := end(to)
	if from == to {
		endX = x[1]
	}
	canvas.line(startX, startY, endX, endY, 1.6, colour, 3)
}

// drawStandingBars draws the series that are bars, side by side or stacked,
// and places their labels.
func drawStandingBars(canvas *chartCanvas, plan *mailChartPlan, axisOf func(mailChartSeries) valueScale, labels *chartLabels, x0, slot, y0, y1 float64) {
	var bars []mailChartSeries
	widest := 0.0
	for _, series := range plan.series {
		if !series.line {
			bars = append(bars, series)
			if plan.labels {
				widest = max(widest, widestText(valueLabels(series), chartLabelText))
			}
		}
	}
	if len(bars) == 0 {
		return
	}
	stacked := plan.kind == "stacked_bar"
	group := min(slot*0.72, 110*float64(len(bars)))
	each := group
	if !stacked {
		// With data labels the bars widen to hold them, as on screen.
		group = max(group, min(slot*0.94, float64(len(bars))*(widest+6)))
		each = group / float64(len(bars))
	}
	gap := 0.0
	if each >= 6 {
		gap = 1
	}
	texts := make([][]string, len(bars))
	for index, series := range bars {
		texts[index] = valueLabels(series)
	}
	var placed []dataLabel
	var boxes []chartBox
	for at := range plan.categories {
		start := x0 + float64(at)*slot + (slot-group)/2
		up, down := 0.0, 0.0
		for index, series := range bars {
			value := series.values[at]
			if math.IsNaN(value) {
				continue
			}
			axis, from, to, x := axisOf(series), 0.0, value, start
			if !stacked {
				x += float64(index) * each
			} else if value >= 0 {
				from, to = up, up+value
				up = to
			} else {
				from, to = down, down+value
				down = to
			}
			first, last := axis.at(from, y1, y0), axis.at(to, y1, y0)
			box := chartBox{x, min(first, last), x + max(each-gap, 0.5), max(first, last)}
			if value != 0 && box.y1-box.y0 < 1 {
				box.y0 = box.y1 - 1
			}
			drawBar(canvas, box, series.colour, series.partialAt(at))
			if !plan.labels || texts[index][at] == "" {
				continue
			}
			label := dataLabel{x: (box.x0 + box.x1) / 2, y: box.y0 - chartLabelText - 4, text: texts[index][at], lift: -chartLabelText - 4}
			if value < 0 {
				label.y, label.lift = box.y1+4, chartLabelText+4
			}
			if stacked {
				if box.y1-box.y0 >= chartLabelText+6 && slot >= textWidth(label.text, chartLabelText)+4 {
					label.y, label.on = (box.y0+box.y1-chartLabelText)/2, series.colour
					if series.partialAt(at) {
						label.on = paler(series.colour)
					}
					labels.placed = append(labels.placed, label)
				}
				continue
			}
			placed, boxes = append(placed, label), append(boxes, box)
		}
	}
	labels.placeBars(placed, boxes)
}

// drawSeriesLine draws a series as a line through its points, broken where it
// has no value, and places its labels. The steps to and from a partial period
// are dashed and its point is hollow, as on screen.
func drawSeriesLine(canvas *chartCanvas, plan *mailChartPlan, series mailChartSeries, axis valueScale, labels *chartLabels, x0, slot, y0, y1 float64) {
	var runs [][]penPoint
	var run, hollow []penPoint
	place := func(at int) penPoint {
		return penPoint{x0 + (float64(at)+0.5)*slot, axis.at(series.values[at], y1, y0)}
	}
	texts := valueLabels(series)
	roomy := plan.labels && slot >= widestText(texts, chartLabelText)+4
	for at, value := range series.values {
		if math.IsNaN(value) {
			if len(run) > 0 {
				runs = append(runs, run)
			}
			run = nil
			continue
		}
		if series.partialAt(at) {
			hollow = append(hollow, place(at))
		}
		if before := at - 1; before >= 0 && !math.IsNaN(series.values[before]) && (series.partialAt(at) || series.partialAt(before)) {
			from, to := place(before), place(at)
			canvas.line(from.x, from.y, to.x, to.y, 2.4, series.colour, 6)
			if len(run) > 0 {
				runs = append(runs, run)
			}
			run = nil
		}
		if series.partialAt(at) {
			run = nil
			continue
		}
		run = append(run, place(at))
	}
	if len(run) > 0 {
		runs = append(runs, run)
	}
	canvas.stroke(runs, 2.4, series.colour)
	for _, run := range runs {
		// A point with no line to it or from it still shows.
		if len(series.values) > 31 && len(run) > 1 {
			continue
		}
		for _, point := range run {
			canvas.stroke([][]penPoint{{point, point}}, 7, series.colour)
		}
	}
	for _, point := range hollow {
		canvas.stroke([][]penPoint{{point, point}}, 8, series.colour)
		canvas.stroke([][]penPoint{{point, point}}, 4.5, chartBackground)
	}
	if !roomy {
		return
	}
	for at, value := range series.values {
		if !math.IsNaN(value) {
			y := axis.at(value, y1, y0)
			labels.placePoint(dataLabel{x: x0 + (float64(at)+0.5)*slot, y: y - chartLabelText - 7, text: texts[at]}, y+7)
		}
	}
}

func drawLyingBars(canvas *chartCanvas, plan *mailChartPlan, top, bottom float64) {
	width := canvas.width
	muted := textStyle{size: chartText, ink: chartMuted}
	axis, ok := plan.scaleOf(false)
	if !ok {
		return
	}
	y0, y1 := top, bottom-chartText-12
	count := float64(len(plan.categories))
	slot := (y1 - y0) / count
	if slot <= 0 {
		return
	}
	// Names are whole up to 300 wide, over two lines or three where the bars
	// are far enough apart, so the bars keep most of the picture.
	room := min(widestText(plan.categories, chartText), 300)
	names := make([][]string, len(plan.categories))
	if rows := min(3, int(slot/(chartLine-1))); rows > 1 && room > 170 {
		most, whole := 0.0, true
		for at, label := range plan.categories {
			lines, fits := wrapText(label, 170, chartText, rows)
			if !fits {
				whole = false
				break
			}
			names[at], most = lines, max(most, widestText(lines, chartText))
		}
		if whole {
			room = most
		} else {
			clear(names)
		}
	}
	for at, label := range plan.categories {
		if names[at] == nil {
			names[at] = []string{fitText(label, room, chartText)}
		}
	}
	var bars []mailChartSeries
	widest := 0.0
	for _, series := range plan.series {
		if !series.line {
			bars = append(bars, series)
			widest = max(widest, widestText(valueLabels(series), chartLabelText))
		}
	}
	group := min(slot*0.76, 60*float64(max(1, len(bars))))
	each := group / float64(max(1, len(bars)))
	labelled := plan.labels && each >= chartLabelText+2
	ticks := axis.tickLabels()
	end := textWidth(ticks[len(ticks)-1], chartText) / 2
	if labelled {
		end = max(end, widest+6)
	}
	changes := plan.changeTexts()
	changeRoom := 0.0
	if changes != nil && each*2 >= chartLabelText+2 {
		changeRoom = widestText(changes, chartLabelText) + 8
		if labelled {
			end = max(end, widest+6+changeRoom)
		} else {
			end = max(end, changeRoom)
		}
	}
	x0, x1 := chartMargin+room+10, width-chartMargin-end
	if labelled && axis.low < 0 {
		// Room for the label of a bar to the left of zero.
		x0 += widest + 6
	}
	if x1-x0 < 40 || y1-y0 < 20 {
		return
	}
	for at, tick := range axis.ticks {
		x := axis.at(tick, x0, x1)
		colour := chartGrid
		if tick == 0 {
			colour = chartAxis
		}
		canvas.rule(x, y0, x, y1, colour)
		canvas.text(x-textWidth(ticks[at], chartText)/2, y1+9, ticks[at], muted)
	}
	step := max(1, int(math.Ceil((chartText+3)/slot)))
	for at, lines := range names {
		if at%step != 0 {
			continue
		}
		y := y0 + (float64(at)+0.5)*slot - (chartText+float64(len(lines)-1)*(chartLine-1))/2
		for row, text := range lines {
			canvas.text(chartMargin+room-textWidth(text, chartText), y+float64(row)*(chartLine-1), text, muted)
		}
	}
	gap := 0.0
	if each >= 6 {
		gap = 1
	}
	zero := axis.at(0, x0, x1)
	for index, series := range bars {
		texts := valueLabels(series)
		for at, value := range series.values {
			if math.IsNaN(value) {
				continue
			}
			x := axis.at(value, x0, x1)
			y := y0 + float64(at)*slot + (slot-group)/2 + float64(index)*each
			drawBar(canvas, chartBox{min(x, zero), y, max(x, zero, min(x, zero)+0.5), y + max(each-gap, 0.5)}, series.colour, series.partialAt(at))
			if labelled {
				place := x + 5
				if value < 0 {
					place = x - 5 - textWidth(texts[at], chartLabelText)
				}
				canvas.text(place, y+(each-gap-chartLabelText)/2, texts[at], textStyle{size: chartLabelText, ink: chartInk, halo: true})
			}
		}
	}
	// Each pair's change stands past its longer bar, and that bar's label.
	for at, text := range changes {
		if changeRoom == 0 || text == "" {
			continue
		}
		reach := zero
		for _, series := range bars {
			if value := series.values[at]; !math.IsNaN(value) {
				reach = max(reach, axis.at(value, x0, x1))
			}
		}
		if labelled {
			reach += widest + 6
		}
		canvas.text(reach+6, y0+(float64(at)+0.5)*slot-chartLabelText/2, text, textStyle{size: chartLabelText, ink: chartInk, halo: true})
	}
	for _, series := range plan.series {
		if series.dashed {
			x := axis.at(series.values[0], x0, x1)
			canvas.line(x, y0, x, y1, 1.6, series.colour, 7)
		}
	}
}

// valueLabels are a series' values as its data labels read, "" where it has
// none: by the value's own format where every one is short, else in
// thousands to trillions with the same decimals on each, as many as tell
// them apart, as on screen.
func valueLabels(series mailChartSeries) []string {
	out := make([]string, len(series.values))
	largest, distinct := 0.0, map[float64]bool{}
	for _, value := range series.values {
		if !math.IsNaN(value) {
			largest = max(largest, math.Abs(value))
			distinct[value] = true
		}
	}
	// A code ending in commas shows thousands, millions or billions itself.
	scaled := strings.Contains(series.column.Format, ",\"") || strings.Contains(series.column.Format, ",,")
	if scaled || largest < 10_000 {
		for at, value := range series.values {
			if !math.IsNaN(value) {
				out[at] = headlineValue(model.ExportHeadline{Value: value, Column: series.column})
			}
		}
		return out
	}
	kind := axisKindOf(series.column)
	inFull := false
	for decimals := 1; decimals <= 4 && !inFull; decimals++ {
		seen := map[string]bool{}
		for at, value := range series.values {
			if !math.IsNaN(value) {
				out[at] = shortValue(value, decimals, kind)
				seen[out[at]] = true
			}
		}
		if len(seen) == len(distinct) {
			return out
		}
		// Five digits that $29.5K would not tell apart are written as their cells.
		inFull = largest < 100_000
	}
	if inFull {
		for at, value := range series.values {
			if !math.IsNaN(value) {
				out[at] = headlineValue(model.ExportHeadline{Value: value, Column: series.column})
			}
		}
	}
	return out
}

// shortValue is a value in thousands to trillions ($1.2M, 950.0K).
func shortValue(value float64, decimals int, kind axisKind) string {
	magnitude, unit := math.Abs(value), ""
	if kind.percent {
		return signedText(strconv.FormatFloat(magnitude*100, 'f', decimals, 64)+"%", value, false)
	}
	for _, each := range []struct {
		size   float64
		suffix string
	}{{1e12, "T"}, {1e9, "B"}, {1e6, "M"}, {1e3, "K"}} {
		// 999,960 reads 1.0M, not 1000.0K.
		if math.Round(magnitude/each.size*math.Pow10(decimals)) >= math.Pow10(decimals) {
			magnitude, unit = magnitude/each.size, each.suffix
			break
		}
	}
	// Halves round up, as on screen: 1.25M reads 1.3M.
	text := groupedDecimal(math.Round(magnitude*math.Pow10(decimals))/math.Pow10(decimals), decimals) + unit
	if kind.currency {
		text = "$" + text
	}
	return signedText(text, value, false)
}

type chartBox struct{ x0, y0, x1, y1 float64 }

func (box chartBox) meets(other chartBox) bool {
	return box.x0 < other.x1 && other.x0 < box.x1 && box.y0 < other.y1 && other.y0 < box.y1
}

// dataLabel is a data label: the middle and top of its text, how far it
// moves to stand a line further out, and the colour it is written on when it
// is inside a bar.
type dataLabel struct {
	x, y, lift float64
	text       string
	on         color.RGBA
}

func (label dataLabel) box() chartBox {
	half := textWidth(label.text, chartLabelText)/2 + 1.5
	return chartBox{label.x - half, label.y - 1, label.x + half, label.y + chartLabelText + 1}
}

// chartLabels gathers a chart's data labels, none over another, to be drawn
// over its bars and lines.
type chartLabels struct {
	left, right, top, bottom float64
	placed                   []dataLabel
	points                   []chartBox
}

func (labels *chartLabels) inside(box chartBox) bool {
	return box.x0 >= labels.left && box.x1 <= labels.right && box.y0 >= labels.top
}

// placeBars places the labels of bars standing side by side as the screen
// does: level where they fit, else every second one a line further out, else
// those that run into nothing, and none when that is under half of them.
func (labels *chartLabels) placeBars(wanted []dataLabel, bars []chartBox) {
	near := func(at int) (int, int) { return max(0, at-12), min(len(wanted), at+13) }
	overBar := func(label dataLabel, at int) bool {
		box := label.box()
		from, to := near(at)
		for index := from; index < to; index++ {
			bar := bars[index]
			if index != at && box.y0 < bar.y1 && box.y1 > bar.y0+2 && min(box.x1, bar.x1)-max(box.x0, bar.x0) > 6 {
				return true
			}
		}
		return false
	}
	lifted := slices.Clone(wanted)
	for at := 1; at < len(lifted); at += 2 {
		lifted[at].y += lifted[at].lift
	}
	for _, set := range [][]dataLabel{wanted, lifted} {
		fits := true
		for at := 0; at < len(set) && fits; at++ {
			box := set[at].box()
			fits = labels.inside(box) && !overBar(set[at], at)
			_, to := near(at)
			for other := at + 1; other < to && fits; other++ {
				fits = !box.meets(set[other].box())
			}
		}
		if fits {
			labels.placed = append(labels.placed, set...)
			return
		}
	}
	var kept []dataLabel
	for at, label := range wanted {
		box, fits := label.box(), labels.inside(label.box()) && !overBar(label, at)
		for _, other := range kept[max(0, len(kept)-12):] {
			fits = fits && !box.meets(other.box())
		}
		if fits {
			kept = append(kept, label)
		}
	}
	if len(kept)*2 >= len(wanted) {
		labels.placed = append(labels.placed, kept...)
	}
}

// placePoint places a line's label above its point, or below it from `below`
// where another label is in the way; with neither free it is left out.
func (labels *chartLabels) placePoint(label dataLabel, below float64) {
	for _, y := range []float64{label.y, below} {
		label.y = y
		box := label.box()
		free := labels.inside(box) && box.y1 <= labels.bottom
		for _, other := range labels.placed {
			free = free && !box.meets(other.box())
		}
		for _, point := range labels.points {
			free = free && !box.meets(point)
		}
		if free {
			labels.placed = append(labels.placed, label)
			return
		}
	}
}

func (labels *chartLabels) draw(canvas *chartCanvas) {
	for _, label := range labels.placed {
		style := textStyle{size: chartLabelText, ink: chartInk, halo: true}
		if label.on != (color.RGBA{}) {
			// In a bar: white on a dark colour, dark on a light one.
			style.halo = false
			if 299*int(label.on.R)+587*int(label.on.G)+114*int(label.on.B) < 128_000 {
				style.ink = chartBackground
			}
		}
		canvas.text(label.x-textWidth(label.text, chartLabelText)/2, label.y, label.text, style)
	}
}
