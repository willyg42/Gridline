package server

import (
	"archive/zip"
	"fmt"
	"image/color"
	"io"
	"math"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// maximumChartCategories is how many columns a switched chart in a file
// draws as categories.
const maximumChartCategories = 50

// chartCategoryLimit is how many rows a chart in a file plots, as many as the
// same chart on screen: a line or area draws a year of days, bars standing
// along an axis a year of weeks, and bars across or slices thirty. A longer
// pivot is drawn for its first rows, or along dates for its latest.
func chartCategoryLimit(chartType string) int {
	switch chartType {
	case "line":
		return 400
	case "bar", "stacked_bar", "":
		return 100
	default:
		return 30
	}
}

// xlsxContentTypes are a workbook's content types. They are written last,
// once the sheets have said which charts they draw.
type xlsxContentTypes struct {
	body string
	more []string
}

func (types *xlsxContentTypes) add(part, kind string) {
	types.more = append(types.more, `<Override PartName="`+part+`" ContentType="`+kind+`"/>`)
}

func (types *xlsxContentTypes) write(archive *zip.Writer) error {
	entry, err := archive.Create("[Content_Types].xml")
	if err != nil {
		return err
	}
	_, err = io.WriteString(entry, strings.Replace(types.body, "</Types>", strings.Join(types.more, "")+"</Types>", 1))
	return err
}

// xlsxChartRows are the cells a chart plots, gathered as its sheet's rows are
// written: the rows that are not totals, which must run without a break.
type xlsxChartRows struct {
	first, last int
	labels      []any
	values      [][]any
	// partial says which of the values are of a partial period.
	partial    [][]bool
	ended, cut bool
	broken     bool
	// A grouped chart's series, each its group's own run of rows; labels
	// are then the first group's, values every group's.
	name   any
	blocks []xlsxChartRows
	// order holds each row's row total, by which a sorted chart ranks them.
	order []any
	// axis, when set, is the labels in order that every group's series is
	// drawn over, its values written with the chart (not read from cells):
	// a pivot ranked by a value puts each group's months in another order.
	axis []any
}

// sortedAxis is the chart's labels largest first by the total of their bars,
// as the chart on screen orders them (ties keep the sheet's order).
func sortedAxis(rows xlsxChartRows, chart *model.ExportChart) []any {
	totals := make([]float64, len(rows.labels))
	number := func(value any) (float64, bool) {
		if total, ok := value.(totalCell); ok {
			value = total.value
		}
		return numericValue(value)
	}
	if len(rows.order) == len(rows.labels) && len(rows.order) > 0 {
		for row, value := range rows.order {
			if total, ok := number(value); ok {
				totals[row] = total
			} else {
				totals[row] = math.Inf(-1)
			}
		}
		return rankedAxis(rows, totals)
	}
	for row, values := range rows.values {
		for index, series := range chart.Series {
			if series.Line || index >= len(values) {
				continue
			}
			value := values[index]
			if total, ok := value.(totalCell); ok {
				value = total.value
			}
			if number, ok := numericValue(value); ok {
				totals[row] += number
			}
		}
	}
	return rankedAxis(rows, totals)
}

// rankedAxis is the labels largest first by `totals`.
func rankedAxis(rows xlsxChartRows, totals []float64) []any {
	order := make([]int, len(rows.labels))
	for at := range order {
		order[at] = at
	}
	sort.SliceStable(order, func(i, j int) bool { return totals[order[i]] > totals[order[j]] })
	axis := make([]any, len(order))
	for at, row := range order {
		axis[at] = rows.labels[row]
	}
	return axis
}

// groupedAxis is nil when every group's rows hold the same labels in the
// same ascending order, as cell ranges can then be drawn as they are; else
// every label, ascending (months in date order). Labels `order` lists (the
// category field's custom or calendar order) come in that order.
func groupedAxis(blocks []xlsxChartRows, order []string) []any {
	compare := func(left, right any) int {
		if one, two := model.OrderRank(order, orderText(left), false), model.OrderRank(order, orderText(right), false); one != two {
			return one - two
		}
		return compareAxisLabels(left, right)
	}
	if len(blocks) == 0 {
		return nil
	}
	first := blocks[0].labels
	aligned := true
	for at := 1; at < len(first) && aligned; at++ {
		aligned = compare(first[at-1], first[at]) < 0
	}
	for _, block := range blocks[1:] {
		if !aligned {
			break
		}
		aligned = len(block.labels) == len(first)
		for at := 0; aligned && at < len(first); at++ {
			aligned = compareLabels(block.labels[at], first[at]) == 0
		}
	}
	if aligned {
		return nil
	}
	seen := map[string]bool{}
	var axis []any
	for _, block := range blocks {
		for _, label := range block.labels {
			if key := labelKey([]any{label}); !seen[key] {
				seen[key] = true
				axis = append(axis, label)
			}
		}
	}
	sort.SliceStable(axis, func(i, j int) bool { return compare(axis[i], axis[j]) < 0 })
	return axis
}

// compareAxisLabels orders an axis's labels as written: two days of the week
// or two months of the year in calendar order, others as the pivot does.
func compareAxisLabels(left, right any) int {
	for _, bucket := range []string{"weekday", "monthofyear"} {
		a, aNamed := calendarPlace(left, bucket)
		b, bNamed := calendarPlace(right, bucket)
		if aNamed && bNamed {
			return a - b
		}
	}
	return compareLabels(left, right)
}

// calendarPlace is the place in the week or year of a label that is a full
// day or month name (Mar, a label of its own, is not one).
func calendarPlace(label any, bucket string) (int, bool) {
	text, ok := label.(string)
	if !ok {
		return 0, false
	}
	place, ok := model.CalendarNumber(text, bucket)
	if !ok {
		return 0, false
	}
	name, _ := model.CalendarName(strconv.Itoa(place), bucket)
	return place, name == text
}

// collectChart notes a written row's cells for the sheet's chart.
func (sink *xlsxSink) collectChart(row []any) {
	chart, rows := sink.chart, &sink.chartRows
	if chart == nil || chart.Category >= len(row) {
		return
	}
	if chart.Grouped {
		sink.collectGroupedChart(row)
		return
	}
	// The Other line, left out as on screen: it is the last row before the
	// total, so the chart ends there.
	if chart.SkipRow != nil && int(sink.rows)-1 == *chart.SkipRow {
		if rows.first > 0 {
			rows.ended = true
		}
		return
	}
	if _, total := row[chart.Category].(totalCell); total {
		if rows.first > 0 {
			rows.ended = true
		}
		return
	}
	if rows.ended {
		rows.broken = true
		return
	}
	excelRow := sink.headerRows + int(sink.rows)
	if len(rows.labels) >= chartCategoryLimit(chart.Type) {
		rows.cut = true
		// Along dates (weeks, months), the latest rows are the ones that
		// matter: the chart moves on to them, dropping the earliest. Other
		// rows (regions, a ranking) keep the first ones.
		if !dateLabel(row[chart.Category]) || !dateLabel(rows.labels[0]) {
			return
		}
		rows.first++
		rows.labels = rows.labels[1:]
		rows.values = rows.values[1:]
		rows.partial = rows.partial[1:]
		if len(rows.order) > 0 {
			rows.order = rows.order[1:]
		}
	}
	if rows.first == 0 {
		rows.first = excelRow
	}
	rows.last = excelRow
	rows.labels = append(rows.labels, row[chart.Category])
	if chart.OrderBy != nil && *chart.OrderBy < len(row) {
		rows.order = append(rows.order, row[*chart.OrderBy])
	}
	values := make([]any, len(chart.Series))
	for index, series := range chart.Series {
		if series.Column < len(row) {
			values[index] = row[series.Column]
		}
	}
	rows.values = append(rows.values, values)
	rows.partial = append(rows.partial, sink.partialCells())
}

// partialCells says which of the plotted cells of the row being written are
// of a partial period.
func (sink *xlsxSink) partialCells() []bool {
	out := make([]bool, len(sink.chart.Series))
	for index, series := range sink.chart.Series {
		out[index] = sink.chart.Partial[[2]int{int(sink.rows) - 1, series.Column}]
	}
	return out
}

// dateLabel says whether a chart label is a date (a day, or the first day of
// a week or month), as a pivot over a date field writes it.
func dateLabel(label any) bool {
	if _, ok := label.(time.Time); ok {
		return true
	}
	text := csvValue(label)
	_, err := time.Parse("2006-01-02", text[:min(10, len(text))])
	return err == nil
}

// collectGroupedChart notes a row of a grouped chart: a new group starts a
// series of its own, and totals (a group's, the grand total) are passed by.
func (sink *xlsxSink) collectGroupedChart(row []any) {
	chart, rows := sink.chart, &sink.chartRows
	_, groupTotal := row[0].(totalCell)
	_, rowTotal := row[chart.Category].(totalCell)
	if groupTotal || rowTotal || row[0] == nil || chart.SkipRows[int(sink.rows)-1] {
		return
	}
	excelRow := sink.headerRows + int(sink.rows)
	at := len(rows.blocks) - 1
	if at < 0 || rows.blocks[at].name != row[0] {
		// Each group draws a line of every value, within the series a chart holds.
		if len(rows.blocks) == max(1, maximumChartSeries/len(chart.Series)) {
			rows.cut = true
			return
		}
		rows.blocks = append(rows.blocks, xlsxChartRows{name: row[0], first: excelRow})
		at++
	}
	block := &rows.blocks[at]
	if len(block.labels) >= chartCategoryLimit(chart.Type) {
		rows.cut = true
		return
	}
	if block.last != 0 && block.last != excelRow-1 {
		// A group's rows run without a break; one that comes back is not drawn.
		rows.broken = true
		return
	}
	values := make([]any, len(chart.Series))
	for index, series := range chart.Series {
		if series.Column < len(row) {
			values[index] = row[series.Column]
		}
	}
	block.last = excelRow
	block.labels = append(block.labels, row[chart.Category])
	block.values = append(block.values, values)
	block.partial = append(block.partial, sink.partialCells())
	rows.values = append(rows.values, values)
	if at == 0 {
		rows.labels = append(rows.labels, row[chart.Category])
	}
}

// drawsChart says whether the sheet ends with its chart.
func (sink *xlsxSink) drawsChart() bool {
	return sink.chart != nil && sink.types != nil && len(sink.chart.Series) > 0 && len(sink.chartRows.labels) > 0 && !sink.chartRows.broken
}

// writeChart writes the sheet's chart: its drawing, placed to the right of
// the data, and the chart, which reads the sheet's cells (with a copy of
// their values, for a reader that does not work them out).
func (sink *xlsxSink) writeChart() error {
	number := sink.number
	parts := []struct{ name, body string }{
		{fmt.Sprintf("xl/worksheets/_rels/sheet%d.xml.rels", number), xlsxHeader + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing` + strconv.Itoa(number) + `.xml"/></Relationships>`},
		{fmt.Sprintf("xl/drawings/drawing%d.xml", number), sink.chartDrawingXML()},
		{fmt.Sprintf("xl/drawings/_rels/drawing%d.xml.rels", number), xlsxHeader + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart` + strconv.Itoa(number) + `.xml"/></Relationships>`},
		{fmt.Sprintf("xl/charts/chart%d.xml", number), sink.chartXML()},
	}
	for _, part := range parts {
		entry, err := sink.zip.Create(part.name)
		if err != nil {
			return err
		}
		if _, err := io.WriteString(entry, part.body); err != nil {
			return err
		}
	}
	sink.types.add(fmt.Sprintf("/xl/drawings/drawing%d.xml", number), "application/vnd.openxmlformats-officedocument.drawing+xml")
	sink.types.add(fmt.Sprintf("/xl/charts/chart%d.xml", number), "application/vnd.openxmlformats-officedocument.drawingml.chart+xml")
	return nil
}

// chartDrawingXML places the chart where it is seen on opening: beside a
// narrow pivot, clear of its columns, or below a wide one, clear of its rows.
func (sink *xlsxSink) chartDrawingXML() string {
	if len(sink.columns) > chartBelowColumns {
		return chartDrawing(0, sink.headerRows+int(sink.rows)+1, sink.chart.Title)
	}
	return chartDrawing(len(sink.columns)+1, 1, sink.chart.Title)
}

// chartDrawing anchors the chart at `column` and `row` (0-based), across 9
// columns and 20 rows.
func chartDrawing(column, row int, title string) string {
	name := "Chart 1"
	if title != "" {
		name = title
	}
	return xlsxHeader + `<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><xdr:twoCellAnchor>` +
		fmt.Sprintf(`<xdr:from><xdr:col>%d</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>%d</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>%d</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>%d</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>`, column, row, column+9, row+20) +
		`<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="` + xmlText(name) + `"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`
}

// sheetReference is a cell range of the sheet as a formula names it.
func (sink *xlsxSink) sheetReference(column, first, last int) string {
	letters := xlsxColumnName(column)
	return fmt.Sprintf("'%s'!$%s$%d:$%s$%d", strings.ReplaceAll(sink.sheetName, "'", "''"), letters, first, letters, last)
}

// chartXML is the chart part: one chart of the sheet's plotted cells.
func (sink *xlsxSink) chartXML() string {
	chart := sink.chart
	sink.planColours()
	trends := sink.literalTrends()
	leftTrends := slices.ContainsFunc(trends, func(trend literalTrend) bool { return !trend.right })
	var out strings.Builder
	out.WriteString(xlsxHeader + `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart>`)
	// The note on partial periods is under the axis they run along, or, for a
	// chart with none at its foot, under the title.
	titleNote, axisNote := "", chart.PartialNote
	if chart.Type == "pie" || chart.Type == "donut" || chart.Type == "horizontal_bar" {
		titleNote, axisNote = axisNote, ""
	}
	if title := axisTitleXML(chart.Title, titleNote); title != "" {
		out.WriteString(title + `<c:autoTitleDeleted val="0"/>`)
	} else {
		out.WriteString(`<c:autoTitleDeleted val="1"/>`)
	}
	out.WriteString(`<c:plotArea><c:layout/>`)
	pie := chart.Type == "pie" || chart.Type == "donut"
	// An area chart is a line chart filled down to the axis: its series are
	// written as areas, which have no markers, and its target as a line.
	area := chart.Type == "line" && chart.Area
	asLines := chart.Type == "line" && !area
	switch {
	case chart.Type == "pie":
		out.WriteString(`<c:pieChart><c:varyColors val="1"/>`)
	case chart.Type == "donut":
		out.WriteString(`<c:doughnutChart><c:varyColors val="1"/>`)
	case area:
		out.WriteString(`<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>`)
	case chart.Type == "line":
		out.WriteString(`<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>`)
	default:
		direction, grouping := "col", "clustered"
		if chart.Type == "horizontal_bar" {
			direction = "bar"
		}
		if chart.Type == "stacked_bar" {
			grouping = "stacked"
		}
		out.WriteString(`<c:barChart><c:barDir val="` + direction + `"/><c:grouping val="` + grouping + `"/><c:varyColors val="0"/>`)
	}
	lines := chart.Target != nil || leftTrends
	if chart.Grouped {
		// A series for each group and value, named for them, over its own rows.
		axis := groupedAxis(sink.chartRows.blocks, chart.CategoryOrder)
		at := 0
		for _, block := range sink.chartRows.blocks {
			block.axis = axis
			for valueAt, series := range chart.Series {
				name := csvValue(block.name)
				if len(chart.Series) > 1 {
					name += " · " + series.Name
				}
				sink.writeSeries(&out, at, model.ExportChartSeries{Name: name, Column: series.Column}, asLines, block, valueAt)
				at++
			}
		}
	}
	rows := sink.chartRows
	if chart.Sorted && !chart.Grouped {
		rows.axis = sortedAxis(rows, chart)
	}
	if chart.Switched && !chart.Grouped {
		// A series for each row (a region), over the columns (the months).
		for at := range rows.labels[:min(len(rows.labels), maximumChartSeries)] {
			sink.writeSwitchedSeries(&out, at, asLines, rows)
		}
	}
	for index, series := range chart.Series {
		if chart.Grouped || chart.Switched {
			break
		}
		// A line chart's other values are lines like its own, unless they are
		// measured on the right, in a line chart of their own.
		if series.Line && (chart.Type != "line" || chart.Secondary) {
			lines = true
			continue
		}
		sink.writeSeries(&out, index, series, asLines, rows, index)
	}
	if asLines {
		sink.writeTarget(&out)
		sink.writeTrends(&out, trends, false)
	}
	switch {
	case chart.Type == "pie":
		out.WriteString(`<c:firstSliceAng val="0"/></c:pieChart>`)
	case chart.Type == "donut":
		out.WriteString(`<c:firstSliceAng val="0"/><c:holeSize val="50"/></c:doughnutChart>`)
	case area:
		out.WriteString(`<c:axId val="1"/><c:axId val="2"/></c:areaChart>`)
		// The target, a dashed line over the areas on the same axes.
		if lines {
			out.WriteString(`<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>`)
			sink.writeTarget(&out)
			sink.writeTrends(&out, trends, false)
			out.WriteString(`<c:marker val="1"/><c:axId val="1"/><c:axId val="2"/></c:lineChart>`)
		}
	case chart.Type == "line":
		out.WriteString(`<c:marker val="1"/><c:axId val="1"/><c:axId val="2"/></c:lineChart>`)
		if chart.Secondary {
			sink.writeSecondaryLines(&out, rows, trends)
		}
	default:
		out.WriteString(`<c:gapWidth val="150"/>`)
		if chart.Type == "stacked_bar" {
			out.WriteString(`<c:overlap val="100"/>`)
		}
		out.WriteString(`<c:axId val="1"/><c:axId val="2"/></c:barChart>`)
		// Lines over the bars (a combo chart) and the target, on the same axes,
		// or the lines on the right-hand axis and the target on the bars'.
		if lines && chart.Secondary {
			sink.writeSecondaryLines(&out, rows, trends)
			if chart.Target != nil || leftTrends {
				out.WriteString(`<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>`)
				sink.writeTarget(&out)
				sink.writeTrends(&out, trends, false)
				out.WriteString(`<c:marker val="1"/><c:axId val="1"/><c:axId val="2"/></c:lineChart>`)
			}
		} else if lines {
			out.WriteString(`<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>`)
			for index, series := range chart.Series {
				if series.Line {
					sink.writeSeries(&out, index, series, true, rows, index)
				}
			}
			sink.writeTarget(&out)
			sink.writeTrends(&out, trends, false)
			out.WriteString(`<c:marker val="1"/><c:axId val="1"/><c:axId val="2"/></c:lineChart>`)
		}
	}
	if !pie {
		categoryAt, valueAt := "b", "l"
		order, valueCrosses := "minMax", "autoZero"
		if chart.Type == "horizontal_bar" {
			categoryAt, valueAt = "l", "b"
			// Categories run up from the bottom unless their axis is turned
			// round; the values then cross at the last one, to stay at the foot.
			order, valueCrosses = "maxMin", "max"
		}
		out.WriteString(`<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="` + order + `"/></c:scaling><c:delete val="0"/><c:axPos val="` + categoryAt + `"/>` + axisTitleXML(chart.XTitle, axisNote) + `<c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="2"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`)
		out.WriteString(`<c:valAx><c:axId val="2"/>` + scalingXML(chart.AxisMin, chart.AxisMax) + `<c:delete val="0"/><c:axPos val="` + valueAt + `"/><c:majorGridlines/>` + axisTitleXML(chart.YTitle) + sink.valueAxisFormat() + `<c:tickLblPos val="nextTo"/><c:crossAx val="1"/><c:crosses val="` + valueCrosses + `"/><c:crossBetween val="between"/></c:valAx>`)
		if chart.Secondary {
			// A hidden category axis for the lines, and their value axis at the right.
			out.WriteString(`<c:catAx><c:axId val="3"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="1"/><c:axPos val="b"/><c:tickLblPos val="nextTo"/><c:crossAx val="4"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`)
			out.WriteString(`<c:valAx><c:axId val="4"/>` + scalingXML(chart.RightMin, chart.RightMax) + `<c:delete val="0"/><c:axPos val="r"/>` + axisTitleXML(chart.RightTitle) + sink.secondaryAxisFormat() + `<c:tickLblPos val="nextTo"/><c:crossAx val="3"/><c:crosses val="max"/><c:crossBetween val="between"/></c:valAx>`)
		}
	}
	out.WriteString(`</c:plotArea>`)
	if pie || len(chart.Series) > 1 || len(sink.chartRows.blocks) > 1 || chart.Target != nil || sink.drawsTrends() || (chart.Switched && len(sink.chartRows.labels) > 1) {
		out.WriteString(`<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>`)
	}
	out.WriteString(`<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`)
	return out.String()
}

// writeSecondaryLines writes the series drawn as lines in a line chart of
// their own, measured on the right-hand axis (axes 3 and 4).
func (sink *xlsxSink) writeSecondaryLines(out *strings.Builder, rows xlsxChartRows, trends []literalTrend) {
	out.WriteString(`<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>`)
	for index, series := range sink.chart.Series {
		if series.Line {
			sink.writeSeries(out, index, series, true, rows, index)
		}
	}
	sink.writeTrends(out, trends, true)
	out.WriteString(`<c:marker val="1"/><c:axId val="3"/><c:axId val="4"/></c:lineChart>`)
}

// secondaryAxisFormat is the right-hand axis's number format: a percentage
// as one, with the decimals its values need (5%, 0.3%, 0.05%) so the ticks
// of a small change do not all read 0%; else as the cells are.
func (sink *xlsxSink) secondaryAxisFormat() string {
	for index, series := range sink.chart.Series {
		if !series.Line {
			continue
		}
		column := sink.columns[series.Column]
		if column.Type == "percent" || strings.Contains(column.Format, "%") {
			return percentAxisFormat(sink.plottedAt(func(at int) bool { return at == index }))
		}
		return amountAxisFormat(column, sink.plottedAt(func(at int) bool { return sink.chart.Series[at].Line }))
	}
	return `<c:numFmt formatCode="General" sourceLinked="1"/>`
}

// percentAxisFormat is how an axis of percentages reads, by the largest of
// the values on it.
func percentAxisFormat(values []float64) string {
	largest := 0.0
	for _, value := range values {
		largest = math.Max(largest, math.Abs(value))
	}
	return `<c:numFmt formatCode="` + percentAxisCode(largest) + `" sourceLinked="0"/>`
}

// percentAxisCode is a percentage axis's format for values up to `largest`
// (0.05 is 5%): whole percents from 10%, one decimal from 1%, else two.
func percentAxisCode(largest float64) string {
	switch {
	case largest == 0 || largest >= 0.1:
		return "0%"
	case largest >= 0.01:
		return "0.0%"
	}
	return "0.00%"
}

// writeSwitchedSeries writes row `at` as a series: named for its label, its
// values those of the chart's columns, whose names run along the axis. They
// are written with the chart, as the columns need not be side by side.
func (sink *xlsxSink) writeSwitchedSeries(out *strings.Builder, at int, line bool, rows xlsxChartRows) {
	series := sink.chart.Series
	fmt.Fprintf(out, `<c:ser><c:idx val="%d"/><c:order val="%d"/><c:tx><c:v>%s</c:v></c:tx>`, at, at, xmlText(csvValue(rows.labels[at])))
	sink.writeSeriesLook(out, at, at, line, sink.columns[series[0].Column], rows.values[at])
	out.WriteString(`<c:cat><c:strLit>`)
	fmt.Fprintf(out, `<c:ptCount val="%d"/>`, len(series))
	for point, column := range series {
		fmt.Fprintf(out, `<c:pt idx="%d"><c:v>%s</c:v></c:pt>`, point, xmlText(column.Name))
	}
	out.WriteString(`</c:strLit></c:cat><c:val><c:numLit><c:formatCode>General</c:formatCode>`)
	fmt.Fprintf(out, `<c:ptCount val="%d"/>`, len(series))
	for point, value := range rows.values[at] {
		if total, isTotal := value.(totalCell); isTotal {
			value = total.value
		}
		if number, isNumber := numericValue(value); isNumber {
			fmt.Fprintf(out, `<c:pt idx="%d"><c:v>%s</c:v></c:pt>`, point, numberText(value, number, 'g'))
		}
	}
	out.WriteString(`</c:numLit></c:val>`)
	if line {
		out.WriteString(`<c:smooth val="0"/>`)
	}
	out.WriteString(`</c:ser>`)
}

// writeLiteralSeries writes a series' labels and values with the chart, over
// rows.axis: each label's value is the group's row of that label, or none.
func (sink *xlsxSink) writeLiteralSeries(out *strings.Builder, rows xlsxChartRows, valueAt int, category model.ExportColumn) {
	out.WriteString(`<c:cat>`)
	if category.Type == "date" {
		format := category.Format
		if format == "" {
			format = "yyyy-mm-dd"
		}
		out.WriteString(`<c:numLit><c:formatCode>` + xmlText(format) + `</c:formatCode>`)
		fmt.Fprintf(out, `<c:ptCount val="%d"/>`, len(rows.axis))
		for point, label := range rows.axis {
			if serial, _, ok := excelDate(label); ok {
				fmt.Fprintf(out, `<c:pt idx="%d"><c:v>%s</c:v></c:pt>`, point, strconv.FormatFloat(serial, 'f', -1, 64))
			}
		}
		out.WriteString(`</c:numLit>`)
	} else {
		out.WriteString(`<c:strLit>`)
		fmt.Fprintf(out, `<c:ptCount val="%d"/>`, len(rows.axis))
		for point, label := range rows.axis {
			fmt.Fprintf(out, `<c:pt idx="%d"><c:v>%s</c:v></c:pt>`, point, xmlText(csvValue(label)))
		}
		out.WriteString(`</c:strLit>`)
	}
	out.WriteString(`</c:cat><c:val><c:numLit><c:formatCode>General</c:formatCode>`)
	fmt.Fprintf(out, `<c:ptCount val="%d"/>`, len(rows.axis))
	at := map[string]int{}
	for row, label := range rows.labels {
		at[labelKey([]any{label})] = row
	}
	for point, label := range rows.axis {
		row, ok := at[labelKey([]any{label})]
		if !ok {
			continue
		}
		value := rows.values[row][valueAt]
		if total, isTotal := value.(totalCell); isTotal {
			value = total.value
		}
		if number, isNumber := numericValue(value); isNumber {
			fmt.Fprintf(out, `<c:pt idx="%d"><c:v>%s</c:v></c:pt>`, point, numberText(value, number, 'g'))
		}
	}
	out.WriteString(`</c:numLit></c:val>`)
}

// writeSeries writes one series: its name, the row labels and its column's
// cells, as a line (no markers) or bars.
// rows are the cells it reads, and valueAt its column among their values.
func (sink *xlsxSink) writeSeries(out *strings.Builder, index int, series model.ExportChartSeries, line bool, rows xlsxChartRows, valueAt int) {
	chart := sink.chart
	category := sink.columns[chart.Category]
	fmt.Fprintf(out, `<c:ser><c:idx val="%d"/><c:order val="%d"/><c:tx><c:v>%s</c:v></c:tx>`, index, index, xmlText(series.Name))
	plotted := make([]any, len(rows.values))
	for row, values := range rows.values {
		plotted[row] = values[valueAt]
	}
	sink.writeSeriesLook(out, index, seriesPlace(series, index), line, sink.columns[series.Column], plotted)
	if rows.axis != nil {
		sink.writeLiteralSeries(out, rows, valueAt, category)
		if line {
			out.WriteString(`<c:smooth val="0"/>`)
		}
		out.WriteString(`</c:ser>`)
		return
	}
	out.WriteString(`<c:cat>`)
	reference := sink.sheetReference(chart.Category, rows.first, rows.last)
	if category.Type == "date" {
		format := category.Format
		if format == "" {
			format = "yyyy-mm-dd"
		}
		out.WriteString(`<c:numRef><c:f>` + xmlText(reference) + `</c:f><c:numCache><c:formatCode>` + xmlText(format) + `</c:formatCode>`)
		fmt.Fprintf(out, `<c:ptCount val="%d"/>`, len(rows.labels))
		for point, label := range rows.labels {
			if serial, _, ok := excelDate(label); ok {
				fmt.Fprintf(out, `<c:pt idx="%d"><c:v>%s</c:v></c:pt>`, point, strconv.FormatFloat(serial, 'f', -1, 64))
			}
		}
		out.WriteString(`</c:numCache></c:numRef>`)
	} else {
		out.WriteString(`<c:strRef><c:f>` + xmlText(reference) + `</c:f><c:strCache>`)
		fmt.Fprintf(out, `<c:ptCount val="%d"/>`, len(rows.labels))
		for point, label := range rows.labels {
			fmt.Fprintf(out, `<c:pt idx="%d"><c:v>%s</c:v></c:pt>`, point, xmlText(csvValue(label)))
		}
		out.WriteString(`</c:strCache></c:strRef>`)
	}
	out.WriteString(`</c:cat><c:val><c:numRef><c:f>` + xmlText(sink.sheetReference(series.Column, rows.first, rows.last)) + `</c:f><c:numCache><c:formatCode>General</c:formatCode>`)
	fmt.Fprintf(out, `<c:ptCount val="%d"/>`, len(rows.labels))
	for point, values := range rows.values {
		value := values[valueAt]
		if total, ok := value.(totalCell); ok {
			value = total.value
		}
		if number, ok := numericValue(value); ok {
			fmt.Fprintf(out, `<c:pt idx="%d"><c:v>%s</c:v></c:pt>`, point, numberText(value, number, 'g'))
		}
	}
	out.WriteString(`</c:numCache></c:numRef></c:val>`)
	if line {
		out.WriteString(`<c:smooth val="0"/>`)
	}
	out.WriteString(`</c:ser>`)
}

// writeTarget writes the chart's target as a dashed line series of the same
// value at every row label, named as the screen names it.
func (sink *xlsxSink) writeTarget(out *strings.Builder) {
	chart, rows := sink.chart, sink.chartRows
	if chart.Target == nil || len(rows.labels) == 0 {
		return
	}
	index := sink.drawnSeries()
	name := "Target " + targetText(*chart.Target, sink.columns[chart.Series[0].Column])
	fmt.Fprintf(out, `<c:ser><c:idx val="%d"/><c:order val="%d"/><c:tx><c:v>%s</c:v></c:tx>`, index, index, xmlText(name))
	out.WriteString(`<c:spPr><a:ln w="19050"><a:solidFill><a:srgbClr val="595959"/></a:solidFill><a:prstDash val="dash"/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>`)
	out.WriteString(`<c:val><c:numLit><c:formatCode>General</c:formatCode>`)
	fmt.Fprintf(out, `<c:ptCount val="%d"/>`, len(rows.labels))
	value := strconv.FormatFloat(*chart.Target, 'g', -1, 64)
	for point := range rows.labels {
		fmt.Fprintf(out, `<c:pt idx="%d"><c:v>%s</c:v></c:pt>`, point, value)
	}
	out.WriteString(`</c:numLit></c:val><c:smooth val="0"/></c:ser>`)
}

// plottedAt are the plotted numbers of the chart's series picked by index.
func (sink *xlsxSink) plottedAt(picked func(at int) bool) []float64 {
	var numbers []float64
	for _, values := range sink.chartRows.values {
		for at, value := range values {
			if number := chartNumber(value); picked(at) && !math.IsNaN(number) {
				numbers = append(numbers, number)
			}
		}
	}
	return numbers
}

// valueAxisFormat is how the value axis reads. Series measured at the right
// do not size it.
func (sink *xlsxSink) valueAxisFormat() string {
	return amountAxisFormat(sink.columns[sink.chart.Series[0].Column], sink.plottedAt(func(at int) bool {
		return !sink.chart.Secondary || at >= len(sink.chart.Series) || !sink.chart.Series[at].Line
	}))
}

// amountAxisFormat is how an axis of amounts reads: money and counts in
// thousands, millions, billions or trillions by the largest value plotted
// ($1.8T, as the chart on screen), small ones with the decimals their ticks
// need ($14.60), shares as percentages (0.2 is 20%), and anything else as its
// cells show it.
func amountAxisFormat(column model.ExportColumn, values []float64) string {
	if column.Type == "percent" || strings.Contains(column.Format, "%") {
		return percentAxisFormat(values)
	}
	if column.Type != "currency" && column.Type != "number" {
		return `<c:numFmt formatCode="General" sourceLinked="1"/>`
	}
	low, high := math.Inf(1), math.Inf(-1)
	for _, value := range values {
		low, high = math.Min(low, value), math.Max(high, value)
	}
	largest := math.Max(math.Abs(low), math.Abs(high))
	scale, suffix := "", ""
	switch {
	case len(values) == 0:
	case largest >= 1e12:
		scale, suffix = ",,,,", "T"
	case largest >= 1e9:
		scale, suffix = ",,,", "B"
	case largest >= 1e6:
		scale, suffix = ",,", "M"
	case largest >= 1e4:
		scale, suffix = ",", "K"
	}
	money := ""
	if column.Type == "currency" {
		money = `"$"`
	}
	code := money + "#,##0"
	if suffix != "" {
		code = money + "#,##0.0" + scale + `"` + suffix + `"`
	} else if len(values) > 0 && high-low < 4 && slices.ContainsFunc(values, func(value float64) bool { return value != math.Trunc(value) }) {
		// Steps under one: a range of a few cents, or of under a unit from zero.
		code = money + "#,##0.00"
	}
	return `<c:numFmt formatCode="` + xmlText(code) + `" sourceLinked="0"/>`
}

// scalingXML is a value axis's scaling, with the bounds set for it by hand.
func scalingXML(least, most *float64) string {
	bounds := ""
	if most != nil {
		bounds += `<c:max val="` + strconv.FormatFloat(*most, 'g', -1, 64) + `"/>`
	}
	if least != nil {
		bounds += `<c:min val="` + strconv.FormatFloat(*least, 'g', -1, 64) + `"/>`
	}
	return `<c:scaling><c:orientation val="minMax"/>` + bounds + `</c:scaling>`
}

// writeSeriesLook writes how a series looks as on screen, in the order the
// format sets: its colour, markers, each slice's colour, its data labels and
// its trendline.
func (sink *xlsxSink) writeSeriesLook(out *strings.Builder, index, place int, line bool, column model.ExportColumn, values []any) {
	chart := sink.chart
	pie := chart.Type == "pie" || chart.Type == "donut"
	fill := func(place int) string {
		return `<a:solidFill><a:srgbClr val="` + hexColour(sink.colourAt(place)) + `"/></a:solidFill>`
	}
	area := chart.Type == "line" && chart.Area && !line
	switch {
	case pie:
	case line:
		out.WriteString(`<c:spPr><a:ln w="28575" cap="rnd">` + fill(place) + `<a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>`)
	case area:
		// See-through, as on screen, so one area does not hide another.
		colour := hexColour(sink.colourAt(place))
		out.WriteString(`<c:spPr><a:solidFill><a:srgbClr val="` + colour + `"><a:alpha val="18000"/></a:srgbClr></a:solidFill><a:ln w="28575">` + fill(place) + `</a:ln></c:spPr>`)
	default:
		out.WriteString(`<c:spPr>` + fill(place) + `</c:spPr><c:invertIfNegative val="0"/>`)
	}
	if pie {
		for at := range values {
			fmt.Fprintf(out, `<c:dPt><c:idx val="%d"/><c:bubble3D val="0"/><c:spPr>%s</c:spPr></c:dPt>`, at, fill(at))
		}
	}
	if !pie && !area {
		sink.writePartialPoints(out, index, line, hexColour(sink.colourAt(place)), len(values))
	}
	if chart.Labels {
		out.WriteString(sink.dataLabelsXML(line, pie, area, column, values))
	}
	if chart.Trendline && !pie && !area && (chart.Type == "bar" || chart.Type == "line") && !sink.trendCopied(index) {
		out.WriteString(`<c:trendline><c:name>` + xmlText(sink.trendName(index)) + `</c:name><c:spPr><a:ln w="19050">` + fill(place) + `<a:prstDash val="sysDot"/></a:ln></c:spPr><c:trendlineType val="linear"/><c:dispRSqr val="0"/><c:dispEq val="0"/></c:trendline>`)
	}
}

// writePartialPoints writes how a series' points of partial periods look: a
// line's steps to and from one are dashed and its point is hollow, and a bar
// is paler in a dashed outline, as on screen.
func (sink *xlsxSink) writePartialPoints(out *strings.Builder, index int, line bool, colour string, points int) {
	if sink.plan == nil || index >= len(sink.plan.series) {
		return
	}
	series := sink.plan.series[index]
	for at := range max(points, len(series.partial)) {
		partial, after := series.partialAt(at), at > 0 && series.partialAt(at-1)
		if !partial && !(line && after) {
			continue
		}
		fmt.Fprintf(out, `<c:dPt><c:idx val="%d"/>`, at)
		solid := `<a:solidFill><a:srgbClr val="` + colour + `"/></a:solidFill>`
		if !line {
			out.WriteString(`<c:invertIfNegative val="0"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="` + colour + `"><a:alpha val="40000"/></a:srgbClr></a:solidFill><a:ln w="9525">` + solid + `<a:prstDash val="dash"/></a:ln></c:spPr></c:dPt>`)
			continue
		}
		marker := `<c:marker><c:symbol val="none"/></c:marker>`
		if partial {
			marker = `<c:marker><c:symbol val="circle"/><c:size val="6"/><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="15875">` + solid + `</a:ln></c:spPr></c:marker>`
		}
		// A point's line is the step to it from the point before.
		out.WriteString(marker + `<c:bubble3D val="0"/><c:spPr><a:ln w="28575" cap="flat">` + solid + `<a:prstDash val="dash"/></a:ln></c:spPr></c:dPt>`)
	}
}

// dataLabelsXML are a series' data labels, reading as the chart on screen
// writes them: in the value's own format where that is short, else in
// thousands to trillions.
func (sink *xlsxSink) dataLabelsXML(line, pie, area bool, column model.ExportColumn, values []any) string {
	numbers := make([]float64, len(values))
	for at, value := range values {
		numbers[at] = chartNumber(value)
	}
	format, position := "", ""
	switch {
	case pie:
		format = "0%"
	default:
		format = dataLabelCode(column, numbers)
	}
	switch {
	case line:
		position = "t"
	case sink.chart.Type == "stacked_bar":
		position = "ctr"
	case sink.chart.Type == "bar" || sink.chart.Type == "" || sink.chart.Type == "horizontal_bar":
		position = "outEnd"
	}
	out := `<c:dLbls>`
	if format != "" {
		out += `<c:numFmt formatCode="` + xmlText(format) + `" sourceLinked="0"/>`
	}
	out += `<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>`
	if position != "" {
		out += `<c:dLblPos val="` + position + `"/>`
	}
	show := func(on bool) string {
		if on {
			return "1"
		}
		return "0"
	}
	return out + `<c:showLegendKey val="0"/><c:showVal val="` + show(!pie) + `"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="` + show(pie) + `"/><c:showBubbleSize val="0"/></c:dLbls>`
}

// dataLabelCode is the number format of a series' data labels, as valueLabels
// writes them in the email's picture. Labels in thousands to trillions each
// take their own size there; one format holds two sizes, by the largest value.
func dataLabelCode(column model.ExportColumn, values []float64) string {
	labels := valueLabels(mailChartSeries{values: values, column: column})
	kind := axisKindOf(column)
	money := ""
	if kind.currency {
		money = `"$"`
	}
	scaled := strings.Contains(column.Format, `,"`) || strings.Contains(column.Format, ",,")
	largest := 0.0
	decimals := 0
	for at, value := range values {
		if math.IsNaN(value) {
			continue
		}
		largest = math.Max(largest, math.Abs(value))
		if _, after, found := strings.Cut(labels[at], "."); found {
			decimals = max(decimals, len(strings.TrimRight(after, "KMBT%)")))
		}
	}
	if scaled {
		return column.Format
	}
	places := ""
	if decimals > 0 {
		places = "." + strings.Repeat("0", decimals)
	}
	if kind.percent {
		return "0" + places + "%"
	}
	if largest < 10_000 || !slices.ContainsFunc(labels, func(label string) bool { return strings.ContainsAny(label, "KMBT") }) {
		return money + "#,##0" + places
	}
	size := func(limit float64) (string, float64) {
		for _, each := range []struct {
			size          float64
			scale, suffix string
		}{{1e12, ",,,,", "T"}, {1e9, ",,,", "B"}, {1e6, ",,", "M"}, {1e3, ",", "K"}} {
			if limit >= each.size {
				return money + "#,##0" + places + each.scale + `"` + each.suffix + `"`, each.size
			}
		}
		return money + "#,##0" + places, 0
	}
	code, from := size(largest)
	negative := slices.ContainsFunc(values, func(value float64) bool { return value < 0 })
	smaller, _ := size(from / 1000)
	if negative || !slices.ContainsFunc(values, func(value float64) bool { return value != 0 && math.Abs(value) < from }) {
		return code
	}
	return fmt.Sprintf("[>=%s]%s;%s", strconv.FormatFloat(from, 'f', -1, 64), code, smaller)
}

// planColours works out the colours of the chart's series (or slices), by the
// names they have on screen.
func (sink *xlsxSink) planColours() {
	chart, rows := sink.chart, sink.chartRows
	if chart.Type == "pie" || chart.Type == "donut" {
		names := make([]string, len(rows.labels))
		for at, label := range rows.labels {
			names[at] = rowColourName(label, chart.CategoryField)
		}
		if chart.Sorted {
			names = make([]string, 0, len(rows.labels))
			for _, label := range sortedAxis(rows, chart) {
				names = append(names, rowColourName(label, chart.CategoryField))
			}
		}
		sink.chartColours = chartColours(chart.ChartLook, names)
		return
	}
	sink.plan = chartPlanOf(sink)
	if sink.plan != nil {
		sink.chartColours = sink.plan.colours
	}
}

// colourAt is the colour of the series at a place on screen.
func (sink *xlsxSink) colourAt(place int) color.RGBA {
	if place < 0 || place >= len(sink.chartColours) {
		return chartOtherColour
	}
	return sink.chartColours[place]
}

// drawnSeries is how many series the chart draws of the pivot's own values.
func (sink *xlsxSink) drawnSeries() int {
	switch {
	case sink.chart.Grouped:
		return len(sink.chartRows.blocks) * len(sink.chart.Series)
	case sink.chart.Switched:
		return min(len(sink.chartRows.labels), maximumChartSeries)
	}
	return len(sink.chart.Series)
}

// literalTrend is a trendline written as a line of its own, its values with
// the chart: a spreadsheet's own trendline counts every point, and cannot
// leave out partial periods, nor be drawn over an area.
type literalTrend struct {
	name        string
	first, last int
	from, to    float64
	points      int
	colour      color.RGBA
	right       bool
}

func (sink *xlsxSink) literalTrends() []literalTrend {
	if sink.plan == nil || !sink.plan.look.Trendline {
		return nil
	}
	var out []literalTrend
	for index, series := range sink.plan.series {
		if series.dashed || !sink.trendCopied(index) {
			continue
		}
		if first, last, from, to, ok := trendEnds(series.whole()); ok {
			out = append(out, literalTrend{name: sink.trendName(index), first: first, last: last, from: from, to: to, points: len(series.values), colour: series.colour, right: series.right})
		}
	}
	return out
}

// trendCopied says a series' trendline is written as a line of its own.
func (sink *xlsxSink) trendCopied(index int) bool {
	if sink.plan == nil || index >= len(sink.plan.series) {
		return false
	}
	return (sink.chart.Type == "line" && sink.chart.Area) || slices.Contains(sink.plan.series[index].partial, true)
}

// drawsTrends says whether the chart has any trendline, which its legend names.
func (sink *xlsxSink) drawsTrends() bool { return sink.plan != nil && sink.plan.drawsTrends() }

// trendName is a trendline's name in the legend.
func (sink *xlsxSink) trendName(index int) string {
	if sink.plan == nil || index >= len(sink.plan.series) || sink.drawnSeries() < 2 {
		return "Linear trend"
	}
	return sink.plan.series[index].name + " (linear trend)"
}

// writeTrends writes the trendlines that are lines of their own, of the left
// or the right axis, after the chart's series and target.
func (sink *xlsxSink) writeTrends(out *strings.Builder, trends []literalTrend, right bool) {
	for at, trend := range trends {
		if trend.right != right {
			continue
		}
		index := sink.drawnSeries() + 1 + at
		fmt.Fprintf(out, `<c:ser><c:idx val="%d"/><c:order val="%d"/><c:tx><c:v>%s</c:v></c:tx>`, index, index, xmlText(trend.name))
		out.WriteString(`<c:spPr><a:ln w="19050"><a:solidFill><a:srgbClr val="` + hexColour(trend.colour) + `"/></a:solidFill><a:prstDash val="sysDot"/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>`)
		fmt.Fprintf(out, `<c:val><c:numLit><c:formatCode>General</c:formatCode><c:ptCount val="%d"/>`, trend.points)
		for point := trend.first; point <= trend.last; point++ {
			value := trend.from + (trend.to-trend.from)*float64(point-trend.first)/float64(trend.last-trend.first)
			fmt.Fprintf(out, `<c:pt idx="%d"><c:v>%s</c:v></c:pt>`, point, strconv.FormatFloat(value, 'g', -1, 64))
		}
		out.WriteString(`</c:numLit></c:val><c:smooth val="0"/></c:ser>`)
	}
}

// exportChartOf is the chart an export's rows draw, if any.
func exportChartOf(stream model.ExportStream) *model.ExportChart {
	if charted, ok := stream.(interface{ ExportChart() *model.ExportChart }); ok {
		return charted.ExportChart()
	}
	return nil
}

// axisTitleXML is an axis's (or the chart's) title with any notes under it, or
// nothing when it has none. An axis's sits after its position and gridlines,
// where the format puts it.
func axisTitleXML(title string, notes ...string) string {
	lines := ""
	if title != "" {
		lines = `<a:p><a:r><a:t>` + xmlText(title) + `</a:t></a:r></a:p>`
	}
	for _, note := range notes {
		if note != "" {
			// Under the title: which points are of partial periods.
			lines += `<a:p><a:r><a:rPr lang="en-US" sz="900" b="0"/><a:t>` + xmlText(note) + `</a:t></a:r></a:p>`
		}
	}
	if lines == "" {
		return ""
	}
	return `<c:title><c:tx><c:rich><a:bodyPr/>` + lines + `</c:rich></c:tx><c:overlay val="0"/></c:title>`
}
