package server

import (
	"context"
	"math"
	"net/http"
	"strconv"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

func drain(t *testing.T, stream model.ExportStream) [][]any {
	t.Helper()
	defer stream.Close()
	var rows [][]any
	for {
		row, ok, err := stream.Next()
		if err != nil {
			t.Fatal(err)
		}
		if !ok {
			return rows
		}
		rows = append(rows, append([]any(nil), row...))
	}
}

func TestAPivotExportLeavesOutThePartialPeriodsTheDataHasWhenItIsWritten(t *testing.T) {
	app := identityApp()
	spec := model.PivotSpec{Source: demoSource, Rows: []string{"business_date@week"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 500}
	if err := model.ValidatePivotSpec(&spec); err != nil {
		t.Fatal(err)
	}
	ticket := model.ExportTicket{Pivot: &spec, RowLimit: 1000}
	all, notes, err := app.openTicketStream(context.Background(), demo.Provider{}, ticket)
	// The record names the partial weeks kept: this file cannot mark them.
	if err != nil || len(notes) != 1 || notes[0][0] != partialPeriodsItem || !strings.HasPrefix(notes[0][1], partialUnmarked+"weeks before ") {
		t.Fatalf("%v %v", err, notes)
	}
	every := drain(t, all)

	ticket.PivotOptions.WholePeriods = true
	whole, notes, err := app.openTicketStream(context.Background(), demo.Provider{}, ticket)
	if err != nil {
		t.Fatal(err)
	}
	kept := drain(t, whole)
	periods, err := wholePeriodsOf(context.Background(), demo.Provider{}, spec, 0)
	if err != nil || len(periods.Kept) != 1 {
		t.Fatalf("the whole weeks of the data: %#v %v", periods, err)
	}
	first, last := periods.Kept[0].First, periods.Kept[0].Last
	for _, row := range kept {
		week := strings.TrimSpace(csvValue(row[0]))[:10]
		if week < first || week > last {
			t.Fatalf("week %s is outside the whole weeks %s to %s", week, first, last)
		}
	}
	if len(kept) >= len(every) || len(kept) == 0 {
		t.Fatalf("the partial weeks at the ends are left out: %d of %d lines", len(kept), len(every))
	}
	if len(notes) != 1 || notes[0][0] != "Partial periods" || notes[0][1] != "left out: only whole weeks are included, "+wholeSpanText(periods.Kept[0]) {
		t.Fatalf("the record says what was kept: %v", notes)
	}
	if spec.PivotFilters != nil || len(ticket.Pivot.Filters) != len(spec.Filters) {
		t.Fatal("the ticket's own pivot is left as it was, so each run works the periods out again")
	}

}

func TestAPivotExportWritesValuesShownAgainstAnotherValueOfTheLine(t *testing.T) {
	handler := identityApp().routes()
	pivot := `"pivot":{"source":"` + demoSource + `","rows":["status"],"columns":[],"measures":[{"function":"count"},{"function":"sum","column":"net_sales"}],"limit":500}`
	download := func(options string) []string {
		t.Helper()
		code, created, text := createExport(handler, "ana", `{"fileName":"Shown",`+pivot+options+`}`)
		if code != http.StatusCreated {
			t.Fatalf("create: %d %s", code, text)
		}
		recorder := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
		lines := strings.Split(strings.TrimSpace(strings.TrimPrefix(recorder.Body.String(), "\xef\xbb\xbf")), "\r\n")
		if len(lines) < 2 {
			t.Fatalf("no lines: %q", recorder.Body.String())
		}
		return lines[1:]
	}
	plain := download("")
	// The count less the sales, and the sales as a share of the count: each
	// from the values as they came, not from the other's shown value.
	shown := download(`,"pivotOptions":{"values":[{"measure":0,"kind":"diffFromValue","compareTo":1},{"measure":1,"kind":"percentOfValue","compareTo":0},{"measure":1,"name":"Sales"}]}`)
	if len(shown) != len(plain) {
		t.Fatalf("%d lines, want %d", len(shown), len(plain))
	}
	for index, line := range shown {
		raw := strings.Split(plain[index], ",")
		got := strings.Split(line, ",")
		count, _ := strconv.ParseFloat(raw[1], 64)
		sales, _ := strconv.ParseFloat(raw[2], 64)
		difference, _ := strconv.ParseFloat(got[1], 64)
		share, _ := strconv.ParseFloat(got[2], 64)
		if got[0] != raw[0] || difference != fifteenDigits(count-sales) || share != fifteenDigits(sales/count) || got[3] != raw[2] {
			t.Fatalf("shown %q from %q", line, plain[index])
		}
	}
	code, created, _ := createExport(handler, "ana", `{"fileName":"Shown",`+pivot+`,"pivotOptions":{"values":[{"measure":1,"name":"Sales"},{"measure":1,"name":"Attainment","kind":"percentOfValue","compareTo":0}]}}`)
	if code != http.StatusCreated {
		t.Fatalf("create: %d", code)
	}
	recorder := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
	if header, _, _ := strings.Cut(strings.TrimPrefix(recorder.Body.String(), "\xef\xbb\xbf"), "\r\n"); header != "Status,Sales,Attainment" {
		t.Fatalf("the value columns as the pivot shows them, one summary twice: %q", header)
	}
	for _, bad := range []string{
		`,"pivotOptions":{"values":[{"measure":0,"kind":"runningTotal","compareTo":1}]}`,
		`,"pivotOptions":{"values":[{"measure":0,"kind":"diffFromValue","compareTo":0}]}`,
		`,"pivotOptions":{"values":[{"measure":2}]}`,
	} {
		if code, _, _ := createExport(handler, "ana", `{`+pivot+bad+`}`); code != http.StatusBadRequest {
			t.Fatalf("%s must be refused: %d", bad, code)
		}
	}
}

func TestExportNumbersAreWrittenToFifteenSignificantDigits(t *testing.T) {
	if got := csvValue(0.1 + 0.2); got != "0.3" {
		t.Fatalf("0.1 + 0.2 = %s", got)
	}
	if got := csvValue(1234567.891234567891); got != "1234567.89123457" {
		t.Fatalf("a long average = %s", got)
	}
	if got := numberText(int64(9007199254740993), 9007199254740993, 'f'); got != "9007199254740993" {
		t.Fatalf("a whole number stays exact: %s", got)
	}
	if got := numberText(2.0/3.0, 2.0/3.0, 'g'); got != "0.666666666666667" {
		t.Fatalf("two thirds in Excel = %s", got)
	}
	if got := numberText(521447326478.9, 521447326478.9, 'g'); got != "521447326478.9" {
		t.Fatalf("a large amount in Excel is written without an exponent: %s", got)
	}
	if got := numberText(1e-9, 1e-9, 'g'); got != "1e-09" {
		t.Fatalf("a tiny number keeps its exponent: %s", got)
	}
}

func TestMoneyKeepsOnlyThePlacesAFloatHolds(t *testing.T) {
	for _, tc := range []struct{ in, want float64 }{
		{521447326478.8989, 521447326478.90},
		{-399297614.599976, -399297614.6},
		{0.012345, 0.0123},
		{6137763755186.4, 6137763755186.4},
		{12.3456789, 12.3457},
	} {
		if got := roundMoney(tc.in); got != tc.want {
			t.Errorf("roundMoney(%v) = %v, want %v", tc.in, got, tc.want)
		}
	}
}

func TestAnExportRecordSaysWhichValueColumnsItWrites(t *testing.T) {
	got := valueColumnsText([]model.PivotExportValue{{Measure: 0, Name: "Sales"}, {Measure: 0, Name: "Attainment", Kind: "percentOfValue", CompareTo: 1}, {Measure: 0, Kind: "diffFromValue", CompareTo: 1}}, nil)
	want := "Sales: value 1; Attainment: value 1 as % of value 2; value 1 as difference from value 2 (a percentage is written as a fraction: 0.925 is 92.5%)"
	if got != want {
		t.Fatalf("%q", got)
	}
	if valueColumnsText([]model.PivotExportValue{{Measure: 0, Kind: "diffFromValue", CompareTo: 1}}, nil) != "value 1 as difference from value 2" {
		t.Fatal("a difference is not a fraction")
	}
	mix := valueColumnsText([]model.PivotExportValue{{Measure: 0, Name: "Pay mix", Kind: "percentOfRow"}}, []string{"sum of Share of dept"})
	if mix != "Pay mix: sum of Share of dept as % of row total (a percentage is written as a fraction: 0.925 is 92.5%)" {
		t.Errorf("a share says which total it is a share of: %q", mix)
	}
	wow := valueColumnsText([]model.PivotExportValue{{Measure: 0, Name: "Revenue"}, {Measure: 0, Name: "WoW", Kind: "percentDiffFromPreviousRow"}}, []string{"sum of Net sales"})
	if !strings.Contains(wow, "WoW: sum of Net sales as % difference from the row before") || !strings.Contains(wow, "written as a fraction") {
		t.Errorf("a week-over-week value says what it is shown against: %q", wow)
	}
	flags := flagsText([]model.PivotExportValue{{Measure: 0, Name: "WoW", Kind: "percentDiffFromPreviousRow", Flag: &model.PivotExportFlag{Direction: "higher"}}}, []string{"sum of Net sales"})
	if !strings.Contains(flags, "WoW better/worse: better where it is above the row before") {
		t.Errorf("its better/worse compare with the period before, not itself: %q", flags)
	}
	if valueColumnsText(nil, nil) != "" {
		t.Fatal("summaries written as they are need no line")
	}
}

func TestAPivotExportJoinsTheComparedTablesValuesByTheFieldsBothHave(t *testing.T) {
	handler := identityApp().routes()
	pivot := `"pivot":{"source":"` + demoSource + `","rows":["region"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":500}`
	compare := `"compare":{"source":"DEMO.PUBLIC.SALES_TARGETS","rows":["region"],"columns":[],"measures":[{"function":"sum","column":"target_sales"}],"limit":500}`
	values := `"values":[{"measure":0,"name":"Sales"},{"measure":1,"name":"Target"},{"measure":0,"name":"Attainment","kind":"percentOfValue","compareTo":1}]`
	code, created, text := createExport(handler, "ana", `{"fileName":"Attainment",`+pivot+`,"pivotOptions":{`+compare+`,`+values+`}}`)
	if code != http.StatusCreated {
		t.Fatalf("create: %d %s", code, text)
	}
	recorder := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
	lines := strings.Split(strings.TrimSpace(strings.TrimPrefix(recorder.Body.String(), "\xef\xbb\xbf")), "\r\n")
	if lines[0] != "Region,Sales,Target,Attainment" {
		t.Fatalf("header = %q", lines[0])
	}
	if len(lines) < 3 {
		t.Fatalf("a line per region: %q", lines)
	}
	for _, line := range lines[1:] {
		fields := strings.Split(line, ",")
		sales, _ := strconv.ParseFloat(fields[1], 64)
		target, err := strconv.ParseFloat(fields[2], 64)
		if err != nil || target <= 0 {
			t.Fatalf("each region has its target: %q", line)
		}
		share, _ := strconv.ParseFloat(fields[3], 64)
		if math.Abs(share-sales/target) > 1e-12 || share < 0.5 || share > 1.5 {
			t.Fatalf("attainment is sales over target: %q", line)
		}
	}
	// An Excel file's record says which query read the compared table.
	code, created, text = createExport(handler, "ana", `{"fileName":"Attainment","format":"xlsx",`+pivot+`,"pivotOptions":{`+compare+`,`+values+`}}`)
	if code != http.StatusCreated {
		t.Fatalf("create xlsx: %d %s", code, text)
	}
	workbook := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
	record := recordMap(sheetsOf(t, workbook.Body.Bytes())["xl/worksheets/sheet2.xml"])
	if !strings.Contains(record["Compared table"], "warehouse query ID ") {
		t.Errorf("the compared table's query is named: %q", record["Compared table"])
	}
	for _, bad := range []string{
		`"compare":{"source":"DEMO.PUBLIC.SALES_TARGETS","rows":[],"columns":["month@month"],"measures":[{"function":"sum","column":"target_sales"}],"limit":500}`,
		`"compare":{"source":"DEMO.PUBLIC.SALES_TARGETS","rows":["region"],"columns":[],"measures":[{"function":"sum","column":"target_sales"}],"limit":500},"values":[{"measure":2}]`,
	} {
		if code, _, _ := createExport(handler, "ana", `{`+pivot+`,"pivotOptions":{`+bad+`}}`); code != http.StatusBadRequest {
			t.Fatalf("%s must be refused: %d", bad, code)
		}
	}
}

func TestAComparedTableOnlyCombinationFollowsAsALineOfItsOwn(t *testing.T) {
	main := &model.SliceExportStream{Header: []model.ExportColumn{{Header: "Region"}, {Header: "Sales", Type: "number"}}, Rows: [][]any{{"East", 10.0}, {"West", 20.0}}}
	cells := &comparedCells{columns: []model.ExportColumn{{Header: "Target", Type: "number"}}, fields: 1, lines: [][]any{{"West", 25.0}, {"North", 5.0}}, byFields: map[string]int{"West": 0, "North": 1}, used: make([]bool, 2)}
	stream, err := withComparedCells(main, cells, 1, 0, false)
	if err != nil {
		t.Fatal(err)
	}
	got := drain(t, stream)
	want := [][]any{{"East", 10.0, nil}, {"West", 20.0, 25.0}, {"North", nil, 5.0}}
	if len(got) != len(want) {
		t.Fatalf("lines = %v", got)
	}
	for index := range want {
		for column := range want[index] {
			if got[index][column] != want[index][column] {
				t.Fatalf("line %d = %v, want %v", index, got[index], want[index])
			}
		}
	}
	if headers := stream.Columns(); len(headers) != 3 || headers[2].Header != "Target" {
		t.Fatalf("columns = %v", headers)
	}
	pivot := model.PivotSpec{Rows: []string{"region"}, Columns: []string{"business_date@month"}}
	compare := model.PivotSpec{Rows: []string{"region"}, Columns: []string{"month@month"}}
	moved := comparedFilters(pivot, compare, []model.Filter{{Column: "business_date", Operator: "between", Value: "2025-11-01", ValueTo: "2026-09-30"}})
	if len(moved) != 1 || moved[0].Column != "month" {
		t.Fatalf("the whole months move to the compared table's date: %#v", moved)
	}
}

func TestAnExcelPivotHasThePivotsFlagsBesideItsAttainment(t *testing.T) {
	handler := identityApp().routes()
	pivot := `"pivot":{"source":"` + demoSource + `","rows":["region","business_date@month"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":500}`
	compare := `"compare":{"source":"DEMO.PUBLIC.SALES_TARGETS","rows":["region","month@month"],"columns":[],"measures":[{"function":"sum","column":"target_sales"}],"limit":500}`
	values := `"values":[{"measure":0,"name":"Sales"},{"measure":0,"name":"Attainment","kind":"percentOfValue","compareTo":1,"code":"0.0%","flag":{"direction":"higher","tolerance":1,"zero":0.0005}}]`
	code, created, text := createExport(handler, "ana", `{"fileName":"Attainment","format":"xlsx",`+pivot+`,"pivotOptions":{`+compare+`,`+values+`}}`)
	if code != http.StatusCreated {
		t.Fatalf("create: %d %s", code, text)
	}
	recorder := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
	parts := sheetsOf(t, recorder.Body.Bytes())
	sheet := parts["xl/worksheets/sheet1.xml"]
	if !strings.Contains(sheet, ">Attainment better/worse<") {
		t.Fatalf("the flag column follows Attainment: %.600s", sheet)
	}
	marks := strings.Count(sheet, `<t xml:space="preserve">worse</t>`) + strings.Count(sheet, `<t xml:space="preserve">better</t>`)
	if marks == 0 {
		t.Errorf("whole months against their targets are marked: %.2000s", sheet)
	}
	if !strings.Contains(parts["xl/worksheets/sheet2.xml"], "Partial periods") {
		t.Errorf("the record names the partial months")
	}
}

func TestTheRecordNamesValuesSortAndFlagsAsTheGridDoes(t *testing.T) {
	named := []string{"sum of Net sales", "sum of Target sales from SALES_TARGETS"}
	values := []model.PivotExportValue{{Measure: 0, Name: "Sales"}, {Measure: 0, Name: "Attainment", Kind: "percentOfValue", CompareTo: 1, Flag: &model.PivotExportFlag{Direction: "higher", Tolerance: 1}}}
	if got := valueColumnsText(values, named); !strings.Contains(got, "Attainment: sum of Net sales as % of sum of Target sales from SALES_TARGETS") {
		t.Errorf("value columns are named: %q", got)
	}
	if got := valueColumnsText([]model.PivotExportValue{{Measure: 0, Name: "Sum of Net sales"}}, named); got != "Sum of Net sales: as read" {
		t.Errorf("a value named as it is read is named once: %q", got)
	}
	options := model.PivotExportOptions{Values: values, Layout: model.PivotExportLayout{Order: &model.PivotExportOrder{Value: 1, Direction: "desc", Column: []any{"2025-12-01"}}}}
	if got := sortedByText(options, named, map[string]string{"region": "Region"}, []string{"region", "restaurant"}, []string{"business_date@month"}, ""); got != "Attainment under Dec 2025, largest first, within each group" {
		t.Errorf("sorted by: %q", got)
	}
	if got := sortedByText(options, named, nil, []string{"region"}, nil, ""); !strings.HasSuffix(got, ", largest first") {
		t.Errorf("one field has no groups: %q", got)
	}
	// supply (round 29): a pivot sorted as one list said "within each group".
	flat := options
	flat.Layout = model.PivotExportLayout{Flat: true, HideSubtotals: true, Order: &model.PivotExportOrder{Value: 1, Direction: "asc"}}
	if got := sortedByText(flat, named, nil, []string{"region", "business_date@week"}, nil, ""); got != "Attainment in total, smallest first, as one list across all groups" {
		t.Errorf("one list: %q", got)
	}
	if got := sortedByText(model.PivotExportOptions{Layout: model.PivotExportLayout{LabelOrder: "desc"}}, named, map[string]string{"region": "Region", "business_date": "Business date"}, []string{"region", "business_date@month"}, nil, ""); got != "Region, then Business date (month), Z to A" {
		t.Errorf("sorted by labels: %q", got)
	}
	flags := flagsText(values, named)
	if !strings.Contains(flags, "Attainment better/worse: better where it is above sum of Target sales from SALES_TARGETS by more than ±1% (the on-plan band), worse where below") || !strings.Contains(flags, "partial period") || !strings.Contains(flags, "rounds to nothing") {
		t.Errorf("flags: %q", flags)
	}
	unbanded := []model.PivotExportValue{{Measure: 0, Name: "Attainment", Kind: "percentOfValue", CompareTo: 1, Flag: &model.PivotExportFlag{Direction: "higher"}}}
	if got := flagsText(unbanded, named); !strings.Contains(got, "SALES_TARGETS (no on-plan band), worse") {
		t.Errorf("a value with no band says so: %q", got)
	}
	if flagsText([]model.PivotExportValue{{Measure: 0}}, named) != "" {
		t.Error("no flagged value, no line")
	}
}

// hr (round 21): a CSV of a share-of-total pivot wrote the share column
// blank. One line per cell now divides by the totals it reads first, so each
// share adds up to 100% over what it is a share of.
func TestACSVPivotWritesItsShares(t *testing.T) {
	handler := identityApp().routes()
	values := `,"pivotOptions":{"values":[{"measure":0,"name":"Sales"},{"measure":0,"kind":"percentOfGrand","name":"Of all"},{"measure":0,"kind":"percentOfRow","name":"Of region"},{"measure":0,"kind":"percentOfColumn","name":"Of status"}]}`
	download := func(columns string) [][]string {
		t.Helper()
		pivot := `"pivot":{"source":"` + demoSource + `","rows":["region"],"columns":` + columns + `,"measures":[{"function":"sum","column":"net_sales"}],"limit":500}`
		code, created, text := createExport(handler, "ana", `{"fileName":"Shares",`+pivot+values+`}`)
		if code != http.StatusCreated {
			t.Fatalf("create: %d %s", code, text)
		}
		body := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "").Body.String()
		var lines [][]string
		for _, line := range strings.Split(strings.TrimSpace(strings.TrimPrefix(body, "\xef\xbb\xbf")), "\r\n")[1:] {
			if !strings.HasPrefix(line, "#") && line != "" {
				lines = append(lines, strings.Split(line, ","))
			}
		}
		if len(lines) < 2 {
			t.Fatalf("no lines: %q", body)
		}
		return lines
	}
	number := func(text string) float64 {
		value, err := strconv.ParseFloat(text, 64)
		if err != nil {
			t.Fatalf("a share is written: %q", text)
		}
		return value
	}
	near := func(got float64) bool { return math.Abs(got-1) < 1e-9 }
	// Region by Status: the shares of all, of each region and of each status.
	all, regions, statuses := 0.0, map[string]float64{}, map[string]float64{}
	for _, line := range download(`["status"]`) {
		all += number(line[3])
		regions[line[0]] += number(line[4])
		statuses[line[1]] += number(line[5])
	}
	if !near(all) {
		t.Errorf("the shares of all add up to %v", all)
	}
	for name, sum := range regions {
		if !near(sum) {
			t.Errorf("%s's shares of its region add up to %v", name, sum)
		}
	}
	for name, sum := range statuses {
		if !near(sum) {
			t.Errorf("%s's shares of its status add up to %v", name, sum)
		}
	}
	// By Region alone: each region is all of its row, and a share of all.
	all = 0
	for _, line := range download(`[]`) {
		all += number(line[2])
		if !near(number(line[3])) {
			t.Errorf("%s is all of its row: %v", line[0], line[3])
		}
	}
	if !near(all) {
		t.Errorf("the regions' shares add up to %v", all)
	}
}

// first-time (round 25): an Excel file of a Top 5 restaurants pivot named its
// Other row "Other"; the pivot shows how many restaurants it holds.
func TestAnExcelPivotNamesItsOtherRowWithTheRestaurantsLeftOut(t *testing.T) {
	app := identityApp()
	spec := model.PivotSpec{Source: demoSource, Rows: []string{"restaurant"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 500, RowRule: &model.PivotRowRule{MeasureIndex: 0, Direction: "desc", Limit: 5}}
	if err := model.ValidatePivotSpec(&spec); err != nil {
		t.Fatal(err)
	}
	ticket := model.ExportTicket{Pivot: &spec, RowLimit: 1000}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}}
	ticket.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 0, Direction: "desc"}
	ticket.PivotOptions.Layout.Other = true
	shown, err := app.pivotFromAggregates(context.Background(), spec)
	if err != nil || shown.OtherGroups == nil || *shown.OtherGroups < 1 {
		t.Fatalf("the pivot counts the restaurants left out: %v %v", shown.OtherGroups, err)
	}
	stream, _, err := app.openExportStream(context.Background(), demo.Provider{}, ticket, "xlsx")
	if err != nil {
		t.Fatal(err)
	}
	rows := drain(t, stream)
	if len(rows) != 7 || rows[5][0] != otherName(int(*shown.OtherGroups)) {
		t.Fatalf("five restaurants, Other (%d items), then the total: %v", *shown.OtherGroups, rows)
	}
	// first-time (round 26): with its value renamed (Revenue) and a share
	// beside it, the file said "Other" again: the renamed stream lost the count.
	ticket.MeasureNames = []string{"Revenue"}
	ticket.PivotOptions.Values = append(ticket.PivotOptions.Values, model.PivotExportValue{Measure: 0, Name: "Share", Kind: "percentOfGrand"})
	stream, _, err = app.openExportStream(context.Background(), demo.Provider{}, ticket, "xlsx")
	if err != nil {
		t.Fatal(err)
	}
	rows = drain(t, stream)
	if len(rows) != 7 || rows[5][0] != otherName(int(*shown.OtherGroups)) {
		t.Fatalf("renamed, the Other row still says how many it holds: %v", rows)
	}
}
