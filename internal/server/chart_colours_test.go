package server

import (
	"encoding/xml"
	"fmt"
	"math"
	"net/http/httptest"
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestTheFilesChartColoursAreTheScreensLightOnes(t *testing.T) {
	css, err := os.ReadFile("../../web/styles.css")
	if err != nil {
		t.Fatal(err)
	}
	// The first definition is the light theme's.
	token := func(name string) string {
		found := regexp.MustCompile(regexp.QuoteMeta(name) + `: #([0-9a-f]{6});`).FindSubmatch(css)
		if found == nil {
			t.Fatalf("no %s", name)
		}
		return strings.ToUpper(string(found[1]))
	}
	for palette, colours := range chartPaletteColours {
		prefix := palette
		if palette == "" {
			prefix = "series"
		}
		for at := range colours {
			if want, got := token(fmt.Sprintf("--%s-%d", prefix, at+1)), hexColour(chartColour(palette, "", at)); got != want {
				t.Errorf("%s %d is %s, on screen %s", prefix, at+1, got, want)
			}
		}
	}
	if len(chartPaletteColours) != len(model.ChartPalettes)+1 || hexColour(chartOtherColour) != token("--series-other") {
		t.Error("every palette, and the neutral")
	}
	look := model.ChartLook{Palette: "cool", SeriesColors: []model.ChartSeriesColour{{}, {Color: "red"}, {Color: "grey"}}}
	if got := chartColours(look, make([]string, 9)); got[0] != chartPaletteColours["cool"][0] || got[1] != chartPaletteColours[""][7] || got[2] != chartOtherColour || got[8] != chartOtherColour {
		t.Error("a series' own colour, else its palette's")
	}
}

func TestATrendIsTheLeastSquaresLine(t *testing.T) {
	first, last, from, to, ok := trendEnds([]float64{1, 3, math.NaN(), 7})
	if !ok || first != 0 || last != 3 || math.Abs(from-1) > 1e-9 || math.Abs(to-7) > 1e-9 {
		t.Errorf("%d %d %v %v %v", first, last, from, to, ok)
	}
	if _, _, _, _, ok := trendEnds([]float64{math.NaN(), 3}); ok {
		t.Error("one value has no trend")
	}
}

// chartPartOf is the chart an Excel file of these rows holds.
func chartPartOf(t *testing.T, laid *model.SliceExportStream) string {
	t.Helper()
	recorder := httptest.NewRecorder()
	if _, _, err := writeExport(t.Context(), recorder, &model.SliceExportStream{Header: laid.Header, Rows: laid.Rows, Chart: laid.Chart}, exportFormats["xlsx"], func() {}); err != nil {
		t.Fatal(err)
	}
	return sheetsOf(t, recorder.Body.Bytes())["xl/charts/chart1.xml"]
}

func TestAnExcelChartLooksAsOnScreen(t *testing.T) {
	low, high := 10.0, 20.0
	laid := &model.SliceExportStream{
		Header: []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Sales", Type: "currency"}, {Header: "Check", Type: "currency"}},
		Rows:   [][]any{{"West", 704_900_000.0, 14.62}, {"East", 650_100_000.0, 14.58}, {"South", 610_000_000.0, 14.6}},
		Chart: &model.ExportChart{Type: "bar", Labels: true, Secondary: true, Series: []model.ExportChartSeries{{Name: "Sales", Column: 1}, {Name: "Check", Column: 2, Line: true, Place: 1}},
			ChartLook: model.ChartLook{Palette: "cool", SeriesColors: []model.ChartSeriesColour{{Name: "Check", Color: "red"}}, RightTitle: "Average check", RightMin: &low, RightMax: &high, Trendline: true}},
	}
	chart := chartPartOf(t, laid)
	for _, want := range []string{
		`<c:tx><c:v>Sales</c:v></c:tx><c:spPr><a:solidFill><a:srgbClr val="2E638B"/></a:solidFill></c:spPr><c:invertIfNegative val="0"/><c:dLbls><c:numFmt formatCode="&#34;$&#34;#,##0.0,,&#34;M&#34;" sourceLinked="0"/>`,
		`<c:dLblPos val="outEnd"/>`,
		`<a:srgbClr val="EC4647"/></a:solidFill><a:round/></a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker><c:dLbls><c:numFmt formatCode="&#34;$&#34;#,##0.00" sourceLinked="0"/>`,
		`<c:trendlineType val="linear"/>`,
		`<c:axId val="4"/><c:scaling><c:orientation val="minMax"/><c:max val="20"/><c:min val="10"/></c:scaling>`,
		`<a:t>Average check</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:numFmt formatCode="&#34;$&#34;#,##0.00" sourceLinked="0"/>`,
		`formatCode="&#34;$&#34;#,##0.0,,&#34;M&#34;" sourceLinked="0"/><c:tickLblPos`, // the left axis is not sized by the right's
	} {
		if !strings.Contains(chart, want) {
			t.Errorf("the chart holds %s:\n%s", want, chart)
		}
	}
	if strings.Count(chart, "<c:trendline>") != 2 {
		t.Error("a trendline for each series")
	}
	plan := mailChartOf(laid)
	if plan == nil || plan.series[0].colour != chartPaletteColours["cool"][0] || plan.series[1].colour != chartPaletteColours[""][7] || plan.rightTitle() != "Average check" {
		t.Fatalf("the emailed picture has the same colours: %+v", plan)
	}
	if axis, ok := plan.scaleOf(true); !ok || axis.low != 10 || axis.high != 20 {
		t.Errorf("and the same right axis: %+v", axis)
	}
	if _, err := mailChartPNG(plan); err != nil {
		t.Error(err)
	}
	// A pie colours each slice and labels its share.
	laid = &model.SliceExportStream{Header: laid.Header, Rows: laid.Rows}
	laid.Chart = &model.ExportChart{Type: "pie", Labels: true, Series: []model.ExportChartSeries{{Name: "Sales", Column: 1}}}
	chart = chartPartOf(t, laid)
	if strings.Count(chart, "<c:dPt>") != 3 || !strings.Contains(chart, `<c:idx val="1"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="F47230"/>`) || !strings.Contains(chart, `<c:showPercent val="1"/>`) {
		t.Errorf("a pie's slices: %s", chart)
	}
}

func TestDataLabelsTakeTheValuesFormat(t *testing.T) {
	money, share := model.ExportColumn{Type: "currency"}, model.ExportColumn{Type: "percent"}
	for _, each := range []struct {
		column model.ExportColumn
		values []float64
		want   string
	}{
		{money, []float64{1_250_000, 950_000}, `[>=1000000]"$"#,##0.0,,"M";"$"#,##0.0,"K"`},
		{money, []float64{29_501.5, 29_501.03}, `"$"#,##0.00`},
		{money, []float64{14.5, 15}, `"$"#,##0.00`},
		{model.ExportColumn{Type: "number"}, []float64{12, 14}, `#,##0`},
		{model.ExportColumn{Type: "currency", Format: `"$"#,##0.0,,,"B"`}, []float64{4_439_300_000, 4_439_100_000}, `"$"#,##0.0,,,"B"`},
	} {
		if got := dataLabelCode(each.column, each.values); got != each.want {
			t.Errorf("%v: %s, want %s", each.values, got, each.want)
		}
	}
	if got := dataLabelCode(share, []float64{0.125, 0.3}); !strings.HasSuffix(got, "%") {
		t.Errorf("a percentage: %s", got)
	}
}

func TestAComboChartsSeriesKeepTheirPlacesOnScreen(t *testing.T) {
	header := []model.ExportColumn{{Header: "Region"}, {Above: "2025"}, {Above: "2025"}, {Above: "2026"}, {Above: "2026"}}
	bars := []model.ExportChartSeries{{Column: 1}, {Column: 3}}
	lines := []model.ExportChartSeries{{Column: 2, Line: true}, {Column: 4, Line: true}}
	placeSeries(header, bars, lines)
	if bars[0].Place != 0 || lines[0].Place != 1 || bars[1].Place != 2 || lines[1].Place != 3 {
		t.Errorf("bars %+v, lines %+v", bars, lines)
	}
}

// Bounds a few units apart at a great size are closer than a step can be
// added to: the ticks still end.
func TestAnAxisWithBoundsTooCloseForItsSizeEnds(t *testing.T) {
	low, high := 1e17, 1e17+16
	axis := newValueScale(0, 1, true, axisKind{}).bounded(&low, &high)
	if len(axis.ticks) == 0 || len(axis.ticks) > 21 {
		t.Fatalf("ticks = %d", len(axis.ticks))
	}
}

// Colours go with names, as on screen: a series keeps its palette place when
// another is filtered out, and a new one takes the first place free.
func TestAChartsColoursGoWithItsSeriesNames(t *testing.T) {
	place := func(at int) *int { return &at }
	look := model.ChartLook{SeriesColors: []model.ChartSeriesColour{{Name: "Central", Place: place(0)}, {Name: "East", Color: "#1a73e8", Place: place(1)}, {Name: "West", Place: place(2)}}}
	got := chartColours(look, []string{"East", "West", "North"})
	want := []string{"1A73E8", hexColour(chartPaletteColours[""][2]), hexColour(chartPaletteColours[""][0])}
	for at := range want {
		if hexColour(got[at]) != want[at] {
			t.Errorf("series %d is %s, want %s", at, hexColour(got[at]), want[at])
		}
	}
	for text, want := range map[string]string{"Oct 2025 (partial) · App": "Oct 2025 · App", "Other (9,290 items)": "Other", "(blank)": "Blank", "": "Blank"} {
		if got := seriesColourName(text); got != want {
			t.Errorf("%q is remembered as %q, want %q", text, got, want)
		}
	}
	if got := rowColourName("2025-10-01", "business_date@month"); got != "Oct 2025" {
		t.Errorf("a month is named as on screen: %q", got)
	}
}

// A partial month is left out of the trendline: the file then has it as a
// line with its own values, as a spreadsheet's own counts every point.
func TestATrendlineLeavesPartialPeriodsOut(t *testing.T) {
	laid := &model.SliceExportStream{
		Header: []model.ExportColumn{{Header: "Month", Type: "date"}, {Header: "Sales", Type: "currency"}},
		Rows:   [][]any{{"2025-08-01", 10.0}, {"2025-09-01", 20.0}, {"2025-10-01", 1.0}},
		Chart: &model.ExportChart{Type: "line", CategoryField: "business_date@month", Series: []model.ExportChartSeries{{Name: "Sales", Column: 1}},
			ChartLook: model.ChartLook{Trendline: true}},
	}
	whole := chartPartOf(t, laid)
	if !strings.Contains(whole, `<c:trendline><c:name>Linear trend</c:name>`) || !strings.Contains(whole, `<c:legend>`) {
		t.Errorf("with whole periods only, a trendline of the spreadsheet's own, named in the legend: %s", whole)
	}
	laid.Chart.Partial = map[[2]int]bool{{2, 1}: true}
	chart := chartPartOf(t, laid)
	if strings.Contains(chart, "<c:trendline>") || !strings.Contains(chart, `<c:tx><c:v>Linear trend</c:v></c:tx>`) ||
		!strings.Contains(chart, `<c:ptCount val="3"/><c:pt idx="0"><c:v>10</c:v></c:pt><c:pt idx="1"><c:v>20</c:v></c:pt></c:numLit>`) || !strings.Contains(chart, `<c:legend>`) {
		t.Errorf("the trend of the two whole months: %s", chart)
	}
	if err := xml.Unmarshal([]byte(chart), new(struct{ XMLName xml.Name })); err != nil {
		t.Error(err)
	}
	plan := mailChartOf(laid)
	if plan == nil || !plan.drawsTrends() || !plan.legend() {
		t.Fatalf("the emailed picture draws and names it: %+v", plan)
	}
	if _, last, _, to, ok := trendEnds(plan.series[0].whole()); !ok || last != 1 || to != 20 {
		t.Errorf("and leaves the partial month out: %d %v", last, to)
	}
	if entries := plan.legendSeries(); entries[len(entries)-1].name != "Linear trend (partial periods left out)" {
		t.Errorf("saying so: %+v", entries)
	}
	if _, err := mailChartPNG(plan); err != nil {
		t.Error(err)
	}
	// Drawn over filled lines too, and beside a second series.
	laid.Header = append(laid.Header, model.ExportColumn{Header: "Plan", Type: "currency"})
	for at := range laid.Rows {
		laid.Rows[at] = append(laid.Rows[at], 5.0)
	}
	laid.Chart.Area, laid.Chart.Series = true, append(laid.Chart.Series, model.ExportChartSeries{Name: "Plan", Column: 2})
	chart = chartPartOf(t, laid)
	area, lines := strings.Index(chart, "<c:areaChart>"), strings.Index(chart, "<c:lineChart>")
	if area < 0 || lines < area || !strings.Contains(chart[lines:], "Sales (linear trend)") || !strings.Contains(chart[lines:], "Plan (linear trend)") {
		t.Errorf("the trends are lines over the areas: %s", chart)
	}
}

func TestThePartialCellsOfAChart(t *testing.T) {
	partial := &model.WholePeriods{Kept: []model.WholePeriod{{Column: "business_date", Period: "month", First: "2025-08-01", Last: "2025-09-30", DataFirst: "2025-08-01", DataLast: "2025-10-04"}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"business_date@month"}}, Partial: partial}
	rows := [][]any{{"2025-09-01", 1.0}, {"2025-10-01", 1.0}}
	chart := &model.ExportChart{Series: []model.ExportChartSeries{{Column: 1}}}
	none := func(int) []any { return nil }
	got, _ := partialChartCells(ticket, chart, rows, []int{0, 1}, [][]any{{"2025-09-01"}, {"2025-10-01"}}, none)
	if len(got) != 1 || !got[[2]int{1, 1}] {
		t.Errorf("October is partial: %v", got)
	}
	// Months of the year against years: only October of 2025.
	partial.Kept[0].Period = "year"
	ticket.Pivot = &model.PivotSpec{Rows: []string{"business_date@monthofyear"}, Columns: []string{"business_date@year"}}
	rows = [][]any{{10, 1.0, 2.0}, {9, 1.0, 2.0}}
	chart.Series = append(chart.Series, model.ExportChartSeries{Column: 2})
	years := func(column int) []any { return []any{[]string{"", "2024-01-01", "2025-01-01"}[column]} }
	partial.Kept[0].DataFirst = "2023-01-01"
	got, note := partialChartCells(ticket, chart, rows, []int{0, 1}, [][]any{{10}, {9}}, years)
	if len(got) != 1 || !got[[2]int{0, 2}] || note != "Partial (dashed): October 2025: Oct 1 – Oct 4, 2025 only" {
		t.Errorf("October 2025 only: %v %q", got, note)
	}
}

// Bars across the page read from the top as on screen: the category axis is
// turned round, and the values stay at the foot.
func TestBarsAcrossTheFileReadFromTheTop(t *testing.T) {
	laid := &model.SliceExportStream{
		Header: []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "App", Type: "percent"}, {Header: "Shop", Type: "number", Format: "0.0%"}},
		Rows:   [][]any{{"West", 0.4, 0.6}, {"East", 0.3, 0.7000000000000002}},
		Chart:  &model.ExportChart{Type: "horizontal_bar", Series: []model.ExportChartSeries{{Name: "App", Column: 1}, {Name: "Shop", Column: 2}}},
	}
	chart := chartPartOf(t, laid)
	for _, want := range []string{
		`<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="maxMin"/></c:scaling>`,
		`<c:crossAx val="1"/><c:crosses val="max"/>`,
		`<c:barDir val="bar"/>`,
	} {
		if !strings.Contains(chart, want) {
			t.Errorf("the chart holds %s:\n%s", want, chart)
		}
	}
	laid.Chart.Type = "stacked_bar"
	chart = chartPartOf(t, laid)
	for _, want := range []string{`<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling>`, `<c:crossAx val="1"/><c:crosses val="autoZero"/>`, `<c:numFmt formatCode="0%" sourceLinked="0"/>`} {
		if !strings.Contains(chart, want) {
			t.Errorf("shares read as percentages on their axis, %s:\n%s", want, chart)
		}
	}
	if axis, ok := mailChartOf(laid).scaleOf(false); !ok || math.Abs(axis.high-1) > 1e-9 {
		t.Errorf("and end at 100%% in the email: %+v", axis)
	}
}
