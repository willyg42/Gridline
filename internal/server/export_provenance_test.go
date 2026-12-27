package server

import (
	"bytes"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/apache/arrow-go/v18/parquet/file"
	"github.com/willyg42/gridline/internal/model"
)

const provenanceBody = `{"source":"` + demoSource + `","fileName":"Sales","format":"FORMAT","columns":["order_id","region","__calculated__x"],"search":"","sort":"region","direction":"desc","filters":[{"column":"region","operator":"equals","value":"West"},{"column":"net_sales","operator":"greater_than","value":"1"}],"calculatedColumns":[{"key":"__calculated__x","name":"Double","expression":"=[net_sales]*2","type":"number"}]%s}`

func downloadExport(t *testing.T, format, extra string) (exportResponse, []byte) {
	t.Helper()
	handler := identityApp().routes()
	body := strings.Replace(strings.Replace(provenanceBody, "FORMAT", format, 1), "%s", extra, 1)
	code, created, text := createExport(handler, "ana", body)
	if code != http.StatusCreated {
		t.Fatalf("%d %s", code, text)
	}
	recorder := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
	if recorder.Code != http.StatusOK {
		t.Fatalf("download %d", recorder.Code)
	}
	return created, recorder.Body.Bytes()
}

func recordMap(sheet string) map[string]string {
	// Reads the Provenance sheet's two inline-text columns back into a map.
	out := map[string]string{}
	rows := strings.Split(sheet, "<row>")
	for _, row := range rows[1:] {
		cells := strings.Split(row, "<t xml:space=\"preserve\">")
		if len(cells) < 3 {
			continue
		}
		key := cells[1][:strings.Index(cells[1], "</t>")]
		value := cells[2][:strings.Index(cells[2], "</t>")]
		out[key] = value
	}
	return out
}

func TestAnExcelExportCarriesItsProvenance(t *testing.T) {
	created, data := downloadExport(t, "xlsx", "")
	parts := sheetsOf(t, data)
	if !strings.Contains(parts["xl/workbook.xml"], `name="Provenance"`) {
		t.Fatal("the workbook must have a Provenance sheet")
	}
	record := recordMap(parts["xl/worksheets/sheet2.xml"])
	for item, want := range map[string]string{
		"Exported by": "ana", "File type": "xlsx", "Source": demoSource, "Kind": "Rows",
		"Warehouse user": "DEMO_USER", "Warehouse role": "DEMO_ANALYST",
		"Filter 1": "Region equals West", "Filter 2": "Net sales is greater than 1",
		"Sort": "Region desc", "Columns": "Order ID, Region", "Calculated column Double": "=[net_sales]*2",
		"All matching rows included": "stopped at the row limit", "Search": "none",
		"Warehouse": "DEMO_WH (X-Small)", "Estimated credits": "including writing the file",
	} {
		if got := record[item]; !strings.Contains(got, want) {
			t.Errorf("%s = %q; want it to contain %q", item, got, want)
		}
	}
	if record["Rows written"] == "" || record["Rows written"] == "0" {
		t.Errorf("rows written = %q", record["Rows written"])
	}
	if !strings.Contains(record["Table read as of"], "not pinned") || record["Exported at (UTC)"] == "" {
		t.Errorf("time lines: %v", record)
	}
	if len(created.Record) == 0 {
		t.Error("the create response carries the record for the browser's note")
	}
	for item, value := range record {
		if strings.Contains(strings.ToLower(item+value), "password") || strings.Contains(strings.ToLower(item+value), "private key") {
			t.Errorf("the record must hold no secrets: %s = %s", item, value)
		}
	}
}

func TestProvenanceIsTheLastSheetAfterEdits(t *testing.T) {
	_, data := downloadExport(t, "xlsx", `,"edits":[{"worksheet":"S","row":"2","column":"region","kind":"value","typed":"North"}]`)
	parts := sheetsOf(t, data)
	if !strings.Contains(parts["xl/worksheets/sheet2.xml"], "North") {
		t.Error("the Edits sheet stays second")
	}
	if record := recordMap(parts["xl/worksheets/sheet3.xml"]); record["Exported by"] != "ana" || !strings.Contains(record["Typed cells not in the data"], "1") {
		t.Errorf("the Provenance sheet is third: %v", record)
	}
	book := parts["xl/workbook.xml"]
	if strings.Index(book, `name="Edits"`) > strings.Index(book, `name="Provenance"`) || strings.Index(book, `name="Export"`) > strings.Index(book, `name="Edits"`) {
		t.Errorf("sheet order: %s", book)
	}
}

func TestAParquetExportCarriesItsProvenanceAsFileMetadata(t *testing.T) {
	_, data := downloadExport(t, "parquet", "")
	reader, err := file.NewParquetReader(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	metadata := reader.MetaData().KeyValueMetadata()
	found := map[string]string{}
	for _, entry := range metadata {
		found[entry.GetKey()] = entry.GetValue()
	}
	for key, want := range map[string]string{"gridline.exported_by": "ana", "gridline.source": demoSource, "gridline.filter_1": "Region equals West"} {
		if !strings.Contains(found[key], want) {
			t.Errorf("%s = %q; want %q", key, found[key], want)
		}
	}
	if found["gridline.rows_written"] == "" {
		t.Error("rows written must be recorded")
	}
}

func TestDelimitedExportsStayPlainButTheResponseHasTheRecord(t *testing.T) {
	for _, format := range []string{"csv", "tsv", "jsonl"} {
		created, data := downloadExport(t, format, "")
		if strings.Contains(strings.ToLower(string(data)), "provenance") || strings.Contains(string(data), "Exported by") {
			t.Errorf("%s must stay plain data", format)
		}
		if len(created.Record) < 5 {
			t.Errorf("%s: the response should carry the record, got %d lines", format, len(created.Record))
		}
	}
}

func TestAPivotExportRecordNamesItsMeasuresAndFilters(t *testing.T) {
	handler := identityApp().routes()
	body := `{"fileName":"P","format":"xlsx","pivot":{"source":"` + demoSource + `","search":"","filters":[{"column":"status","operator":"equals","value":"On plan"}],"rows":["region"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":500},"measureNames":["Revenue"]}`
	code, _, text := createExport(handler, "ana", body)
	if code != http.StatusCreated {
		t.Fatalf("%d %s", code, text)
	}
	var id exportResponse
	_, id, _ = createExport(handler, "ana", body)
	recorder := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+id.ID+"/download", "")
	record := recordMap(sheetsOf(t, recorder.Body.Bytes())["xl/worksheets/sheet2.xml"])
	if record["Kind"] != "Pivot table" || record["Pivot rows"] != "Region" || !strings.Contains(record["Pivot values"], "sum of Net sales (headed Revenue)") || record["Filter 1"] != "Status equals On plan" {
		t.Errorf("pivot record: %v", record)
	}
}

// The record names fields as the grid does; one whose label is not known
// keeps its key.
func TestTheRecordNamesFieldsAsTheGridDoes(t *testing.T) {
	labels := map[string]string{"business_date": "Business date", "labor_pct": "Labor %"}
	for key, want := range map[string]string{"business_date@month": "Business date (month)", "labor_pct": "Labor %", "mystery": "mystery", "GRIDLINE_ROWS": "Rows"} {
		if got := fieldName(labels, key); got != want {
			t.Errorf("%s is named %q, want %q", key, got, want)
		}
	}
}

func TestAnExcelExportsSheetIsNamedAsItsTab(t *testing.T) {
	_, data := downloadExport(t, "xlsx", `,"sheet":"West: Q4 / review"`)
	if book := sheetsOf(t, data)["xl/workbook.xml"]; !strings.Contains(book, `<sheet name="West Q4 review" sheetId="1"`) {
		t.Errorf("the data sheet takes the tab's name, made safe: %s", book)
	}
	_, data = downloadExport(t, "xlsx", `,"sheet":"Edits","edits":[{"worksheet":"S","row":"2","column":"region","kind":"value","typed":"North"}]`)
	if book := sheetsOf(t, data)["xl/workbook.xml"]; !strings.Contains(book, `<sheet name="Edits (2)" sheetId="1"`) {
		t.Errorf("a tab named Edits does not clash with the Edits sheet: %s", book)
	}
	_, data = downloadExport(t, "xlsx", "")
	if book := sheetsOf(t, data)["xl/workbook.xml"]; !strings.Contains(book, `<sheet name="Export" sheetId="1"`) {
		t.Errorf("no tab name keeps Export: %s", book)
	}
}

// Every value a pivot file writes is named in the record, numbered as the
// Value columns line counts them: the compared table's too.
func TestTheRecordNamesEveryPivotValueNumbered(t *testing.T) {
	ticket := model.ExportTicket{
		Pivot:         &model.PivotSpec{Source: demoSource, Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}},
		Labels:        map[string]string{"net_sales": "Net sales", "region": "Region"},
		PivotOptions:  model.PivotExportOptions{Compare: &model.PivotSpec{Source: "DEMO.PUBLIC.SALES_TARGETS", Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "target_sales"}}}},
		CompareLabels: map[string]string{"target_sales": "Target sales"},
	}
	values := ""
	for _, line := range exportRecordLines(ticket, "ana", "", exportFormats["xlsx"], time.Now()) {
		if line[0] == "Pivot values" {
			values = line[1]
		}
	}
	if values != "1. sum of Net sales, 2. sum of Target sales from SALES_TARGETS" {
		t.Errorf("pivot values = %q", values)
	}
	ticket.PivotOptions.Compare = nil
	for _, line := range exportRecordLines(ticket, "ana", "", exportFormats["xlsx"], time.Now()) {
		if line[0] == "Pivot values" && line[1] != "sum of Net sales" {
			t.Errorf("a single value is not numbered: %q", line[1])
		}
	}
}

// The record the browser is given at once names fields as the file does.
func TestTheRecordGivenAtOnceNamesFieldsAsTheFileDoes(t *testing.T) {
	handler := identityApp().routes()
	body := `{"fileName":"P","format":"csv","pivot":{"source":"` + demoSource + `","search":"","filters":[],"rows":["region"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":500}}`
	code, created, text := createExport(handler, "ana", body)
	if code != http.StatusCreated {
		t.Fatalf("%d %s", code, text)
	}
	for _, line := range created.Record {
		if line.Item == "Pivot values" && line.Value != "sum of Net sales" {
			t.Errorf("pivot values = %q", line.Value)
		}
		if line.Item == "Pivot rows" && line.Value != "Region" {
			t.Errorf("pivot rows = %q", line.Value)
		}
	}
}

func TestTheCreditEstimateFollowsTheSizeAndTheTime(t *testing.T) {
	compute := &model.ExportCompute{Warehouse: "WH", Size: "Medium", CreditsPerHour: 4}
	lines := computeLines(compute, 90*time.Second)
	if len(lines) != 2 || lines[0][1] != "WH (Medium)" || !strings.Contains(lines[1][1], "at most 0.100 credits for 1 min 30 s") {
		t.Fatalf("lines = %v", lines)
	}
	if got := computeLines(&model.ExportCompute{Warehouse: "WH"}, time.Second); len(got) != 1 {
		t.Fatalf("an unknown size names the warehouse only: %v", got)
	}
	if computeLines(nil, time.Second) != nil {
		t.Fatal("no warehouse, no lines")
	}
}

// hr (round 21): a pay band built from restricted pay printed its formula,
// cut-offs and all, in the file's record. Marked by the browser, it is named
// without it.
func TestARecordLeavesOutAFormulaBuiltFromARestrictedColumn(t *testing.T) {
	handler := identityApp().routes()
	body := strings.Replace(strings.Replace(provenanceBody, "FORMAT", "xlsx", 1), "%s", "", 1)
	body = strings.Replace(body, `"name":"Double",`, `"name":"Double","formulaLeftOut":true,`, 1)
	if !strings.Contains(body, `"formulaLeftOut":true`) {
		t.Fatalf("the test body changed: %s", body)
	}
	code, created, text := createExport(handler, "ana", body)
	if code != http.StatusCreated {
		t.Fatalf("%d %s", code, text)
	}
	data := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "").Body.Bytes()
	record := recordMap(sheetsOf(t, data)["xl/worksheets/sheet2.xml"])
	if got := record["Calculated column Double"]; got != "Formula left out: built from a restricted column" {
		t.Errorf("named, without its formula: %q", got)
	}
	for item, value := range record {
		if strings.Contains(value, "net_sales]*2") {
			t.Errorf("%s still shows the formula: %q", item, value)
		}
	}
}

func TestTheRecordNamesTheTableColumnBehindEachField(t *testing.T) {
	labels := map[string]string{"NET_SALES": "Net sales", "BUSINESS_DATE": "Business date", "pay_band": "Pay band"}
	types := map[string]string{"NET_SALES": "NUMBER(18,2)", "BUSINESS_DATE": "DATE"}
	got := sourceColumnsText(labels, types, []string{"BUSINESS_DATE@month", "NET_SALES", "pay_band", "NET_SALES"})
	if got != "Business date: BUSINESS_DATE, DATE; Net sales: NET_SALES, NUMBER(18,2)" {
		t.Fatalf("source columns = %q", got)
	}
	if sourceColumnsText(labels, nil, []string{"NET_SALES"}) != "" {
		t.Fatal("no types, no line")
	}
}

func TestSnowflakeTypesReadAsDeclared(t *testing.T) {
	// The Snowflake package names them; here only the record's use is checked.
	if got := sourceColumnsText(nil, map[string]string{"REGION": "VARCHAR(32)"}, []string{"REGION"}); got != "REGION: REGION, VARCHAR(32)" {
		t.Fatalf("a field with no label keeps its key: %q", got)
	}
}

func TestFiltersAreNamedAsThePanelNamesThem(t *testing.T) {
	lines := searchAndFilterLines(map[string]string{"region": "Region", "business_date": "Business date"}, restrictions{}, "", nil, []model.Filter{
		{Column: "region", Operator: "in_list", Values: []string{"West", "East"}},
		{Column: "business_date", Operator: "last_n_days", Value: "30"},
		{Column: "region", Operator: "starts_with", Value: "W"},
		{Column: "business_date", Operator: "last_n_months", Value: "2"},
	})
	want := []string{"Region is one of West | East", "Business date is in the last 30 days", "Region starts with W", "Business date is in the last 2 whole months"}
	for index, text := range want {
		if lines[index+1][1] != text {
			t.Errorf("filter %d: %q, want %q", index+1, lines[index+1][1], text)
		}
	}
}

func TestTheRecordSaysTheSheetsNotesAreLeftOut(t *testing.T) {
	_, data := downloadExport(t, "xlsx", `,"notesLeftOut":2`)
	parts := sheetsOf(t, data)
	if record := recordMap(parts["xl/worksheets/sheet2.xml"]); !strings.Contains(record["Cell notes not in the file"], "2, kept in the workbook") {
		t.Errorf("the record names the notes left out: %v", record)
	}
}

// steward (round 23): a file's recipient could not tell that typed values
// on the sheet were not in it.
func TestTheRecordSaysTheSheetsTypedValuesAreLeftOut(t *testing.T) {
	_, data := downloadExport(t, "xlsx", `,"typedLeftOut":3`)
	record := recordMap(sheetsOf(t, data)["xl/worksheets/sheet2.xml"])
	if !strings.Contains(record["Typed values not in the file"], "3, kept in the workbook: the file has the values from Snowflake") {
		t.Errorf("the record names the typed values left out: %v", record)
	}
}

// steward (round 24): a pivot's record listed the columns it groups and adds
// up but not the one it filters on, and never said restricted columns were
// left out.
func TestTheRecordNamesAPivotsFilterColumnAndRestrictedColumnsLeftOut(t *testing.T) {
	ticket := model.ExportTicket{
		Pivot:             &model.PivotSpec{Source: demoSource, Rows: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}},
		Labels:            map[string]string{"net_sales": "Net sales", "region": "Region", "status": "Status"},
		SourceTypes:       map[string]string{"net_sales": "NUMBER", "region": "TEXT", "status": "TEXT"},
		RestrictedLeftOut: 2,
	}
	lines := map[string]string{}
	for _, line := range exportRecordLines(ticket, "ana", "", exportFormats["xlsx"], time.Now()) {
		lines[line[0]] = line[1]
	}
	if !strings.Contains(lines["Source columns"], "Region: region, TEXT") {
		t.Errorf("source columns = %q", lines["Source columns"])
	}
	// Counted without their keys, the file cannot be checked for them.
	if lines["Restricted columns left out"] != "" || !strings.HasPrefix(lines["Restricted columns not checked"], "2, ") {
		t.Errorf("restricted lines = %q, %q", lines["Restricted columns left out"], lines["Restricted columns not checked"])
	}
	// steward (round 25): the record counted them without naming them.
	ticket.Labels["pay"], ticket.Labels["bonus"] = "Pay", "Bonus"
	for _, test := range []struct {
		keys []string
		want string
	}{
		{[]string{"pay", "bonus"}, "2: Pay, Bonus"},
		{[]string{"pay", "gone"}, "2: Pay and 1 more"},
		// The pivot is filtered by Region: that one is not left out.
		{[]string{"pay", "bonus", "region"}, "2: Pay, Bonus"},
	} {
		ticket.RestrictedColumns = test.keys
		lines = map[string]string{}
		for _, line := range exportRecordLines(ticket, "ana", "", exportFormats["xlsx"], time.Now()) {
			lines[line[0]] = line[1]
		}
		if want := test.want + ", restricted in the workbook: the file does not have their values"; lines["Restricted columns left out"] != want {
			t.Errorf("%v: restricted line = %q, want %q", test.keys, lines["Restricted columns left out"], want)
		}
	}
	ticket.RestrictedColumns = nil
	ticket.RestrictedLeftOut = 0
	for _, line := range exportRecordLines(ticket, "ana", "", exportFormats["xlsx"], time.Now()) {
		if line[0] == "Restricted columns left out" {
			t.Error("no line when none is restricted")
		}
	}
}

func TestAScheduledMessageNamesTheRestrictedColumnsLeftOut(t *testing.T) {
	for _, test := range []struct {
		run  scheduleRun
		want string
	}{
		{scheduleRun{}, ""},
		{scheduleRun{Restricted: []sheetRestricted{{Left: []string{"Pay", "Bonus"}}}}, "Left out: Pay, Bonus (restricted).\n"},
		{scheduleRun{Restricted: []sheetRestricted{{Left: []string{"Pay"}, Unnamed: 1}}}, "Left out: Pay and 1 more (restricted).\n"},
		{scheduleRun{Restricted: []sheetRestricted{{Unnamed: 1}}}, "Left out: 1 restricted column.\n"},
		{scheduleRun{Restricted: []sheetRestricted{{Unnamed: 3}}}, "Left out: 3 restricted columns.\n"},
		{scheduleRun{Restricted: []sheetRestricted{{Unchecked: 1}}}, "Not checked: 1 restricted column, saved without a name.\n"},
		{scheduleRun{Restricted: []sheetRestricted{{Left: []string{"Pay\r\nBcc: x"}}}}, "Left out: Pay Bcc: x (restricted).\n"},
		// A long list is not cut short: the last column would go unsaid.
		{scheduleRun{Restricted: []sheetRestricted{{Uses: strings.Repeat("Pay (shown as Sum of Pay), ", 9) + "Bonus"}}}, "Uses restricted columns: " + strings.Repeat("Pay (shown as Sum of Pay), ", 9) + "Bonus.\n"},
		// A pack says it once where its sheets agree, else sheet by sheet.
		{scheduleRun{Restricted: []sheetRestricted{{Sheet: "A", Left: []string{"Pay"}}, {Sheet: "B", Left: []string{"Pay"}}}}, "Left out: Pay (restricted).\n"},
		{scheduleRun{Restricted: []sheetRestricted{{Sheet: "A", Left: []string{"Pay"}}, {Sheet: "B", Uses: "Pay (shown as Sum of Pay)"}}}, "A: left out: Pay (restricted).\nB: uses restricted columns: Pay (shown as Sum of Pay).\n"},
	} {
		if got := leftOutText(test.run); got != test.want {
			t.Errorf("leftOutText(%+v) = %q, want %q", test.run, got, test.want)
		}
	}
	if got := restrictedKeys([]string{" pay ", "pay", "", "bonus"}); strings.Join(got, ",") != "pay,bonus" {
		t.Errorf("restrictedKeys = %v", got)
	}
}
