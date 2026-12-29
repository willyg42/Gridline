package server

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// workbookOf writes a laid-out pivot with its look, as a run does.
func workbookOf(t *testing.T, stream model.ExportStream, look *sheetLook) map[string]string {
	t.Helper()
	recorder := httptest.NewRecorder()
	if _, _, err := writeExport(t.Context(), recorder, stream, withLook(exportFormats["xlsx"], look), func() {}); err != nil {
		t.Fatal(err)
	}
	return sheetsOf(t, recorder.Body.Bytes())
}

// monthsByYear is a pivot of a date's months of the year by its years, for
// data from 28 October 2024 to 27 October 2025, with a line chart.
func monthsByYear(t *testing.T, chartType string) (model.ExportTicket, *model.SliceExportStream) {
	t.Helper()
	period := model.WholePeriod{Column: "day", Period: "year", First: "2025-01-01", Last: "2024-12-31", DataFirst: "2024-10-28", DataLast: "2025-10-27"}
	ticket := model.ExportTicket{Format: "xlsx", Pivot: &model.PivotSpec{Rows: []string{"day@monthofyear"}, Columns: []string{"day@year"}}, Partial: &model.WholePeriods{Kept: []model.WholePeriod{period}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0, Name: "Net sales"}}
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: chartType, Title: "Net sales by month"}
	value := model.ExportColumn{Header: "Net sales", Type: "currency"}
	months, years := model.ExportColumn{Header: "Month", Type: "number"}, model.ExportColumn{Header: "Year", Type: "date"}
	leaf := &pivotLines{columns: []model.ExportColumn{months, years, value}, lines: [][]any{
		{9, "2025-01-01", 3_000_000.0}, {10, "2024-01-01", 400_000.0}, {10, "2025-01-01", 2_700_000.0}, {11, "2024-01-01", 3_100_000.0},
	}}
	byRow := &pivotLines{columns: []model.ExportColumn{months, value}, lines: [][]any{{9, 3_000_000.0}, {10, 3_100_000.0}, {11, 3_100_000.0}}}
	byColumn := &pivotLines{columns: []model.ExportColumn{years, value}, lines: [][]any{{"2024-01-01", 3_500_000.0}, {"2025-01-01", 5_700_000.0}}}
	grand := &pivotLines{columns: []model.ExportColumn{value}, lines: [][]any{{9_200_000.0}}}
	return ticket, buildLayout(ticket, leaf, func(depth int, columns bool) *pivotLines {
		switch {
		case depth == 1 && columns:
			return leaf
		case depth == 0 && columns:
			return byColumn
		case depth == 1:
			return byRow
		}
		return grand
	}, 1)
}

// marketing (round 30): October 2024, four days of data, looked like a jump
// from $0.4T to $3T in the email's chart, the file's chart and the table.
func TestAMonthCoveredInPartIsMarkedInTheChartsAndTheTable(t *testing.T) {
	ticket, laid := monthsByYear(t, "line")
	want := []string{"October 2024: Oct 28 – Oct 31, 2024 only", "October 2025: Oct 1 – Oct 27, 2025 only"}
	if !slices.Equal(laid.PartialNotes, want) || len(laid.PartialCells) != 2 {
		t.Fatalf("the two Octobers: %q %v", laid.PartialNotes, laid.PartialCells)
	}
	text, tables := headlineParts(laid, "", "", nil)
	if !strings.Contains(text, "$400,000.00*") || strings.Contains(text, "$3,100,000.00*") || !strings.Contains(text, "* Partial: "+strings.Join(want, "; ")) {
		t.Errorf("the message marks them: %s", text)
	}
	if page := tables[len(tables)-1].page(); strings.Count(page, "font-style:italic") != 2 {
		t.Errorf("and its table: %s", page)
	}
	if laid.Chart == nil || len(laid.Chart.Partial) != 2 || laid.Chart.PartialNote != "Partial (dashed): "+strings.Join(want, "; ") {
		t.Fatalf("the chart knows them without a trendline: %+v", laid.Chart)
	}
	files := workbookOf(t, laid, sheetLookOf(ticket, laid))
	chart := files["xl/charts/chart1.xml"]
	if !strings.Contains(chart, "October 2024: Oct 28 – Oct 31, 2024 only") || !strings.Contains(chart, `<c:symbol val="circle"/>`) || !strings.Contains(chart, `<a:prstDash val="dash"/>`) {
		t.Errorf("the file's chart has dashed steps, hollow points and the note: %s", chart)
	}
	styles, sheet := files["xl/styles.xml"], files["xl/worksheets/sheet1.xml"]
	if !strings.Contains(styles, `fontId="2"`) || !strings.Contains(sheet, "<v>400000</v>") {
		t.Errorf("italics on the sheet: %s", styles)
	}
	_, bars := monthsByYear(t, "bar")
	if chart := chartPartOf(t, bars); strings.Count(chart, `<a:alpha val="40000"/>`) != 2 {
		t.Errorf("the file's bars are paler: %s", chart)
	}
}

func TestThePictureOfAChartDrawsPartialPeriodsApart(t *testing.T) {
	for _, kind := range []string{"line", "bar", "horizontal_bar", "stacked_bar"} {
		_, laid := monthsByYear(t, kind)
		marked, err := mailChartPNG(mailChartOf(laid))
		if err != nil {
			t.Fatal(err)
		}
		partial := laid.Chart.Partial
		laid.Chart.Partial = nil
		plain, err := mailChartPNG(mailChartOf(laid))
		if err != nil || slices.Equal(marked, plain) {
			t.Errorf("%s: a partial month is drawn as a whole one (%v)", kind, err)
		}
		laid.Chart.Partial = partial
		if page := chartPage("Hello.\n\nMore.", 1, []mailChartImage{{Title: "Sales", Note: mailChartOf(laid).note, PNG: marked}}, []string{"a"}, nil); !strings.Contains(page, `alt="Chart: Sales. Partial (dashed): October 2024`) {
			t.Errorf("%s: the picture's text says so: %s", kind, page)
		}
	}
}

func value(place int) *int { return &place }

func TestRulesAreWrittenAsTheSheetsOwn(t *testing.T) {
	ticket := model.ExportTicket{Format: "xlsx", Spec: model.QuerySpec{Columns: []string{"region", "day", "sales"}}, Labels: map[string]string{"region": "Region", "day": "Day", "sales": "Net sales", "pay": "Pay", "cost": "Cost"}, RestrictedColumns: []string{"pay"}}
	ticket.Rules = []model.ExportRule{
		{Column: "sales", Condition: "less_than", Value: "$5,000", Style: "light-red"},
		{Column: "sales", Condition: "between", Value: "20%", ValueTo: "0.1", Style: "green"},
		{Column: "sales", Condition: "bottom", Count: 3, Style: "red-text"},
		{Column: "sales", Condition: "color_scale", Scale: "red-green"},
		{Column: "sales", Condition: "data_bar", Bar: "blue"},
		{Column: "sales", Condition: "icon_set", Icons: "circles", Reverse: true},
		{Column: "region", Condition: "text_contains", Value: `we"st*`, Style: "yellow"},
		{Column: "region", Condition: "not_equal_to", Value: "East", Style: "yellow"},
		{Column: "day", Condition: "greater_than", Value: "2026-10-01", Style: "yellow"},
		{Column: "day", Condition: "blank", Style: "yellow"},
		{Column: "region", Condition: "greater_than", Value: "5", Style: "yellow"},
		{Column: "sales", Condition: "formula"},
		{Column: "pay", Condition: "greater_than", Value: "123456", Style: "green"},
		{Column: "cost", Condition: "less_than", Value: "654321", Style: "green"},
	}
	stream := &model.SliceExportStream{Header: []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Day", Type: "date"}, {Header: "Net sales", Type: "currency"}}, Rows: [][]any{{"West", "2026-10-02", -5.0}, {"East", "2026-10-01", 9000.0}}}
	look := sheetLookOf(ticket, stream)
	files := workbookOf(t, stream, look)
	sheet, styles := files["xl/worksheets/sheet1.xml"], files["xl/styles.xml"]
	for _, want := range []string{
		`</sheetData><conditionalFormatting sqref="C2:C3"><cfRule type="dataBar" priority="1">`,
		`<iconSet iconSet="5Quarters" reverse="1">`,
		`<cfRule type="expression" dxfId="0" priority="3" stopIfTrue="1"><formula>IF(ISNUMBER(C2),AND(C2&lt;5000),FALSE)</formula>`,
		`AND(C2&gt;=0.1,C2&lt;=0.2)`,
		`<cfRule type="top10" dxfId="2" priority="5" stopIfTrue="1" bottom="1" rank="3"/>`,
		`ISNUMBER(SEARCH(&#34;we&#34;&#34;st~*&#34;,A2))`,
		`TRIM(A2)&lt;&gt;&#34;East&#34;`,
		`IF(ISNUMBER(B2),AND(INT(B2)&gt;46296),FALSE)`,
		`<formula>LEN(TRIM(B2))=0</formula>`,
		`priority="10"><colorScale><cfvo type="min"/><cfvo type="percent" val="50"/><cfvo type="max"/><color rgb="FFF8696B"/>`,
		`<extLst><ext xmlns:x14=`, `<xm:sqref>C2:C3</xm:sqref>`,
	} {
		if !strings.Contains(sheet, want) {
			t.Errorf("the sheet lacks %s", want)
		}
	}
	if t.Failed() {
		t.Log(sheet[strings.Index(sheet, "</sheetData>"):])
	}
	if !strings.Contains(styles, `<dxfs count="4"><dxf><font><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/>`) || !strings.Contains(styles, `<dxf><font><color rgb="FFC00000"/></font></dxf>`) {
		t.Errorf("their styles: %s", styles)
	}
	record := fmt.Sprint(look.lines("xlsx"))
	for _, want := range []string{"Net sales less than $5,000 (light red fill)", "a formula rule on Net sales", "Region greater than 5 (yellow fill), as its column holds text", "a rule on Pay, which is restricted", "a rule on Cost, which is not in the file"} {
		if !strings.Contains(record, want) {
			t.Errorf("the record lacks %q: %s", want, record)
		}
	}
	// What a rule on a column kept back compares with could tell of its values.
	for name, body := range files {
		if strings.Contains(body+record, "123456") || strings.Contains(body+record, "654321") {
			t.Errorf("%s tells what a restricted or hidden column is compared with", name)
		}
	}
	ticket.Format = "csv"
	if text := fmt.Sprint(sheetLookOf(ticket, nil).lines("csv")); !strings.Contains(text, "Conditional formatting left out") || !strings.Contains(text, "values only") || strings.Contains(text, "123456") {
		t.Errorf("a file of values says it has none: %s", text)
	}
}

func TestARuleOnARestrictedColumnTellsNothingInADownload(t *testing.T) {
	handler := identityApp().routes()
	rules := `"conditionalFormats":[{"column":"target_sales","condition":"greater_than","value":"987654","style":"green"},{"column":"region","condition":"equal_to","value":"West","style":"yellow"}],"fileName"`
	for _, format := range []string{"xlsx", "csv"} {
		code, created, text := createExport(handler, "ana", strings.Replace(restrictedBody(format, leakyColumns), `"fileName"`, rules, 1))
		if code != http.StatusCreated || strings.Contains(text, "987654") {
			t.Fatalf("%d %s", code, text)
		}
		data := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "").Body
		if format == "csv" {
			if !strings.Contains(text, "a rule on Target sales, which is restricted") {
				t.Errorf("the record offered beside it: %s", text)
			}
			continue
		}
		for name, body := range sheetsOf(t, data.Bytes()) {
			if strings.Contains(body, "987654") {
				t.Errorf("%s has what the restricted column is compared with", name)
			}
			if name == "xl/worksheets/sheet1.xml" && !strings.Contains(body, `TRIM(A2)=&#34;West&#34;`) {
				t.Errorf("the other rule is written: %s", body)
			}
		}
	}
	for _, bad := range []string{`[{"column":"region","condition":"sql","style":"yellow"}]`, `[{"column":"region","condition":"equal_to","value":"x","style":"pink"}]`} {
		if code, _, _ := createExport(handler, "ana", strings.Replace(restrictedBody("xlsx", leakyColumns), `"fileName"`, `"conditionalFormats":`+bad+`,"fileName"`, 1)); code != http.StatusBadRequest {
			t.Errorf("%s: %d", bad, code)
		}
	}
}

func TestAPivotsRulesColourItsInnerCellsInTheFileAndTheMessage(t *testing.T) {
	weeks := []any{"2026-09-28", "2026-10-05"}
	laid := weeksAcross("business_date@week", weeks, nil)
	ticket := model.ExportTicket{Format: "xlsx", Pivot: &model.PivotSpec{Rows: []string{"region"}, Columns: []string{"business_date@week"}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0, Name: "Net sales"}, {Measure: 0, Name: "Var %", Kind: "percentDiffFromValue", Flag: &model.PivotExportFlag{}}}
	ticket.Rules = []model.ExportRule{
		{Measure: value(0), Column: "Net sales", Condition: "color_scale", Scale: "red-green"},
		{Measure: value(1), Column: "Var %", Condition: "less_than", Value: "0%", Style: "light-red"},
		{Measure: value(1), Column: "Var %", Condition: "icon_set", Icons: "arrows"},
		{Column: "Moving average", Condition: "top", Count: 3, Style: "green"},
	}
	look := sheetLookOf(ticket, laid)
	if want := []cellBlock{{1, 1, 0, 2}, {4, 4, 0, 2}}; len(look.rules) != 3 || !slices.Equal(look.rules[0].blocks, want) || !slices.Equal(look.rules[1].blocks, []cellBlock{{2, 2, 0, 2}, {5, 5, 0, 2}}) {
		t.Fatalf("the regions' cells under each week, not the totals: %+v", look.rules)
	}
	sheet := workbookOf(t, laid, look)["xl/worksheets/sheet1.xml"]
	if !strings.Contains(sheet, `<conditionalFormatting sqref="C3:C5 F3:F5">`) {
		t.Errorf("one rule over both weeks: %s", sheet)
	}
	// supply (round 30): the region names scrolled away.
	if !strings.Contains(sheet, `<pane xSplit="1" ySplit="2" topLeftCell="B3" activePane="bottomRight" state="frozen"/>`) {
		t.Errorf("the row labels stay in view: %.600s", sheet)
	}
	look.colourKept(laid)
	text, tables := headlineParts(laid, "", "", look)
	page := tables[len(tables)-1].page()
	for _, want := range []string{"background-color:#ffc7ce;color:#9c0006", `aria-label="Down arrow"`, "background-color:#f8696b;color:#", "Colors: Color scale on Net sales; Var % less than 0% (light red fill); Icons on Var %", "Not colored here or in the file: a rule on Moving average, which the file does not write as it is shown"} {
		if !strings.Contains(page, want) {
			t.Errorf("the table lacks %q: %s", want, page)
		}
	}
	if !strings.Contains(text, "Var % ▼ -3.0% F") {
		t.Errorf("the plain text keeps the icons: %s", text)
	}
}

func TestTextReadsOnEveryFill(t *testing.T) {
	fills := []string{""}
	for _, style := range model.RuleStyles {
		if style.Fill != "" {
			fills = append(fills, style.Fill)
		}
	}
	for _, stops := range model.RuleScales {
		for at := range 11 {
			fills = append(fills, scaleColour(stops, float64(at), []float64{0, 10}))
		}
	}
	texts := []string{""}
	for _, icons := range model.RuleIcons {
		texts = append(texts, icons[0].Colour, icons[1].Colour, icons[2].Colour)
	}
	for _, fill := range fills {
		for _, text := range texts {
			if ratio := contrast(readableText(text, fill), firstNonEmpty(fill, "ffffff")); ratio < 4.5 {
				t.Errorf("%q on %q reads at %.2f", text, fill, ratio)
			}
		}
	}
}

func TestLargeMoneyHasNoCentsAsInThePivot(t *testing.T) {
	leaf := &pivotLines{columns: []model.ExportColumn{{Header: "Region"}, {Type: "currency"}, {Type: "currency"}, {Type: "currency", Format: `"$"0.0`}}, lines: [][]any{{"West", 2_500_000.5, 10.5, 5e6}, {"East", nil, 0.0, 5e6}}}
	columns := withWholeMoney(leaf, 1, nil)
	if columns[0].Format != wholeMoneyCode || columns[1].Format != "" || columns[2].Format != `"$"0.0` || leaf.columns[1].Format != "" {
		t.Errorf("only the amounts all of a million or more: %+v", columns)
	}
	columns = withWholeMoney(leaf, 1, []model.PivotExportValue{{Measure: 0}, {Measure: 0, Kind: "diffFromValue", CompareTo: 1}, {Measure: 1}})
	if columns[1].Format != wholeMoneyCode {
		t.Errorf("a difference reads as its value: %+v", columns)
	}
}

// supply (round 30): the table was wider than the message.
func TestAWideTableLeavesColumnsToTheFile(t *testing.T) {
	money := model.ExportColumn{Header: "Sum of Net sales", Type: "currency"}
	columns := &model.ExportKeptColumns{Shown: 4, Of: 4, Name: "weeks", Latest: true, Total: true, Headings: []string{"Week 1", "Week 2", "Week 3", "Week 4", "Total"}}
	row := model.ExportKeptRow{Label: "West"}
	for _, under := range columns.Headings {
		for _, name := range []string{"Sum of Net sales", "Target"} {
			money.Header = name
			row.Items = append(row.Items, model.ExportHeadline{Under: under, Column: money, Value: 123_456_789_012})
		}
	}
	laid := &model.SliceExportStream{Kept: []model.ExportKeptRow{row}, KeptBy: "Region", KeptColumns: columns}
	text, tables := headlineParts(laid, "", "", nil)
	table := tables[0]
	if table.wide() > widestMailTable || strings.Contains(text, "Week 1") || !strings.Contains(text, "Week 4") || !strings.Contains(text, "Total") || !strings.Contains(text, "is in the file") && !strings.Contains(text, "are in the file") {
		t.Errorf("%d pixels: %s", table.wide(), text)
	}
	if columns.Shown != 4 || len(laid.Kept[0].Items) != 10 {
		t.Error("the pivot itself is untouched")
	}
}

func TestRowsAreCountedInTheSameWordsEverywhere(t *testing.T) {
	for want, got := range map[string]string{
		"6 rows and a total line":                 rowsText(6, 1, 0),
		"10 rows, an Other line and a total line": rowsText(10, 2, 1),
		"10 rows and an Other line":               rowsText(10, 1, 1),
		"6 rows, 3 Other lines and 4 total lines": rowsText(6, 7, 3),
		"1 row and 3 total lines":                 rowsText(1, 3, 0),
		"2 rows":                                  rowsText(2, 0, 0),
	} {
		if got != want {
			t.Errorf("%q, want %q", got, want)
		}
	}
	laid := &model.SliceExportStream{DataRows: 6}
	if written := recordLine(finishRecord(model.ExportTicket{}, nil, laid, 7, nil, at("2026-12-27 07:00")), "Rows written"); written != "6 rows and a total line" {
		t.Errorf("the file's record: %q", written)
	}
	if written := recordLine(finishRecord(model.ExportTicket{}, nil, &model.SliceExportStream{}, 7, nil, at("2026-12-27 07:00")), "Rows written"); written != "7" {
		t.Errorf("a view's rows: %q", written)
	}
}

func recordLine(lines [][2]string, item string) string {
	for _, line := range lines {
		if line[0] == item {
			return line[1]
		}
	}
	return ""
}

// marketing (round 30): the email of a Top 10 + Other pivot left out Other.
func TestAMessageListsTheOtherLine(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Net sales", Type: "currency"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"East", 90.0}, {"North", 100.0}, {"West", 110.0}}}
	grand := &pivotLines{columns: columns[1:], lines: [][]any{{300.0}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}}
	ticket.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 0, Direction: "desc", Limit: 2}
	ticket.PivotOptions.Layout.Other = true
	laid := buildLayout(ticket, leaf, func(depth int, _ bool) *pivotLines {
		if depth == 1 {
			return leaf
		}
		return grand
	}, 1)
	text, tables := headlineParts(laid, "", "", nil)
	if !strings.Contains(text, "\nThe 2 rows the pivot shows and the Other line\n  West: Net sales $110.00\n  North: Net sales $100.00\n  Other (1 item): Net sales $90.00\n") || len(tables[len(tables)-1].Rows) != 3 {
		t.Errorf("Other comes last, and is not counted as a row: %s", text)
	}
	summary := runSummary(scheduleRun{Outcome: "Written", Rows: int64(len(laid.Rows)), Headlines: []sheetHeadline{{laid: laid}}}, "S", "Demo")
	if !strings.Contains(summary, "2 rows, an Other line and a total line from S") {
		t.Errorf("nor a total line: %s", summary)
	}
}
