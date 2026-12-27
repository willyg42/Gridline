package server

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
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
	// mailChartScale is each dot of the font, in pixels.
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
	// chartColours are the screen's series colours, in its order.
	chartColours = []color.RGBA{
		{0x25, 0x7d, 0xe0, 0xff}, {0xf4, 0x72, 0x30, 0xff}, {0x00, 0xb8, 0x94, 0xff}, {0xf2, 0xa6, 0x00, 0xff},
		{0xee, 0x7f, 0xac, 0xff}, {0x00, 0x8a, 0x17, 0xff}, {0x6a, 0x4c, 0xe2, 0xff}, {0xec, 0x46, 0x47, 0xff},
	}
)

// mailChartSeries is one series as drawn: its values along the categories
// (NaN where it has none), and how.
type mailChartSeries struct {
	name   string
	values []float64
	line   bool
	right  bool
	dashed bool
	colour color.RGBA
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
	rows := sink.chartRows
	if rows.broken || len(rows.labels) == 0 {
		return nil
	}
	plan := &mailChartPlan{title: chart.Title, kind: kind, xTitle: chart.XTitle, yTitle: chart.YTitle}
	category := laid.Header[chart.Category]
	labels := func(values []any) []string {
		years := map[int]bool{}
		for _, value := range values {
			if day, ok := chartDay(value); ok {
				years[day.Year()] = true
			}
		}
		out := make([]string, len(values))
		for at, value := range values {
			out[at] = chartLabel(value, category, len(years) > 1)
		}
		return out
	}
	plan.left = axisKindOf(laid.Header[chart.Series[0].Column])
	switch {
	case chart.Grouped:
		axis := groupedAxis(rows.blocks)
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
				values := make([]float64, len(axis))
				for point, label := range axis {
					values[point] = math.NaN()
					if row, ok := at[labelKey([]any{label})]; ok {
						values[point] = chartNumber(block.values[row][valueAt])
					}
				}
				plan.series = append(plan.series, mailChartSeries{name: name, values: values, line: kind == "line"})
			}
		}
	case chart.Switched:
		// A series for each row, over the values' names.
		for _, series := range chart.Series {
			plan.categories = append(plan.categories, series.Name)
		}
		names := labels(rows.labels)
		for at := range rows.labels[:min(len(rows.labels), maximumChartSeries)] {
			values := make([]float64, len(chart.Series))
			for point := range chart.Series {
				values[point] = chartNumber(rows.values[at][point])
			}
			plan.series = append(plan.series, mailChartSeries{name: names[at], values: values, line: kind == "line"})
		}
	default:
		order := make([]int, len(rows.labels))
		for at := range order {
			order[at] = at
		}
		axis := rows.labels
		if chart.Sorted {
			axis = sortedAxis(rows, chart)
			if kind == "horizontal_bar" {
				// The file lists them from the bottom; drawn here from the top.
				axis = slices.Clone(axis)
				slices.Reverse(axis)
			}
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
			drawn := mailChartSeries{name: series.Name, line: kind == "line" || series.Line, right: series.Line && chart.Secondary}
			if kind == "horizontal_bar" && drawn.line {
				// Lines across lying bars are left to the file.
				continue
			}
			if drawn.right && !rightSet {
				plan.right, rightSet = axisKindOf(laid.Header[series.Column]), true
			}
			drawn.values = make([]float64, len(order))
			for point, row := range order {
				drawn.values[point] = chartNumber(rows.values[row][index])
			}
			plan.series = append(plan.series, drawn)
		}
	}
	for at := range plan.series {
		plan.series[at].colour = chartColours[at%len(chartColours)]
	}
	if chart.Target != nil && !math.IsNaN(*chart.Target) && !math.IsInf(*chart.Target, 0) {
		values := make([]float64, len(plan.categories))
		for at := range values {
			values[at] = *chart.Target
		}
		name := "Target " + targetText(*chart.Target, laid.Header[chart.Series[0].Column])
		plan.series = append(plan.series, mailChartSeries{name: name, values: values, line: true, dashed: true, colour: chartTarget})
	}
	if len(plan.series) == 0 || len(plan.categories) == 0 {
		return nil
	}
	return plan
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
	canvas := image.NewRGBA(image.Rect(0, 0, mailChartWidth, mailChartHeight))
	draw.Draw(canvas, canvas.Bounds(), image.NewUniform(chartBackground), image.Point{}, draw.Src)
	drawChart(canvas, plan)
	var out bytes.Buffer
	encoder := png.Encoder{CompressionLevel: png.BestCompression}
	if err := encoder.Encode(&out, canvas); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

const (
	chartMargin = 16
	chartLine   = glyphHeight * mailChartScale
)

func drawChart(canvas *image.RGBA, plan *mailChartPlan) {
	scale := mailChartScale
	width, height := canvas.Bounds().Dx(), canvas.Bounds().Dy()
	top := chartMargin
	if plan.title != "" {
		title := fitText(model.PlainName(plan.title), width-2*chartMargin-1, scale)
		// A heavier title: drawn twice, a pixel apart.
		drawText(canvas, chartMargin, top, title, scale, chartInk)
		drawText(canvas, chartMargin+1, top, title, scale, chartInk)
		top += chartLine + 14
	}
	if plan.yTitle != "" {
		drawText(canvas, chartMargin, top, fitText(model.PlainName(plan.yTitle), width-2*chartMargin, scale), scale, chartMuted)
		top += chartLine + 10
	}
	bottom := height - chartMargin
	if len(plan.series) > 1 {
		bottom -= drawLegend(canvas, plan.series, bottom)
	}
	if plan.xTitle != "" {
		bottom -= chartLine
		text := fitText(model.PlainName(plan.xTitle), width-2*chartMargin, scale)
		drawText(canvas, (width-textWidth(text, scale))/2, bottom, text, scale, chartMuted)
		bottom -= 10
	}
	if plan.kind == "horizontal_bar" {
		drawLyingBars(canvas, plan, top, bottom)
		return
	}
	drawStandingChart(canvas, plan, top, bottom)
}

// drawLegend lays the series' names out in rows above `bottom` and returns
// the height it takes.
func drawLegend(canvas *image.RGBA, series []mailChartSeries, bottom int) int {
	scale := mailChartScale
	width := canvas.Bounds().Dx()
	type entry struct {
		x, row int
		name   string
		series mailChartSeries
	}
	var entries []entry
	x, row := chartMargin, 0
	for _, item := range series {
		name := fitText(model.PlainName(item.name), 240, scale)
		size := chartLine + 6 + textWidth(name, scale)
		if x > chartMargin && x+size > width-chartMargin {
			x, row = chartMargin, row+1
		}
		if row == 3 {
			// Three rows at most; the file names every series.
			break
		}
		entries = append(entries, entry{x: x, row: row, name: name, series: item})
		x += size + 20
	}
	rows := row + 1
	if len(entries) > 0 {
		rows = entries[len(entries)-1].row + 1
	}
	taken := rows*(chartLine+8) + 6
	first := bottom - rows*(chartLine+8) + 8
	for _, item := range entries {
		y := first + item.row*(chartLine+8)
		swatch := image.Rect(item.x, y, item.x+chartLine, y+chartLine)
		if item.series.line {
			dash := 0
			if item.series.dashed {
				dash = 4
			}
			drawThickLine(canvas, item.x, y+chartLine/2, item.x+chartLine, y+chartLine/2, 3, item.series.colour, dash)
		} else {
			fill(canvas, swatch, item.series.colour)
		}
		drawText(canvas, item.x+chartLine+6, y, item.name, scale, chartInk)
	}
	return taken
}

// valueScale is a value axis: its ticks, and the range they span.
type valueScale struct {
	low, high float64
	ticks     []float64
	step      float64
	kind      axisKind
}

func (axis valueScale) at(value float64, from, to int) float64 {
	return float64(from) + (value-axis.low)/(axis.high-axis.low)*float64(to-from)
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
	axis := valueScale{low: math.Floor(low/step) * step, high: math.Ceil(high/step) * step, step: step, kind: kind}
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
	switch fraction := raw / power; {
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
	return newValueScale(low, high, zero, kind), true
}

// labelStep is every how many categories a label is written so labels the
// width of `widest` do not run into each other in slots `slot` wide: each
// one when they fit or a slot holds eight characters (a longer label is cut
// to its slot), else with a wider gap, so the ones written stand apart.
func labelStep(widest int, slot float64) int {
	if slot <= 0 || float64(widest+12) <= slot || slot >= float64(textWidth("12345678", mailChartScale)+12) {
		return 1
	}
	return max(1, int(math.Ceil(float64(widest+24)/slot)))
}

func drawStandingChart(canvas *image.RGBA, plan *mailChartPlan, top, bottom int) {
	scale := mailChartScale
	width := canvas.Bounds().Dx()
	left, okLeft := plan.scaleOf(false)
	right, okRight := plan.scaleOf(true)
	if !okLeft && okRight {
		left, okLeft, okRight = right, true, false
		for at := range plan.series {
			plan.series[at].right = false
		}
	}
	widest := func(axis valueScale) int {
		most := 0
		for _, tick := range axis.ticks {
			most = max(most, textWidth(axis.label(tick), scale))
		}
		return most
	}
	plot := image.Rect(chartMargin+widest(left)+10, top+chartLine/2, width-chartMargin-8, bottom-chartLine-chartLine/2-12)
	if okRight {
		plot.Max.X = width - chartMargin - widest(right) - 10
	}
	if plot.Dx() < 40 || plot.Dy() < 40 {
		return
	}
	for _, tick := range left.ticks {
		y := int(math.Round(left.at(tick, plot.Max.Y, plot.Min.Y)))
		colour := chartGrid
		if tick == 0 && left.low < 0 {
			colour = chartAxis
		}
		fill(canvas, image.Rect(plot.Min.X, y, plot.Max.X, y+1), colour)
		text := left.label(tick)
		drawText(canvas, plot.Min.X-10-textWidth(text, scale), y-chartLine/2, text, scale, chartMuted)
	}
	if okRight {
		for _, tick := range right.ticks {
			y := int(math.Round(right.at(tick, plot.Max.Y, plot.Min.Y)))
			drawText(canvas, plot.Max.X+10, y-chartLine/2, right.label(tick), scale, chartMuted)
		}
	}
	fill(canvas, image.Rect(plot.Min.X, plot.Max.Y, plot.Max.X, plot.Max.Y+1), chartAxis)
	count := len(plan.categories)
	slot := float64(plot.Dx()) / float64(count)
	most := 0
	for _, label := range plan.categories {
		most = max(most, textWidth(label, scale))
	}
	most = min(most, 220)
	step := labelStep(most, slot)
	for at, label := range plan.categories {
		if at%step != 0 {
			continue
		}
		gap := 24
		if step == 1 {
			gap = 12
		}
		text := fitText(label, max(int(slot*float64(step))-gap, textWidth("W…", scale)), scale)
		center := float64(plot.Min.X) + (float64(at)+0.5)*slot
		x := int(center) - textWidth(text, scale)/2
		x = max(chartMargin, min(x, width-chartMargin-textWidth(text, scale)))
		// Clear of the value axis's lowest label, which hangs below the axis.
		drawText(canvas, x, plot.Max.Y+chartLine/2+8, text, scale, chartMuted)
	}
	axisOf := func(series mailChartSeries) valueScale {
		if series.right && okRight {
			return right
		}
		return left
	}
	// Bars first, lines over them.
	var bars []mailChartSeries
	for _, series := range plan.series {
		if !series.line {
			bars = append(bars, series)
		}
	}
	if len(bars) > 0 {
		group := slot * 0.72
		stacked := plan.kind == "stacked_bar"
		each := group / float64(len(bars))
		if stacked {
			each = group
		}
		gap := 0
		if each >= 6 {
			gap = 1
		}
		for at := range plan.categories {
			start := float64(plot.Min.X) + float64(at)*slot + (slot-group)/2
			up, down := 0.0, 0.0
			for index, series := range bars {
				value := series.values[at]
				if math.IsNaN(value) {
					continue
				}
				axis := axisOf(series)
				from, to := 0.0, value
				if stacked {
					if value >= 0 {
						from, to = up, up+value
						up = to
					} else {
						from, to = down, down+value
						down = to
					}
				}
				x0 := start
				if !stacked {
					x0 += float64(index) * each
				}
				y0 := axis.at(math.Max(axis.low, math.Min(axis.high, from)), plot.Max.Y, plot.Min.Y)
				y1 := axis.at(math.Max(axis.low, math.Min(axis.high, to)), plot.Max.Y, plot.Min.Y)
				box := image.Rect(int(math.Round(x0)), int(math.Round(math.Min(y0, y1))), int(math.Round(x0+each))-gap, int(math.Round(math.Max(y0, y1))))
				if box.Dx() < 1 {
					box.Max.X = box.Min.X + 1
				}
				if box.Dy() < 1 && value != 0 {
					box.Min.Y = box.Max.Y - 1
				}
				fill(canvas, box, series.colour)
			}
		}
	}
	for _, series := range plan.series {
		if !series.line {
			continue
		}
		axis := axisOf(series)
		if series.dashed {
			value := series.values[0]
			y := int(math.Round(axis.at(math.Max(axis.low, math.Min(axis.high, value)), plot.Max.Y, plot.Min.Y)))
			drawThickLine(canvas, plot.Min.X, y, plot.Max.X, y, 2, series.colour, 8)
			continue
		}
		previous := image.Point{-1, -1}
		markers := count <= 31
		for at, value := range series.values {
			if math.IsNaN(value) {
				previous = image.Point{-1, -1}
				continue
			}
			// A point with no line to it or from it still shows.
			alone := previous.X < 0 && (at+1 == len(series.values) || math.IsNaN(series.values[at+1]))
			point := image.Pt(int(math.Round(float64(plot.Min.X)+(float64(at)+0.5)*slot)), int(math.Round(axis.at(value, plot.Max.Y, plot.Min.Y))))
			if previous.X >= 0 {
				drawThickLine(canvas, previous.X, previous.Y, point.X, point.Y, 3, series.colour, 0)
			}
			if markers || alone {
				fill(canvas, image.Rect(point.X-3, point.Y-3, point.X+4, point.Y+4), series.colour)
			}
			previous = point
		}
	}
}

func drawLyingBars(canvas *image.RGBA, plan *mailChartPlan, top, bottom int) {
	scale := mailChartScale
	width := canvas.Bounds().Dx()
	axis, ok := plan.scaleOf(false)
	if !ok {
		return
	}
	most := 0
	for _, label := range plan.categories {
		most = max(most, textWidth(label, scale))
	}
	most = min(most, 220)
	lastLabel := axis.label(axis.ticks[len(axis.ticks)-1])
	plot := image.Rect(chartMargin+most+10, top, width-chartMargin-textWidth(lastLabel, scale)/2, bottom-chartLine-10)
	if plot.Dx() < 40 || plot.Dy() < 20 {
		return
	}
	for _, tick := range axis.ticks {
		x := int(math.Round(axis.at(tick, plot.Min.X, plot.Max.X)))
		colour := chartGrid
		if tick == 0 && axis.low < 0 {
			colour = chartAxis
		}
		fill(canvas, image.Rect(x, plot.Min.Y, x+1, plot.Max.Y), colour)
		text := axis.label(tick)
		drawText(canvas, x-textWidth(text, scale)/2, plot.Max.Y+8, text, scale, chartMuted)
	}
	fill(canvas, image.Rect(plot.Min.X, plot.Min.Y, plot.Min.X+1, plot.Max.Y), chartAxis)
	count := len(plan.categories)
	slot := float64(plot.Dy()) / float64(count)
	step := max(1, int(math.Ceil(float64(chartLine+4)/slot)))
	for at, label := range plan.categories {
		if at%step != 0 {
			continue
		}
		text := fitText(label, most, scale)
		center := float64(plot.Min.Y) + (float64(at)+0.5)*slot
		drawText(canvas, plot.Min.X-10-textWidth(text, scale), int(center)-chartLine/2, text, scale, chartMuted)
	}
	var bars []mailChartSeries
	for _, series := range plan.series {
		if !series.line {
			bars = append(bars, series)
		}
	}
	if len(bars) > 0 {
		group := slot * 0.72
		each := group / float64(len(bars))
		gap := 0
		if each >= 6 {
			gap = 1
		}
		for at := range plan.categories {
			start := float64(plot.Min.Y) + float64(at)*slot + (slot-group)/2
			for index, series := range bars {
				value := series.values[at]
				if math.IsNaN(value) {
					continue
				}
				x0 := axis.at(math.Max(axis.low, 0), plot.Min.X, plot.Max.X)
				x1 := axis.at(math.Max(axis.low, math.Min(axis.high, value)), plot.Min.X, plot.Max.X)
				y0 := start + float64(index)*each
				box := image.Rect(int(math.Round(math.Min(x0, x1))), int(math.Round(y0)), int(math.Round(math.Max(x0, x1))), int(math.Round(y0+each))-gap)
				if box.Dy() < 1 {
					box.Max.Y = box.Min.Y + 1
				}
				fill(canvas, box, series.colour)
			}
		}
	}
	for _, series := range plan.series {
		if series.dashed {
			x := int(math.Round(axis.at(math.Max(axis.low, math.Min(axis.high, series.values[0])), plot.Min.X, plot.Max.X)))
			drawThickLine(canvas, x, plot.Min.Y, x, plot.Max.Y, 2, series.colour, 8)
		}
	}
}

func fill(canvas *image.RGBA, box image.Rectangle, colour color.RGBA) {
	draw.Draw(canvas, box.Intersect(canvas.Bounds()), image.NewUniform(colour), image.Point{}, draw.Src)
}

// drawThickLine draws a line `thickness` pixels wide; with dash, in dashes
// and gaps that long.
func drawThickLine(canvas *image.RGBA, x0, y0, x1, y1, thickness int, colour color.RGBA, dash int) {
	dx, dy := abs(x1-x0), -abs(y1-y0)
	sx, sy := 1, 1
	if x0 > x1 {
		sx = -1
	}
	if y0 > y1 {
		sy = -1
	}
	err := dx + dy
	half := thickness / 2
	for step := 0; ; step++ {
		if dash == 0 || (step/dash)%2 == 0 {
			fill(canvas, image.Rect(x0-half, y0-half, x0-half+thickness, y0-half+thickness), colour)
		}
		if x0 == x1 && y0 == y1 {
			return
		}
		double := 2 * err
		if double >= dy {
			err += dy
			x0 += sx
		}
		if double <= dx {
			err += dx
			y0 += sy
		}
	}
}

func abs(value int) int {
	if value < 0 {
		return -value
	}
	return value
}
