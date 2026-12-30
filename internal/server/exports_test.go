package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"encoding/xml"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/apache/arrow-go/v18/parquet/file"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

type fakeExport struct {
	columns   []model.ExportColumn
	rows      [][]any
	failAt    int
	index     int
	truncated bool
}

func (f *fakeExport) Columns() []model.ExportColumn { return f.columns }

func (f *fakeExport) Next() ([]any, bool, error) {
	if f.failAt > 0 && f.index == f.failAt {
		return nil, false, errors.New("boom")
	}
	if f.index >= len(f.rows) {
		return nil, false, nil
	}
	f.index++
	return f.rows[f.index-1], true, nil
}

func (f *fakeExport) Truncated() bool { return f.truncated }

func (f *fakeExport) QueryID() string { return "q" }

func (f *fakeExport) Close() error { return nil }

func TestExportCSVQuotingBOMAndLineEndings(t *testing.T) {
	stream := &fakeExport{
		columns: []model.ExportColumn{{Header: "name", Type: "text"}, {Header: "amount", Type: "number"}, {Header: "note", Type: "text"}},
		rows:    [][]any{{"Café, \"Bar\"", -12.5, "line1\nline2"}, {"=SUM(A1)", int64(7), nil}},
	}
	recorder := httptest.NewRecorder()
	rows, truncated, err := writeExport(context.Background(), recorder, stream, exportFormats["csv"], func() {})
	if err != nil || rows != 2 || truncated {
		t.Fatalf("rows=%d truncated=%v err=%v", rows, truncated, err)
	}
	body := recorder.Body.String()
	if !strings.HasPrefix(body, "\xef\xbb\xbf") || !strings.Contains(body, "\r\n") {
		t.Fatalf("expected a byte-order mark and CRLF line endings: %q", body)
	}
	records, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(body, "\xef\xbb\xbf"))).ReadAll()
	if err != nil || len(records) != 3 {
		t.Fatalf("not valid CSV: %v %q", err, body)
	}
	if records[1][0] != "Café, \"Bar\"" || records[1][1] != "-12.5" || records[1][2] != "line1\nline2" {
		t.Errorf("values changed: %v", records[1])
	}
	if records[2][0] != "'=SUM(A1)" || records[2][1] != "7" || records[2][2] != "" {
		t.Errorf("formula text must be neutralized and numbers left alone: %v", records[2])
	}
}

func TestNeutralizeCSV(t *testing.T) {
	cases := []struct{ in, kind, want string }{
		{"=1+1", "text", "'=1+1"}, {"+x", "status", "'+x"}, {"-x", "", "'-x"}, {"@a", "text", "'@a"},
		{"\tx", "text", "'\tx"}, {"-5", "number", "-5"}, {"-2020-01-01", "date", "-2020-01-01"}, {"plain", "text", "plain"}, {"", "text", ""},
	}
	for _, c := range cases {
		if got := neutralizeCSV(c.in, c.kind); got != c.want {
			t.Errorf("neutralizeCSV(%q,%q)=%q want %q", c.in, c.kind, got, c.want)
		}
	}
}

func TestExportCSVReportsStreamFailure(t *testing.T) {
	stream := &fakeExport{columns: []model.ExportColumn{{Header: "a", Type: "text"}}, rows: [][]any{{"1"}, {"2"}, {"3"}}, failAt: 2}
	_, _, err := writeExport(context.Background(), httptest.NewRecorder(), stream, exportFormats["csv"], func() {})
	if err == nil {
		t.Fatal("a failed stream must not look like a complete file")
	}
}

func TestExportTicketsAreSingleUseOwnedAndExpire(t *testing.T) {
	store := newExportStore()
	now := time.Now()
	store.now = func() time.Time { return now }
	id, _, err := store.create(context.Background(), model.ExportTicket{Owner: "ana", Spec: model.QuerySpec{Source: "s"}, FileName: "f.csv"}, exportFormats["csv"])
	if err != nil {
		t.Fatal(err)
	}
	if _, _, ok, _ := store.take(context.Background(), id, "ben"); ok {
		t.Fatal("another person must not use the ticket")
	}
	if _, _, ok, _ := store.take(context.Background(), id, "ana"); !ok {
		t.Fatal("the owner should use the ticket")
	}
	if _, _, ok, _ := store.take(context.Background(), id, "ana"); ok {
		t.Fatal("a ticket works once")
	}
	id, _, _ = store.create(context.Background(), model.ExportTicket{Owner: "ana", FileName: "f.csv"}, exportFormats["csv"])
	now = now.Add(exportTicketTTL + time.Second)
	if _, _, ok, _ := store.take(context.Background(), id, "ana"); ok {
		t.Fatal("an expired ticket must not work")
	}
}

func TestExportGateLimitsPerPersonAndOverall(t *testing.T) {
	store := newExportStore()
	release, ok := store.acquire("ana")
	if !ok {
		t.Fatal("first export should run")
	}
	if _, ok := store.acquire("ana"); ok {
		t.Fatal("one export per person")
	}
	release()
	release()
	if _, ok := store.acquire("ana"); !ok {
		t.Fatal("the slot should be free after release")
	}
	for _, who := range []string{"b", "c", "d"} {
		if _, ok := store.acquire(who); !ok {
			t.Fatalf("%s should run", who)
		}
	}
	if _, ok := store.acquire("e"); ok {
		t.Fatal("the overall cap should hold")
	}
}

func TestExportFileNameIsSafe(t *testing.T) {
	for in, want := range map[string]string{"": "export.csv", "Q3 Sales!": "Q3-Sales.csv", "../../etc/passwd": "etc-passwd.csv", "a\"b\r\nc": "a-b-c.csv"} {
		if got := exportFileName(in, exportFormats["csv"]); got != want {
			t.Errorf("%q -> %q want %q", in, got, want)
		}
	}
}

func createExport(handler http.Handler, person, body string) (int, exportResponse, string) {
	recorder := do(handler, person, http.MethodPost, "/api/v1/exports", body)
	var response exportResponse
	_ = json.Unmarshal(recorder.Body.Bytes(), &response)
	return recorder.Code, response, recorder.Body.String()
}

func TestExportEndToEndOnDemoData(t *testing.T) {
	handler := identityApp().routes()
	filters := []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}
	var want int
	for index := int64(0); index < demo.RowCount && want < demo.ExportCap; index++ {
		if demo.RowMatchesFilters(demo.Row(index), filters) {
			want++
		}
	}
	code, created, text := createExport(handler, "ana", `{"source":"`+demoSource+`","fileName":"West sales","filters":[{"column":"region","operator":"equals","value":"West"}],"columns":["order_id","region"]}`)
	if code != http.StatusCreated || created.ID == "" || created.FileName != "West-sales.csv" {
		t.Fatalf("create: %d %s", code, text)
	}
	if other := do(handler, "ben", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", ""); other.Code != http.StatusGone {
		t.Fatalf("another person must not download: %d", other.Code)
	}
	recorder := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
	if recorder.Code != http.StatusOK || !strings.HasPrefix(recorder.Header().Get("Content-Type"), "text/csv") ||
		!strings.Contains(recorder.Header().Get("Content-Disposition"), `filename="West-sales.csv"`) {
		t.Fatalf("download: %d %v", recorder.Code, recorder.Header())
	}
	records, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(recorder.Body.String(), "\xef\xbb\xbf"))).ReadAll()
	if err != nil || len(records) != want+1 || len(records[0]) != 2 || records[0][0] != "Order ID" {
		t.Fatalf("expected %d rows of 2 columns, got %d (%v)", want, len(records)-1, err)
	}
	for _, record := range records[1:] {
		if record[1] != "West" {
			t.Fatalf("a row escaped the filter: %v", record)
		}
	}
	if again := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", ""); again.Code != http.StatusGone {
		t.Fatalf("a ticket must be single use: %d", again.Code)
	}
}

func TestPivotExportStreamsEveryCellWithItsRanking(t *testing.T) {
	handler := identityApp().routes()
	download := func(rowRule string) [][]string {
		t.Helper()
		body := `{"fileName":"Pivot","format":"csv","pivot":{"source":"` + demoSource + `","rows":["status"],"columns":["region"],"measures":[{"function":"count"},{"function":"sum","column":"net_sales"}],` + rowRule + `"limit":500}}`
		code, created, text := createExport(handler, "ana", body)
		if code != http.StatusCreated || created.FileName != "Pivot.csv" {
			t.Fatalf("create: %d %s", code, text)
		}
		recorder := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
		if recorder.Code != http.StatusOK {
			t.Fatalf("download: %d %s", recorder.Code, recorder.Body.String())
		}
		records, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(recorder.Body.String(), "\xef\xbb\xbf"))).ReadAll()
		if err != nil {
			t.Fatal(err)
		}
		return records
	}
	// In the demo each status appears in two regions: six cells.
	all := download("")
	if strings.Join(all[0], "|") != "Status|Region|Count of Rows|Sum of Net sales" || len(all) != 7 {
		t.Fatalf("expected a header and six cells, got %v", all)
	}
	total := 0
	for _, record := range all[1:] {
		count, err := strconv.Atoi(record[2])
		if err != nil || record[0] == "" || record[1] == "" {
			t.Fatalf("a cell is incomplete: %v", record)
		}
		total += count
	}
	if total != int(demo.RowCount) && total != 100000 {
		t.Fatalf("the cells should add up to every demo row, got %d", total)
	}
	// The pivot's ranking applies: the top two statuses keep their two regions each.
	ranked := download(`"rowRule":{"measureIndex":1,"direction":"desc","limit":2},`)
	statuses := map[string]bool{}
	for _, record := range ranked[1:] {
		statuses[record[0]] = true
	}
	if len(ranked) != 5 || len(statuses) != 2 {
		t.Fatalf("expected two statuses with two regions each, got %v", ranked)
	}
	if code, _, text := createExport(handler, "ana", `{"pivot":{"source":"`+demoSource+`","rows":[],"columns":[],"measures":[{"function":"count"}]}}`); code != http.StatusBadRequest {
		t.Fatalf("a pivot with no fields must be refused: %d %s", code, text)
	}
}

func TestPivotExportUsesCustomValueNamesAsHeaders(t *testing.T) {
	handler := identityApp().routes()
	pivot := `"pivot":{"source":"` + demoSource + `","rows":["status"],"columns":[],"measures":[{"function":"count"},{"function":"sum","column":"net_sales"}],"limit":500}`
	code, created, text := createExport(handler, "ana", `{"fileName":"Named",`+pivot+`,"measureNames":[""," Revenue "]}`)
	if code != http.StatusCreated {
		t.Fatalf("create: %d %s", code, text)
	}
	recorder := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
	header, _, _ := strings.Cut(strings.TrimPrefix(recorder.Body.String(), "\xef\xbb\xbf"), "\r\n")
	if header != "Status,Count of Rows,Revenue" {
		t.Fatalf("a named value takes its name, an unnamed one keeps its own: %q", header)
	}
	if code, _, _ := createExport(handler, "ana", `{`+pivot+`,"measureNames":["a","b","c"]}`); code != http.StatusBadRequest {
		t.Fatalf("more names than values must be refused: %d", code)
	}
	if code, _, _ := createExport(handler, "ana", `{`+pivot+`,"measureNames":["`+strings.Repeat("x", 81)+`"]}`); code != http.StatusBadRequest {
		t.Fatalf("a name over 80 characters must be refused: %d", code)
	}
}

func TestExportRejectsBadDefinitionsBeforeDownload(t *testing.T) {
	handler := identityApp().routes()
	for _, body := range []string{
		`{"source":"` + demoSource + `","filters":[{"column":"nope","operator":"equals","value":"x"}]}`,
		`{"source":"` + demoSource + `","columns":["nope"]}`,
		`not json`,
	} {
		if code, _, text := createExport(handler, "ana", body); code == http.StatusCreated {
			t.Errorf("accepted %s: %s", body, text)
		}
	}
	if recorder := do(handler, "ana", http.MethodGet, "/api/v1/exports/unknown/download", ""); recorder.Code != http.StatusGone {
		t.Errorf("unknown ticket: %d", recorder.Code)
	}
}

func TestExportDownloadAbortsWhenTheStreamFails(t *testing.T) {
	// A failed stream ends the connection instead of finishing a short file.
	defer func() {
		if recover() != http.ErrAbortHandler {
			t.Fatal("expected the handler to abort the response")
		}
	}()
	app := identityApp()
	app.provider = failingExporter{}
	handler := app.routes()
	code, created, text := createExport(handler, "ana", `{"source":"x"}`)
	if code != http.StatusCreated {
		t.Fatalf("create: %d %s", code, text)
	}
	do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
}

type failingExporter struct{ demo.Provider }

func (failingExporter) ValidateExport(context.Context, model.QuerySpec) error { return nil }

func (failingExporter) OpenExport(context.Context, model.QuerySpec, int64) (model.ExportStream, error) {
	return &fakeExport{columns: []model.ExportColumn{{Header: "a", Type: "text"}}, rows: [][]any{{"1"}, {"2"}}, failAt: 1}, nil
}

func formatSample() *fakeExport {
	return &fakeExport{
		columns: []model.ExportColumn{{Header: "name", Type: "text"}, {Header: "amount", Type: "number"}, {Header: "day", Type: "date"}},
		rows:    [][]any{{"Café \"A\", <b>", 12.5, "2024-01-02"}, {"=1+1", "9007199254740993", nil}, {nil, nil, "2024-01-03"}},
	}
}

func exportBytes(t *testing.T, format string) []byte {
	t.Helper()
	recorder := httptest.NewRecorder()
	rows, _, err := writeExport(context.Background(), recorder, formatSample(), exportFormats[format], func() {})
	if err != nil || rows != 3 {
		t.Fatalf("%s: rows=%d err=%v", format, rows, err)
	}
	return recorder.Body.Bytes()
}

func TestExportTSVUsesTabs(t *testing.T) {
	records, err := func() ([][]string, error) {
		r := csv.NewReader(strings.NewReader(strings.TrimPrefix(string(exportBytes(t, "tsv")), "\xef\xbb\xbf")))
		r.Comma = '\t'
		return r.ReadAll()
	}()
	if err != nil || len(records) != 4 || records[1][0] != "Café \"A\", <b>" || records[1][1] != "12.5" {
		t.Fatalf("%v %v", err, records)
	}
}

func TestExportJSONLinesKeepsTypes(t *testing.T) {
	lines := strings.Split(strings.TrimSpace(string(exportBytes(t, "jsonl"))), "\n")
	if len(lines) != 3 {
		t.Fatalf("lines: %v", lines)
	}
	var first, second, third map[string]any
	for line, target := range map[int]*map[string]any{0: &first, 1: &second, 2: &third} {
		decoder := json.NewDecoder(strings.NewReader(lines[line]))
		decoder.UseNumber()
		if err := decoder.Decode(target); err != nil {
			t.Fatalf("line %d is not JSON: %v: %s", line, err, lines[line])
		}
	}
	if first["amount"].(json.Number).String() != "12.5" || first["name"] != "Café \"A\", <b>" {
		t.Errorf("first: %v", first)
	}
	// A number the warehouse sent as text keeps every digit, and a formula is plain text.
	if second["amount"].(json.Number).String() != "9007199254740993" || second["name"] != "=1+1" || second["day"] != nil {
		t.Errorf("second: %v", second)
	}
	if third["name"] != nil || third["amount"] != nil {
		t.Errorf("third: %v", third)
	}
}

func TestExportParquetReadsBack(t *testing.T) {
	data := exportBytes(t, "parquet")
	reader, err := file.NewParquetReader(bytes.NewReader(data))
	if err != nil {
		t.Fatalf("not a Parquet file: %v", err)
	}
	defer reader.Close()
	if reader.NumRows() != 3 || reader.MetaData().Schema.NumColumns() != 3 {
		t.Fatalf("rows=%d columns=%d", reader.NumRows(), reader.MetaData().Schema.NumColumns())
	}
	column, err := reader.RowGroup(0).Column(1)
	if err != nil {
		t.Fatal(err)
	}
	values := make([]float64, 3)
	defs := make([]int16, 3)
	_, read, err := column.(*file.Float64ColumnChunkReader).ReadBatch(3, values, defs, nil)
	if err != nil || read != 2 || values[0] != 12.5 || defs[0] != 1 || defs[2] != 0 {
		t.Fatalf("amount column: read=%d values=%v defs=%v err=%v", read, values, defs, err)
	}
}

func TestExportParquetSpansRowGroups(t *testing.T) {
	stream := &fakeExport{columns: []model.ExportColumn{{Header: "n", Type: "number"}, {Header: "s", Type: "text"}}}
	for i := 0; i < parquetRowGroupRows+5; i++ {
		stream.rows = append(stream.rows, []any{int64(i), "x"})
	}
	recorder := httptest.NewRecorder()
	if _, _, err := writeExport(context.Background(), recorder, stream, exportFormats["parquet"], func() {}); err != nil {
		t.Fatal(err)
	}
	reader, err := file.NewParquetReader(bytes.NewReader(recorder.Body.Bytes()))
	if err != nil || reader.NumRows() != int64(parquetRowGroupRows+5) || reader.NumRowGroups() != 2 {
		t.Fatalf("expected two row groups: %v", err)
	}
}

func TestExportExcelWorkbookIsWellFormed(t *testing.T) {
	data := exportBytes(t, "xlsx")
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("not a zip: %v", err)
	}
	var sheet string
	for _, entry := range archive.File {
		handle, err := entry.Open()
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(handle)
		handle.Close()
		if err := xml.NewDecoder(bytes.NewReader(body)).Decode(new(struct{ XMLName xml.Name })); err != nil {
			t.Errorf("%s is not well-formed XML: %v", entry.Name, err)
		}
		if entry.Name == "xl/worksheets/sheet1.xml" {
			sheet = string(body)
		}
	}
	for _, want := range []string{"Café &#34;A&#34;, &lt;b&gt;", "<v>12.5</v>", "=1+1", `t="inlineStr"`} {
		if !strings.Contains(sheet, want) {
			t.Errorf("sheet is missing %q", want)
		}
	}
	if strings.Contains(sheet, "<f>") {
		t.Error("no cell may hold a formula")
	}
}

func TestExportFormatsAndLimits(t *testing.T) {
	handler := identityApp().routes()
	for name, extension := range map[string]string{"csv": ".csv", "tsv": ".tsv", "jsonl": ".jsonl", "parquet": ".parquet", "xlsx": ".xlsx"} {
		code, created, text := createExport(handler, "ana", `{"source":"`+demoSource+`","fileName":"Sheet","format":"`+name+`","columns":["order_id","region"],"search":"West"}`)
		if code != http.StatusCreated || !strings.HasSuffix(created.FileName, extension) || created.Format != name {
			t.Fatalf("%s: %d %s", name, code, text)
		}
		recorder := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
		if recorder.Code != http.StatusOK || recorder.Body.Len() == 0 || recorder.Header().Get("Content-Type") != exportFormats[name].ContentType {
			t.Errorf("%s download: %d %q", name, recorder.Code, recorder.Header().Get("Content-Type"))
		}
	}
	if code, _, _ := createExport(handler, "ana", `{"source":"`+demoSource+`","format":"pdf"}`); code != http.StatusBadRequest {
		t.Errorf("an unknown format must be refused: %d", code)
	}
	store := newExportStore()
	store.rowLimit = 5_000_000
	if store.limitFor(exportFormats["xlsx"]) != xlsxMaxRows || store.limitFor(exportFormats["parquet"]) != 5_000_000 {
		t.Error("a workbook is limited to a sheet; other formats follow the configured cap")
	}
}

func TestExportLimitsComeFromTheEnvironment(t *testing.T) {
	t.Setenv("GRIDLINE_EXPORT_MAX_ROWS", "2500000")
	t.Setenv("GRIDLINE_EXPORT_MAX_MINUTES", "45")
	store := newExportStore()
	if store.rowLimit != 2_500_000 || store.timeout != 45*time.Minute {
		t.Errorf("got %d rows, %v", store.rowLimit, store.timeout)
	}
	t.Setenv("GRIDLINE_EXPORT_MAX_ROWS", "999999999999")
	if newExportStore().rowLimit != model.MaxExportRowLimit {
		t.Error("the cap must have a ceiling")
	}
	t.Setenv("GRIDLINE_EXPORT_MAX_ROWS", "junk")
	if newExportStore().rowLimit != defaultExportRowLimit {
		t.Error("junk falls back to the default")
	}
}

// Money and percentages are numbers too: a spreadsheet can add up an exported
// revenue column, and a typed file gives them a numeric type.
func TestCurrencyAndPercentColumnsAreExportedAsNumbers(t *testing.T) {
	sample := func() *fakeExport {
		return &fakeExport{
			columns: []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Sum of Net sales", Type: "currency"}, {Header: "Margin", Type: "percent"}},
			rows:    [][]any{{"West", 6137763755186.4, 0.25}, {"East", "1200.50", nil}},
		}
	}
	write := func(format string) []byte {
		recorder := httptest.NewRecorder()
		if _, _, err := writeExport(context.Background(), recorder, sample(), exportFormats[format], func() {}); err != nil {
			t.Fatalf("%s: %v", format, err)
		}
		return recorder.Body.Bytes()
	}
	sheet := sheetsOf(t, write("xlsx"))["xl/worksheets/sheet1.xml"]
	for _, cell := range []string{`<c s="4"><v>6137763755186.4</v></c>`, `<c s="5"><v>0.25</v></c>`, `<c s="4"><v>1200.5</v></c>`} {
		if !strings.Contains(sheet, cell) {
			t.Errorf("the Excel sheet holds %s as a number: %s", cell, sheet)
		}
	}
	if lines := strings.Split(strings.TrimSpace(string(write("jsonl"))), "\n"); !strings.Contains(lines[0], `"Sum of Net sales":6137763755186.4`) || !strings.Contains(lines[1], `"Sum of Net sales":1200.50`) {
		t.Errorf("JSON Lines writes money as a number: %q", lines)
	}
}

// An Excel file shows numbers as the grid does and holds dates as dates.
func TestAnExcelFileKeepsNumberFormatsAndRealDates(t *testing.T) {
	stream := &fakeExport{
		columns: []model.ExportColumn{{Header: "Month", Type: "date"}, {Header: "Sales", Type: "currency"}, {Header: "Sales (M)", Type: "currency", Format: `#,##0.0,,"M"`}, {Header: "Attainment", Type: "number", Format: "0.0%"}, {Header: "Margin", Type: "percent"}, {Header: "Orders", Type: "number"}, {Header: "Note", Type: "text"}},
		rows: [][]any{
			{"2026-05-01", 1234.5, 6137763755186.4, 0.962, 0.25, 12, "2026-05-01"},
			{"2026-05-01 07:30:00", nil, nil, nil, nil, nil, nil},
			{"not a date", nil, nil, nil, nil, nil, nil},
		},
	}
	recorder := httptest.NewRecorder()
	if _, _, err := writeExport(context.Background(), recorder, stream, exportFormats["xlsx"], func() {}); err != nil {
		t.Fatal(err)
	}
	parts := sheetsOf(t, recorder.Body.Bytes())
	sheet, styles := parts["xl/worksheets/sheet1.xml"], parts["xl/styles.xml"]
	for _, want := range []string{
		`<c s="2"><v>46143</v></c>`,              // 1 May 2026 as a day number, shown as a date
		`<c s="3"><v>46143.3125</v></c>`,         // with its time
		`<c s="4"><v>1234.5</v></c>`,             // money by its type
		`<c s="5"><v>6137763755186.4</v></c>`,    // the value's own format
		`<c s="6"><v>0.962</v></c>`,              // a share as a percentage
		`<c s="6"><v>0.25</v></c>`,               // a percentage by its type, sharing its style
		`<c><v>12</v></c>`,                       // a plain number stays General
		`<t xml:space="preserve">2026-05-01</t>`, // text stays text
		`<t xml:space="preserve">not a date</t>`, // a date that is not one stays as written
	} {
		if !strings.Contains(sheet, want) {
			t.Errorf("the sheet holds %s:\n%s", want, sheet)
		}
	}
	for _, want := range []string{`formatCode="&#34;$&#34;#,##0.00"`, `formatCode="#,##0.0,,&#34;M&#34;"`, `formatCode="0.0%"`, `<cellXfs count="7">`, `numFmtId="14"`} {
		if !strings.Contains(styles, want) {
			t.Errorf("the styles hold %s:\n%s", want, styles)
		}
	}
}

// Money is written to the cent (at most four places), without the float noise
// of large sums and their differences.
func TestMoneyIsWrittenWithoutFloatNoise(t *testing.T) {
	stream := &fakeExport{
		columns: []model.ExportColumn{{Header: "Variance", Type: "currency"}, {Header: "Share", Type: "number"}, {Header: "Exact", Type: "currency"}},
		rows:    [][]any{{-399297614.599976, 0.123456789, "12.345678"}, {6137763755186.4, nil, nil}},
	}
	recorder := httptest.NewRecorder()
	if _, _, err := writeExport(context.Background(), recorder, stream, exportFormats["csv"], func() {}); err != nil {
		t.Fatal(err)
	}
	body := recorder.Body.String()
	for _, want := range []string{"-399297614.6,0.123456789,12.345678", "6137763755186.4,,"} {
		if !strings.Contains(body, want) {
			t.Errorf("the file holds %q:\n%s", want, body)
		}
	}
}

func TestAnExcelPivotPutsEachMonthAboveItsValues(t *testing.T) {
	stream := &fakeExport{
		columns: []model.ExportColumn{
			{Header: "Region", Type: "text"},
			{Header: "Oct 2025 · Sales", Type: "currency", Above: "Oct 2025"}, {Header: "Oct 2025 · Target", Type: "currency", Above: "Oct 2025"},
			{Header: "Nov 2025 · Sales", Type: "currency", Above: "Nov 2025"}, {Header: "Nov 2025 · Target", Type: "currency", Above: "Nov 2025"},
		},
		rows: [][]any{{"West", 1.0, 2.0, 3.0, 4.0}},
	}
	recorder := httptest.NewRecorder()
	if _, _, err := writeExport(context.Background(), recorder, stream, exportFormats["xlsx"], func() {}); err != nil {
		t.Fatal(err)
	}
	sheet := sheetsOf(t, recorder.Body.Bytes())["xl/worksheets/sheet1.xml"]
	for _, want := range []string{
		`<pane ySplit="2" topLeftCell="A3"`,
		`<t xml:space="preserve">Oct 2025</t></is></c><c s="1"/><c t="inlineStr" s="1"><is><t xml:space="preserve">Nov 2025</t>`,
		`<t xml:space="preserve">Region</t></is></c><c t="inlineStr" s="1"><is><t xml:space="preserve">Sales</t>`,
		`<mergeCells count="2"><mergeCell ref="B1:C1"/><mergeCell ref="D1:E1"/></mergeCells>`,
	} {
		if !strings.Contains(sheet, want) {
			t.Errorf("the sheet holds %s:\n%s", want, sheet)
		}
	}
	csv := httptest.NewRecorder()
	stream.index = 0
	if _, _, err := writeExport(context.Background(), csv, stream, exportFormats["csv"], func() {}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(csv.Body.String(), "Oct 2025 · Sales") {
		t.Errorf("a file with one header row keeps the joined heading: %s", csv.Body.String())
	}
	if xlsxColumnName(0) != "A" || xlsxColumnName(25) != "Z" || xlsxColumnName(26) != "AA" || xlsxColumnName(701) != "ZZ" || xlsxColumnName(702) != "AAA" {
		t.Error("column letters")
	}
}

func TestAnExcelPivotDrawsItsChartBesideIt(t *testing.T) {
	stream := &model.SliceExportStream{
		Header: []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Sales", Type: "currency"}},
		Rows:   [][]any{{"West", 1.5}, {"East", 2.5}, {totalCell{"Grand total"}, totalCell{4.0}}},
		Chart:  &model.ExportChart{Type: "bar", Title: "Sales by region", Series: []model.ExportChartSeries{{Name: "Sales", Column: 1}}},
	}
	recorder := httptest.NewRecorder()
	format := exportFormats["xlsx"]
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		return newXLSXSinkWithRecord(w, "Region's pivot", columns, nil, false)
	}
	if _, _, err := writeExport(context.Background(), recorder, stream, format, func() {}); err != nil {
		t.Fatal(err)
	}
	parts := sheetsOf(t, recorder.Body.Bytes())
	sheet, chart, types := parts["xl/worksheets/sheet1.xml"], parts["xl/charts/chart1.xml"], parts["[Content_Types].xml"]
	if !strings.HasSuffix(sheet, `<drawing xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></worksheet>`) {
		t.Errorf("the sheet ends with its drawing: %s", sheet)
	}
	for _, want := range []string{
		`<c:barChart><c:barDir val="col"/>`,
		`<a:t>Sales by region</a:t>`,
		`<c:f>&#39;Region&#39;&#39;s pivot&#39;!$A$2:$A$3</c:f>`, // the regions, not the Grand total
		`<c:f>&#39;Region&#39;&#39;s pivot&#39;!$B$2:$B$3</c:f>`,
		`<c:pt idx="1"><c:v>East</c:v></c:pt>`,
		`<c:pt idx="1"><c:v>2.5</c:v></c:pt>`,
		`<c:numFmt formatCode="&#34;$&#34;#,##0.00" sourceLinked="0"/>`, // money on the value axis, in steps of under a dollar
	} {
		if !strings.Contains(chart, want) {
			t.Errorf("the chart holds %s:\n%s", want, chart)
		}
	}
	for _, want := range []string{`/xl/drawings/drawing1.xml`, `/xl/charts/chart1.xml`, `/xl/worksheets/sheet1.xml`} {
		if !strings.Contains(types, want) {
			t.Errorf("the content types list %s: %s", want, types)
		}
	}
	if !strings.Contains(parts["xl/worksheets/_rels/sheet1.xml.rels"], "../drawings/drawing1.xml") || !strings.Contains(parts["xl/drawings/_rels/drawing1.xml.rels"], "../charts/chart1.xml") {
		t.Error("the sheet links its drawing, and the drawing its chart")
	}
	// A CSV of the same rows has no chart and no error.
	stream.Rows = stream.Rows[:2]
	csv := httptest.NewRecorder()
	if _, _, err := writeExport(context.Background(), csv, &model.SliceExportStream{Header: stream.Header, Rows: stream.Rows, Chart: stream.Chart}, exportFormats["csv"], func() {}); err != nil || !strings.Contains(csv.Body.String(), "East") {
		t.Errorf("a CSV is written as before: %v %s", err, csv.Body.String())
	}
}

func TestASwitchedChartDrawsALineForEachRowOverTheColumns(t *testing.T) {
	stream := &model.SliceExportStream{
		Header: []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Sep 2026", Type: "currency"}, {Header: "Oct 2026", Type: "currency"}, {Header: "Total", Type: "currency"}},
		Rows:   [][]any{{"West", 1.5, 2.0, 3.5}, {"East", 2.5, 3.0, 5.5}, {totalCell{"Grand total"}, totalCell{4.0}, totalCell{5.0}, totalCell{9.0}}},
		Chart:  &model.ExportChart{Type: "line", Switched: true, Series: []model.ExportChartSeries{{Name: "Sep 2026", Column: 1}, {Name: "Oct 2026", Column: 2}}},
	}
	recorder := httptest.NewRecorder()
	format := exportFormats["xlsx"]
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		return newXLSXSinkWithRecord(w, "Pivot", columns, nil, false)
	}
	if _, _, err := writeExport(context.Background(), recorder, stream, format, func() {}); err != nil {
		t.Fatal(err)
	}
	chart := sheetsOf(t, recorder.Body.Bytes())["xl/charts/chart1.xml"]
	// Two series, West and East (not the Grand total), each over the months.
	if strings.Count(chart, "<c:ser>") != 2 || !strings.Contains(chart, "<c:tx><c:v>West</c:v></c:tx>") || !strings.Contains(chart, "<c:tx><c:v>East</c:v></c:tx>") {
		t.Fatalf("a series per region:\n%s", chart)
	}
	for _, want := range []string{`<c:pt idx="0"><c:v>Sep 2026</c:v></c:pt><c:pt idx="1"><c:v>Oct 2026</c:v></c:pt>`, `<c:pt idx="1"><c:v>3</c:v></c:pt>`, `<c:legend>`} {
		if !strings.Contains(chart, want) {
			t.Errorf("the chart holds %s:\n%s", want, chart)
		}
	}
	if strings.Contains(chart, "Grand total") || strings.Contains(chart, "<c:v>3.5</c:v>") {
		t.Errorf("neither the grand total nor the row totals are drawn:\n%s", chart)
	}
}

func TestAComboChartsLinesCanBeMeasuredOnTheRight(t *testing.T) {
	target := 3.0
	stream := &model.SliceExportStream{
		Header: []model.ExportColumn{{Header: "Week", Type: "text"}, {Header: "Revenue", Type: "currency"}, {Header: "WoW %", Type: "percent"}},
		Rows:   [][]any{{"W1", 1.5e9, 0.02}, {"W2", 1.6e9, -0.01}},
		Chart:  &model.ExportChart{Type: "bar", Secondary: true, Target: &target, Series: []model.ExportChartSeries{{Name: "Revenue", Column: 1}, {Name: "WoW %", Column: 2, Line: true}}},
	}
	recorder := httptest.NewRecorder()
	format := exportFormats["xlsx"]
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		return newXLSXSinkWithRecord(w, "Pivot", columns, nil, false)
	}
	if _, _, err := writeExport(context.Background(), recorder, stream, format, func() {}); err != nil {
		t.Fatal(err)
	}
	chart := sheetsOf(t, recorder.Body.Bytes())["xl/charts/chart1.xml"]
	right := strings.Index(chart, `<c:axId val="3"/><c:axId val="4"/></c:lineChart>`)
	if right < 0 || !strings.Contains(chart[:right], "<c:v>WoW %</c:v>") {
		t.Fatalf("WoW %% is a line on axes 3 and 4:\n%s", chart)
	}
	for _, want := range []string{`<c:axId val="4"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="r"/><c:numFmt formatCode="0.0%" sourceLinked="0"/>`, `<c:crosses val="max"/>`, `<c:v>Target $3</c:v>`} {
		if !strings.Contains(chart, want) {
			t.Errorf("the chart holds %s:\n%s", want, chart)
		}
	}
	// The target is on the bars' axes, not the right-hand one.
	if target := strings.Index(chart, "Target $3"); target < right {
		t.Errorf("the target is drawn after the right-hand lines, on axes 1 and 2")
	}
}

// marketing (round 24): a 51-week chart left out the latest week, and its
// right-hand axis read 0% at every tick of a ±0.3% change.
func TestAFileChartAlongWeeksPlotsTheLatestAndReadsSmallPercents(t *testing.T) {
	var rows [][]any
	start := time.Date(2025, 11, 3, 0, 0, 0, 0, time.UTC)
	for week := 0; week < 51; week++ {
		rows = append(rows, []any{start.AddDate(0, 0, 7*week).Format("2006-01-02"), 1e6 + float64(week), 0.003 * float64(week%3-1)})
	}
	rows = append(rows, []any{totalCell{"Grand total"}, totalCell{5.1e7}, totalCell{0.0}})
	stream := &model.SliceExportStream{
		Header: []model.ExportColumn{{Header: "Week", Type: "date"}, {Header: "Revenue", Type: "currency"}, {Header: "WoW %", Type: "percent"}},
		Rows:   rows,
		Chart:  &model.ExportChart{Type: "bar", Secondary: true, Series: []model.ExportChartSeries{{Name: "Revenue", Column: 1}, {Name: "WoW %", Column: 2, Line: true}}},
	}
	recorder := httptest.NewRecorder()
	format := exportFormats["xlsx"]
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		return newXLSXSinkWithRecord(w, "Weeks", columns, nil, false)
	}
	if _, _, err := writeExport(context.Background(), recorder, stream, format, func() {}); err != nil {
		t.Fatal(err)
	}
	chart := sheetsOf(t, recorder.Body.Bytes())["xl/charts/chart1.xml"]
	// marketing (round 25): all 51 weeks, as the chart on screen draws them.
	for _, want := range []string{`<c:f>&#39;Weeks&#39;!$A$2:$A$52</c:f>`, `<c:f>&#39;Weeks&#39;!$B$2:$B$52</c:f>`, `<c:numFmt formatCode="0.00%" sourceLinked="0"/>`} {
		if !strings.Contains(chart, want) {
			t.Errorf("the chart holds %s:\n%s", want, chart)
		}
	}
	// Past the bars a chart holds (100), the latest weeks are drawn.
	var weeks [][]any
	for week := 0; week < 110; week++ {
		weeks = append(weeks, []any{start.AddDate(0, 0, 7*week).Format("2006-01-02"), 1e6 + float64(week)})
	}
	stream = &model.SliceExportStream{Header: stream.Header[:2], Rows: weeks, Chart: &model.ExportChart{Type: "bar", Series: []model.ExportChartSeries{{Name: "Revenue", Column: 1}}}}
	recorder = httptest.NewRecorder()
	if _, _, err := writeExport(context.Background(), recorder, stream, format, func() {}); err != nil {
		t.Fatal(err)
	}
	if chart := sheetsOf(t, recorder.Body.Bytes())["xl/charts/chart1.xml"]; !strings.Contains(chart, `!$A$12:$A$111</c:f>`) {
		t.Errorf("the latest 100 weeks: %s", chart)
	}
	// Regions keep their first rows: there is no latest among them. Bars
	// across the chart hold thirty.
	var regions [][]any
	for at := 0; at < 51; at++ {
		regions = append(regions, []any{"R" + strconv.Itoa(100+at), float64(at)})
	}
	stream = &model.SliceExportStream{Header: stream.Header[:2], Rows: regions, Chart: &model.ExportChart{Type: "horizontal_bar", Series: []model.ExportChartSeries{{Name: "Revenue", Column: 1}}}}
	recorder = httptest.NewRecorder()
	if _, _, err := writeExport(context.Background(), recorder, stream, format, func() {}); err != nil {
		t.Fatal(err)
	}
	if chart := sheetsOf(t, recorder.Body.Bytes())["xl/charts/chart1.xml"]; !strings.Contains(chart, `!$A$2:$A$31</c:f>`) {
		t.Errorf("the first 30 regions: %s", chart)
	}
}

func TestAComboChartIsDrawnAsBarsAndLinesOnOneAxis(t *testing.T) {
	target := 3.0
	stream := &model.SliceExportStream{
		Header: []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Sales", Type: "currency"}, {Header: "Plan", Type: "currency"}},
		Rows:   [][]any{{"West", 1.5, 2.0}, {"East", 2.5, 2.0}},
		Chart:  &model.ExportChart{Type: "bar", Series: []model.ExportChartSeries{{Name: "Sales", Column: 1}, {Name: "Plan", Column: 2, Line: true}}, Target: &target},
	}
	recorder := httptest.NewRecorder()
	format := exportFormats["xlsx"]
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		return newXLSXSinkWithRecord(w, "Pivot", columns, nil, false)
	}
	if _, _, err := writeExport(context.Background(), recorder, stream, format, func() {}); err != nil {
		t.Fatal(err)
	}
	parts := sheetsOf(t, recorder.Body.Bytes())
	chart := parts["xl/charts/chart1.xml"]
	bars, lines := strings.Index(chart, "<c:barChart>"), strings.Index(chart, "<c:lineChart>")
	if bars < 0 || lines < bars || strings.Count(chart, "<c:axId val=\"1\"/><c:axId val=\"2\"/>") != 2 {
		t.Fatalf("bars, then lines on the same axes:\n%s", chart)
	}
	if !strings.Contains(chart[lines:], "<c:v>Plan</c:v>") || strings.Contains(chart[bars:lines], "<c:v>Plan</c:v>") {
		t.Errorf("Plan is a line, not a bar")
	}
	for _, want := range []string{`<c:v>Target $3</c:v>`, `<a:prstDash val="dash"/>`, `<c:numLit>`, `<c:pt idx="1"><c:v>3</c:v></c:pt>`, `<c:legend>`} {
		if !strings.Contains(chart[lines:], want) {
			t.Errorf("the dashed target holds %s", want)
		}
	}
	if drawing := parts["xl/drawings/drawing1.xml"]; !strings.Contains(drawing, "<xdr:col>4</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>1</xdr:row>") {
		t.Errorf("beside a narrow pivot: %s", drawing)
	}
}

func TestAnAreaChartIsDrawnAsAreasWithItsTargetAsALine(t *testing.T) {
	target := 3.0
	stream := &model.SliceExportStream{
		Header: []model.ExportColumn{{Header: "Month", Type: "text"}, {Header: "Sales", Type: "currency"}, {Header: "Plan", Type: "currency"}},
		Rows:   [][]any{{"Jan", 1.5, 2.0}, {"Feb", 2.5, 2.0}},
		Chart:  &model.ExportChart{Type: "line", Area: true, Series: []model.ExportChartSeries{{Name: "Sales", Column: 1}, {Name: "Plan", Column: 2}}, Target: &target},
	}
	recorder := httptest.NewRecorder()
	format := exportFormats["xlsx"]
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		return newXLSXSinkWithRecord(w, "Pivot", columns, nil, false)
	}
	if _, _, err := writeExport(context.Background(), recorder, stream, format, func() {}); err != nil {
		t.Fatal(err)
	}
	chart := sheetsOf(t, recorder.Body.Bytes())["xl/charts/chart1.xml"]
	areas, lines := strings.Index(chart, "<c:areaChart>"), strings.Index(chart, "<c:lineChart>")
	if areas < 0 || lines < areas || strings.Count(chart, "<c:axId val=\"1\"/><c:axId val=\"2\"/>") != 2 {
		t.Fatalf("areas, then the target line on the same axes:\n%s", chart)
	}
	if strings.Count(chart[areas:lines], "<c:ser>") != 2 || strings.Contains(chart[areas:lines], "<c:marker>") || strings.Contains(chart[areas:lines], "<c:smooth") {
		t.Errorf("both values are areas, with no line markers:\n%s", chart[areas:lines])
	}
	if !strings.Contains(chart[lines:], "<c:v>Target $3</c:v>") {
		t.Errorf("the target is the line:\n%s", chart[lines:])
	}
}

func TestAChartsAxisTitlesAreWrittenOnItsAxes(t *testing.T) {
	stream := &model.SliceExportStream{
		Header: []model.ExportColumn{{Header: "Month", Type: "text"}, {Header: "Sales", Type: "currency"}},
		Rows:   [][]any{{"Jan", 1.5}, {"Feb", 2.5}},
		Chart:  &model.ExportChart{Type: "bar", Series: []model.ExportChartSeries{{Name: "Sales", Column: 1}}, XTitle: "Month", YTitle: "Net sales & tax"},
	}
	recorder := httptest.NewRecorder()
	format := exportFormats["xlsx"]
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		return newXLSXSinkWithRecord(w, "Pivot", columns, nil, false)
	}
	if _, _, err := writeExport(context.Background(), recorder, stream, format, func() {}); err != nil {
		t.Fatal(err)
	}
	chart := sheetsOf(t, recorder.Body.Bytes())["xl/charts/chart1.xml"]
	category, value := chart[strings.Index(chart, "<c:catAx>"):strings.Index(chart, "</c:catAx>")], chart[strings.Index(chart, "<c:valAx>"):strings.Index(chart, "</c:valAx>")]
	if !strings.Contains(category, `<c:axPos val="b"/><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Month</a:t>`) {
		t.Errorf("the category axis is titled, after its position:\n%s", category)
	}
	if !strings.Contains(value, `<c:majorGridlines/><c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>Net sales &amp; tax</a:t>`) {
		t.Errorf("the value axis is titled, after its gridlines:\n%s", value)
	}
}

func TestAnAreaChartIsNamedAndOnlyALineChartIsAnArea(t *testing.T) {
	if name := (model.PivotExportChart{Type: "line", Area: true}).Name(); name != "Area" {
		t.Errorf("an area chart is named Area: %q", name)
	}
	if name := (model.PivotExportChart{Type: "line"}).Name(); name != "Line" {
		t.Errorf("a line chart is named Line: %q", name)
	}
}

func TestAWidePivotHasItsChartBelowIt(t *testing.T) {
	header := []model.ExportColumn{{Header: "Region", Type: "text"}}
	row := []any{"West"}
	for month := 1; month <= 14; month++ {
		header = append(header, model.ExportColumn{Header: "M" + strconv.Itoa(month), Type: "number"})
		row = append(row, float64(month))
	}
	stream := &model.SliceExportStream{Header: header, Rows: [][]any{row, append([]any{"East"}, row[1:]...)}, Chart: &model.ExportChart{Type: "bar", Series: []model.ExportChartSeries{{Name: "M1", Column: 1}}}}
	recorder := httptest.NewRecorder()
	format := exportFormats["xlsx"]
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		return newXLSXSinkWithRecord(w, "Pivot", columns, nil, false)
	}
	if _, _, err := writeExport(context.Background(), recorder, stream, format, func() {}); err != nil {
		t.Fatal(err)
	}
	// One heading row and two rows, then a blank row: the chart starts on row 5.
	if drawing := sheetsOf(t, recorder.Body.Bytes())["xl/drawings/drawing1.xml"]; !strings.Contains(drawing, "<xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>4</xdr:row>") {
		t.Errorf("below the pivot, seen on opening: %s", drawing)
	}
}

func TestAPivotOfRegionThenMonthChartsALineForEachRegion(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Month", Type: "text"}, {Header: "Sum of Net sales", Type: "currency"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"West", "Jan", 5.0}, {"East", "Jan", 1.0}, {"East", "Feb", 2.0}, {"West", "Feb", 6.0}}}
	regions := &pivotLines{columns: []model.ExportColumn{columns[0], columns[2]}, lines: [][]any{{"East", 3.0}, {"West", 11.0}}}
	grand := &pivotLines{columns: columns[2:], lines: [][]any{{14.0}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region", "month"}}}
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "line", Value: 0}
	laid := buildLayout(ticket, leaf, func(rows int, _ bool) *pivotLines {
		return [](*pivotLines){grand, regions, leaf}[rows]
	}, 1)
	if laid.Chart == nil || !laid.Chart.Grouped || laid.Chart.Category != 1 {
		t.Fatalf("a grouped chart of the months: %+v", laid.Chart)
	}
	recorder := httptest.NewRecorder()
	format := exportFormats["xlsx"]
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		return newXLSXSinkWithRecord(w, "Pivot", columns, nil, false)
	}
	if _, _, err := writeExport(context.Background(), recorder, laid, format, func() {}); err != nil {
		t.Fatal(err)
	}
	chart := sheetsOf(t, recorder.Body.Bytes())["xl/charts/chart1.xml"]
	// Rows: East's total, its Jan and Feb, West's total, its Jan and Feb, the grand total.
	for _, want := range []string{"<c:lineChart>", "<c:v>East</c:v>", "&#39;Pivot&#39;!$B$3:$B$4", "&#39;Pivot&#39;!$C$3:$C$4", "<c:v>West</c:v>", "&#39;Pivot&#39;!$C$6:$C$7", "<c:legend>"} {
		if !strings.Contains(chart, want) {
			t.Errorf("the chart holds %s:\n%s", want, chart)
		}
	}
	if strings.Count(chart, "<c:ser>") != 2 {
		t.Errorf("a line for each region, none for the totals: %d", strings.Count(chart, "<c:ser>"))
	}
	// Bars of such a pivot are a bar for each region and month: not in a file.
	ticket.PivotOptions.Chart.Type = "bar"
	if bars := buildLayout(ticket, leaf, func(rows int, _ bool) *pivotLines { return [](*pivotLines){grand, regions, leaf}[rows] }, 1); bars.Chart != nil {
		t.Errorf("no bar chart of two row fields: %+v", bars.Chart)
	}
	ticket.PivotOptions.Chart.Type = "line"
	notes := chartNotes(ticket, laid)
	if len(notes) != 1 || !strings.Contains(notes[0][1], "Line chart of Sum of Net sales by Month, a line for each Region") {
		t.Errorf("Provenance names it: %v", notes)
	}
}

func TestALineChartOfRegionThenMonthDrawsEachValueItPlots(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Month", Type: "text"}, {Header: "Sum of Net sales", Type: "currency"}, {Header: "Sum of Target sales", Type: "currency"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"East", "Jan", 1.0, 1.5}, {"East", "Feb", 2.0, 2.5}, {"West", "Jan", 5.0, 4.0}, {"West", "Feb", 6.0, 6.5}}}
	regions := &pivotLines{columns: []model.ExportColumn{columns[0], columns[2], columns[3]}, lines: [][]any{{"East", 3.0, 4.0}, {"West", 11.0, 10.5}}}
	grand := &pivotLines{columns: columns[2:], lines: [][]any{{14.0, 14.5}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region", "month"}}}
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "line", Value: 0, Lines: []int{1}}
	if err := model.ValidatePivotExportOptions(&ticket.PivotOptions, 2); err != nil {
		t.Fatalf("a line chart may plot more values: %v", err)
	}
	laid := buildLayout(ticket, leaf, func(rows int, _ bool) *pivotLines { return [](*pivotLines){grand, regions, leaf}[rows] }, 2)
	recorder := httptest.NewRecorder()
	format := exportFormats["xlsx"]
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		return newXLSXSinkWithRecord(w, "Pivot", columns, nil, false)
	}
	if _, _, err := writeExport(context.Background(), recorder, laid, format, func() {}); err != nil {
		t.Fatal(err)
	}
	chart := sheetsOf(t, recorder.Body.Bytes())["xl/charts/chart1.xml"]
	for _, want := range []string{"<c:v>East · Sum of Net sales</c:v>", "<c:v>East · Sum of Target sales</c:v>", "<c:v>West · Sum of Target sales</c:v>", "$D$6:$D$7"} {
		if !strings.Contains(chart, want) {
			t.Errorf("a line of each value for each region: %s missing", want)
		}
	}
	if n := strings.Count(chart, "<c:ser>"); n != 4 {
		t.Errorf("four lines: %d", n)
	}
	notes := chartNotes(ticket, laid)
	if len(notes) != 1 || !strings.Contains(notes[0][1], "Sum of Net sales and Sum of Target sales by Month, a line of each for each Region") {
		t.Errorf("Provenance names both values, and leaves nothing out: %v", notes)
	}
}

func TestARankedRegionThenMonthChartKeepsItsMonthsInDateOrder(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Month", Type: "date"}, {Header: "Sum of Net sales", Type: "currency"}}
	sink := &xlsxSink{chart: &model.ExportChart{Type: "line", Grouped: true, Category: 1, Series: []model.ExportChartSeries{{Name: "Sum of Net sales", Column: 2}}}}
	sink.chartRows.blocks = []xlsxChartRows{
		{name: "East", labels: []any{"2026-09-01", "2026-08-01"}, values: [][]any{{9.0}, {8.0}}},
		{name: "West", labels: []any{"2026-08-01", "2026-09-01"}, values: [][]any{{1.0}, {2.0}}},
	}
	axis := groupedAxis(sink.chartRows.blocks, nil)
	if len(axis) != 2 || axis[0] != "2026-08-01" {
		t.Fatalf("months in date order: %v", axis)
	}
	sink.columns = columns
	var out strings.Builder
	block := sink.chartRows.blocks[0]
	block.axis = axis
	sink.writeSeries(&out, 0, model.ExportChartSeries{Name: "East", Column: 2}, true, block, 0)
	got := out.String()
	if strings.Contains(got, "<c:f>") || !strings.Contains(got, `<c:pt idx="0"><c:v>8</c:v></c:pt><c:pt idx="1"><c:v>9</c:v></c:pt>`) {
		t.Errorf("East's values follow the date axis, written with the chart: %s", got)
	}
	aligned := []xlsxChartRows{{labels: []any{"2026-08-01", "2026-09-01"}}, {labels: []any{"2026-08-01", "2026-09-01"}}}
	if groupedAxis(aligned, nil) != nil {
		t.Error("groups already in date order are drawn from their cells")
	}
}

// Files read by people head each column as the grid does, calculated columns and
// others alike (hr, round 34: a CSV mixed both); JSON Lines, read by programs,
// keeps the table's column names.
func TestAnExcelSheetHeadsColumnsWithTheirGridNames(t *testing.T) {
	sample := func() *fakeExport {
		return &fakeExport{
			columns: []model.ExportColumn{{Header: "target_sales", Label: "Target sales", Type: "currency"}, {Header: "Margin", Type: "percent"}},
			rows:    [][]any{{1200.5, 0.25}},
		}
	}
	write := func(format string) string {
		recorder := httptest.NewRecorder()
		if _, _, err := writeExport(context.Background(), recorder, sample(), exportFormats[format], func() {}); err != nil {
			t.Fatalf("%s: %v", format, err)
		}
		return recorder.Body.String()
	}
	sheet := sheetsOf(t, []byte(write("xlsx")))["xl/worksheets/sheet1.xml"]
	if !strings.Contains(sheet, "Target sales") || strings.Contains(sheet, "target_sales") || !strings.Contains(sheet, "Margin") {
		t.Errorf("the Excel sheet is headed by the grid's names: %s", sheet)
	}
	if csv := strings.TrimPrefix(write("csv"), "\ufeff"); !strings.HasPrefix(csv, "Target sales,Margin") {
		t.Errorf("a CSV file is headed as the grid is: %q", csv)
	}
	if lines := write("jsonl"); !strings.Contains(lines, `"target_sales"`) {
		t.Errorf("JSON Lines keep the column names: %q", lines)
	}
}

// marketing (round 27): the emailed workbook set no column widths, so its
// weeks and revenue opened as ########.
func TestAnExcelSheetsColumnsFitTheirHeadingsAndFormattedValues(t *testing.T) {
	widthsOf := func(sheet string) []int {
		t.Helper()
		cols, data := strings.Index(sheet, "<cols>"), strings.Index(sheet, "<sheetData>")
		if cols < 0 || cols > data || cols < strings.Index(sheet, "</sheetViews>") {
			t.Fatalf("the widths come after the view and before the rows:\n%.600s", sheet)
		}
		var widths []int
		for _, part := range strings.Split(sheet[cols:data], ` width="`)[1:] {
			width, err := strconv.Atoi(part[:strings.Index(part, `"`)])
			if err != nil {
				t.Fatal(err)
			}
			widths = append(widths, width)
		}
		return widths
	}
	write := func(stream model.ExportStream) string {
		t.Helper()
		recorder := httptest.NewRecorder()
		if _, _, err := writeExport(context.Background(), recorder, stream, exportFormats["xlsx"], func() {}); err != nil {
			t.Fatal(err)
		}
		sheet := sheetsOf(t, recorder.Body.Bytes())["xl/worksheets/sheet1.xml"]
		var parsed struct {
			Rows []struct{} `xml:"sheetData>row"`
		}
		if err := xml.Unmarshal([]byte(sheet), &parsed); err != nil || len(parsed.Rows) < 2 {
			t.Fatalf("the sheet is whole: %v, %d rows", err, len(parsed.Rows))
		}
		return sheet
	}
	weekly := &model.SliceExportStream{
		Header: []model.ExportColumn{
			{Header: "Business date (week)", Type: "date", Format: `[<45962]"Week of "mmm d, yyyy" (partial)";"Week of "mmm d, yyyy`},
			{Header: "Revenue", Type: "currency", Format: `"$"#,##0.0,,"M"`},
			{Header: "WoW", Type: "percent"},
			{Header: "Note", Type: "text"},
		},
	}
	for range 500 {
		weekly.Rows = append(weekly.Rows, []any{"2025-11-03", 704930379235.0, 0.012, "ok"})
	}
	weekly.Rows[3][3] = strings.Repeat("long ", 100)
	// The total is past the rows held back, and is the widest.
	weekly.Rows = append(weekly.Rows, []any{totalCell{"Grand total"}, totalCell{35946444939011235.0}, nil, nil})
	widths := widthsOf(write(weekly))
	if len(widths) != 4 {
		t.Fatalf("a width for each column: %v", widths)
	}
	if want := len("Week of Nov 13, 2025 (partial)"); widths[0] < want || widths[0] > want+5 {
		t.Errorf("a week and its mark fit: %d, want about %d", widths[0], want)
	}
	if want := len("$35,946,444,939.0M"); widths[1] < want || widths[1] > want+5 {
		t.Errorf("the grand total fits as it is shown, not as its digits: %d, want about %d", widths[1], want)
	}
	if widths[2] != narrowestColumn || widths[3] != widestColumn {
		t.Errorf("widths are bounded: %v", widths)
	}
	// Months over one value each: the month fits over it.
	months := &model.SliceExportStream{Header: []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "September 2026 (partial) · N", Above: "September 2026 (partial)", Type: "number"}}, Rows: [][]any{{"West", 1.0}}}
	if widths := widthsOf(write(months)); widths[1] < len("September 2026 (partial)") {
		t.Errorf("a month fits over its one value: %v", widths)
	}
}
