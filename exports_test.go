package main

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

type fakeExport struct {
	columns   []ExportColumn
	rows      [][]any
	failAt    int
	index     int
	truncated bool
}

func (f *fakeExport) Columns() []ExportColumn { return f.columns }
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
func (f *fakeExport) Close() error    { return nil }

func TestExportCSVQuotingBOMAndLineEndings(t *testing.T) {
	stream := &fakeExport{
		columns: []ExportColumn{{"name", "text"}, {"amount", "number"}, {"note", "text"}},
		rows:    [][]any{{"Café, \"Bar\"", -12.5, "line1\nline2"}, {"=SUM(A1)", int64(7), nil}},
	}
	recorder := httptest.NewRecorder()
	rows, truncated, err := writeExportCSV(context.Background(), recorder, stream, func() {})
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
	stream := &fakeExport{columns: []ExportColumn{{"a", "text"}}, rows: [][]any{{"1"}, {"2"}, {"3"}}, failAt: 2}
	_, _, err := writeExportCSV(context.Background(), httptest.NewRecorder(), stream, func() {})
	if err == nil {
		t.Fatal("a failed stream must not look like a complete file")
	}
}

func TestExportTicketsAreSingleUseOwnedAndExpire(t *testing.T) {
	store := newExportStore()
	now := time.Now()
	store.now = func() time.Time { return now }
	id, _, err := store.create("ana", QuerySpec{Source: "s"}, "f.csv")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := store.take(id, "ben"); ok {
		t.Fatal("another person must not use the ticket")
	}
	if _, ok := store.take(id, "ana"); !ok {
		t.Fatal("the owner should use the ticket")
	}
	if _, ok := store.take(id, "ana"); ok {
		t.Fatal("a ticket works once")
	}
	id, _, _ = store.create("ana", QuerySpec{}, "f.csv")
	now = now.Add(exportTicketTTL + time.Second)
	if _, ok := store.take(id, "ana"); ok {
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
		if got := exportFileName(in); got != want {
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
	filters := []Filter{{Column: "region", Operator: "equals", Value: "West"}}
	var want int
	for index := int64(0); index < demoRowCount && want < demoExportCap; index++ {
		if rowMatchesFilters(demoRow(index), filters) {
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
	if err != nil || len(records) != want+1 || len(records[0]) != 2 || records[0][0] != "order_id" {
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

type failingExporter struct{ DemoProvider }

func (failingExporter) ValidateExport(context.Context, QuerySpec) error { return nil }
func (failingExporter) OpenExport(context.Context, QuerySpec, int64) (ExportStream, error) {
	return &fakeExport{columns: []ExportColumn{{"a", "text"}}, rows: [][]any{{"1"}, {"2"}}, failAt: 1}, nil
}
