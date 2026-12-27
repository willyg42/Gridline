package server

import (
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
			if want, got := token(fmt.Sprintf("--%s-%d", prefix, at+1)), hexColour(chartColour(model.ChartLook{Palette: palette}, at)); got != want {
				t.Errorf("%s %d is %s, on screen %s", prefix, at+1, got, want)
			}
		}
	}
	if len(chartPaletteColours) != len(model.ChartPalettes)+1 || hexColour(chartOtherColour) != token("--series-other") {
		t.Error("every palette, and the neutral")
	}
	look := model.ChartLook{Palette: "cool", SeriesColors: []string{"", "red", "grey"}}
	if chartColour(look, 0) != chartPaletteColours["cool"][0] || chartColour(look, 1) != chartPaletteColours[""][7] || chartColour(look, 2) != chartOtherColour || chartColour(look, 8) != chartOtherColour {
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
	if _, _, err := writeExport(t.Context(), recorder, laid, exportFormats["xlsx"], func() {}); err != nil {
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
			ChartLook: model.ChartLook{Palette: "cool", SeriesColors: []string{"", "red"}, RightTitle: "Average check", RightMin: &low, RightMax: &high, Trendline: true}},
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
