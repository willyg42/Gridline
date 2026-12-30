package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

func at(text string) time.Time {
	moment, err := time.ParseInLocation("2006-01-02 15:04", text, time.UTC)
	if err != nil {
		panic(err)
	}
	return moment
}

func TestScheduleRunsAtItsTimeOnItsDays(t *testing.T) {
	daily := exportSchedule{Every: "day", At: "07:30"}
	if got := nextRun(daily, at("2026-12-21 06:00")); !got.Equal(at("2026-12-21 07:30")) {
		t.Fatalf("later the same day: %v", got)
	}
	if got := nextRun(daily, at("2026-12-21 07:30")); !got.Equal(at("2026-12-22 07:30")) {
		t.Fatalf("not again at the same minute: %v", got)
	}
	weekdays := exportSchedule{Every: "weekday", At: "07:30"}
	// 2026-12-25 is a Friday.
	if got := nextRun(weekdays, at("2026-12-25 09:00")); !got.Equal(at("2026-12-28 07:30")) {
		t.Fatalf("Friday after the time runs on Monday: %v", got)
	}
	monday := exportSchedule{Every: "week", Weekday: int(time.Monday), At: "06:00"}
	if got := nextRun(monday, at("2026-12-22 06:00")); !got.Equal(at("2026-12-28 06:00")) {
		t.Fatalf("the next Monday: %v", got)
	}
	first := exportSchedule{Every: "month", MonthDay: 1, At: "08:00"}
	if got := nextRun(first, at("2026-12-25 09:00")); !got.Equal(at("2027-01-01 08:00")) {
		t.Fatalf("the first of next month: %v", got)
	}
	last := exportSchedule{Every: "month", MonthDay: lastDayOfMonth, At: "18:00"}
	if got := nextRun(last, at("2027-01-31 18:00")); !got.Equal(at("2027-02-28 18:00")) {
		t.Fatalf("the last day of February: %v", got)
	}
	thirty := exportSchedule{Every: "month", MonthDay: 30, At: "07:00"}
	if got := nextRun(thirty, at("2027-02-01 00:00")); !got.Equal(at("2027-02-28 07:00")) {
		t.Fatalf("a day February lacks runs on its last day: %v", got)
	}
	if got := nextRun(thirty, at("2027-02-28 07:00")); !got.Equal(at("2027-03-30 07:00")) {
		t.Fatalf("and on the 30th again in March: %v", got)
	}
	if got := nextRun(exportSchedule{Every: "month", MonthDay: 31, At: "07:00"}, at("2027-01-31 07:00")); !got.Equal(at("2027-02-28 07:00")) {
		t.Fatalf("from one 31st to the next month's end: %v", got)
	}
	if got := nextRun(exportSchedule{Every: "day", At: "7.30"}, at("2026-12-22 06:00")); !got.IsZero() {
		t.Fatalf("an unreadable time never runs: %v", got)
	}
}

func TestMissedRunsHappenOnceWhenGridlineRunsAgain(t *testing.T) {
	schedule := exportSchedule{Every: "day", At: "07:00", Created: at("2026-12-20 12:00")}
	if _, due := dueSince(schedule, at("2026-12-21 06:59")); due {
		t.Fatal("not due before its time")
	}
	due, ok := dueSince(schedule, at("2026-12-24 10:00"))
	if !ok || !due.Equal(at("2026-12-21 07:00")) {
		t.Fatalf("three missed days are due once, from the first: %v %v", due, ok)
	}
	schedule.LastRun = at("2026-12-24 10:00")
	if _, due := dueSince(schedule, at("2026-12-24 18:00")); due {
		t.Fatal("after catching up it waits for its next time")
	}
	if _, due := dueSince(schedule, at("2026-12-25 07:00")); !due {
		t.Fatal("due at the next time")
	}
}

func TestScheduleChecksItsNameAndTiming(t *testing.T) {
	cases := map[string]exportSchedule{
		"name the scheduled export":                   {Name: " ", Every: "day", At: "07:00"},
		"choose every day, every weekday, every week": {Name: "Pack", Every: "year", At: "07:00"},
		"choose the day of the month":                 {Name: "Pack", Every: "month", MonthDay: 32, At: "07:00"},
		"choose the day of the week":                  {Name: "Pack", Every: "week", Weekday: 7, At: "07:00"},
		"give the time as hours and minutes":          {Name: "Pack", Every: "day", At: "25:00"},
		"at most 80 characters":                       {Name: strings.Repeat("x", 81), Every: "day", At: "07:00"},
	}
	for want, schedule := range cases {
		if err := validateSchedule(&schedule); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%q: got %v", want, err)
		}
	}
	good := exportSchedule{Name: "  Monday pack ", Every: "day", Weekday: 3, MonthDay: 5, At: "07:00"}
	if err := validateSchedule(&good); err != nil || good.Name != "Monday pack" || good.Weekday != 0 || good.MonthDay != 0 {
		t.Fatalf("a good schedule is tidied: %+v %v", good, err)
	}
}

func TestScheduleFileNamesKeepEachRun(t *testing.T) {
	if got := scheduleFileName("Monday pack: West", exportFormats["csv"], at("2026-12-28 07:30")); got != "Monday-pack-West 2026-12-28 0730.csv" {
		t.Fatalf("got %q", got)
	}
}

func TestSchedulesAreKeptInTheirFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "schedules.json")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	store := newScheduleStore(path, dir, logger)
	saved, err := store.add(exportSchedule{Name: "Pack", Every: "day", At: "07:00"})
	if err != nil {
		t.Fatal(err)
	}
	if again := newScheduleStore(path, dir, logger).list(); len(again) != 1 || again[0].ID != saved.ID || again[0].Next.IsZero() {
		t.Fatalf("kept across a restart with its next run: %+v", again)
	}
	if removed, err := store.remove(saved.ID); err != nil || !removed {
		t.Fatalf("removed: %v %v", removed, err)
	}
	if again := newScheduleStore(path, dir, logger).list(); len(again) != 0 {
		t.Fatalf("removed from the file: %+v", again)
	}
	if err := os.WriteFile(path, []byte("{not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	if damaged := newScheduleStore(path, dir, logger).list(); len(damaged) != 0 {
		t.Fatal("a damaged file starts empty rather than failing")
	}
	for range maximumSchedules {
		if _, err := store.add(exportSchedule{Name: "Pack", Every: "day", At: "07:00"}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := store.add(exportSchedule{Name: "One more", Every: "day", At: "07:00"}); err != errTooManySchedules {
		t.Fatalf("a limit on how many: %v", err)
	}
}

func TestAScheduledPivotExportIsWrittenToTheFolder(t *testing.T) {
	dir := t.TempDir()
	folder := filepath.Join(dir, "Scheduled exports")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, logger, WithExportSchedules(filepath.Join(dir, "schedules.json"), folder))
	defer runtime.Close()
	handler := runtime.Handler
	send := func(method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		return recorder
	}
	pivot := `{"format":"csv","pivot":{"source":"` + demoSource + `","rows":["region"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":500},"measureNames":["Sales"]}`
	if response := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Region pack","every":"fortnight","at":"07:00","export":`+pivot+`}`); response.Code != http.StatusBadRequest {
		t.Fatalf("an unknown cadence is refused: %d %s", response.Code, response.Body)
	}
	created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Region pack","every":"week","weekday":1,"at":"07:00","export":`+pivot+`}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("created: %d %s", created.Code, created.Body)
	}
	var schedule exportSchedule
	if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || schedule.Next.Weekday() != time.Monday {
		t.Fatalf("created with its next Monday run: %+v %v", schedule, err)
	}
	if response := send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", ""); response.Code != http.StatusAccepted {
		t.Fatalf("run now: %d", response.Code)
	}
	var listed scheduleList
	deadline := time.Now().Add(time.Minute)
	for time.Now().Before(deadline) {
		response := send(http.MethodGet, "/api/v1/export-schedules", "")
		if err := json.NewDecoder(response.Body).Decode(&listed); err != nil {
			t.Fatal(err)
		}
		if len(listed.Schedules) == 1 && listed.Schedules[0].LastOutcome != "" {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if len(listed.Schedules) != 1 || listed.Schedules[0].LastOutcome != "Written" || listed.Folder != folder {
		t.Fatalf("the run is listed: %+v", listed)
	}
	data, err := os.ReadFile(filepath.Join(folder, listed.Schedules[0].LastFile))
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	if !strings.HasPrefix(strings.TrimPrefix(lines[0], "\ufeff"), "Region,Sales") || len(lines) != 7 || listed.Schedules[0].LastRows != 6 {
		t.Fatalf("a header with the value's name and a line per region: %q (%d rows)", lines, listed.Schedules[0].LastRows)
	}
	if listed.Schedules[0].LastQueryID == "" {
		t.Fatal("the run keeps the warehouse query it read, to look it up")
	}
	if runs := listed.Schedules[0].Runs; len(runs) != 1 || !runs[0].RunNow || runs[0].File != listed.Schedules[0].LastFile {
		t.Fatalf("the run log says it was Run now, and names its file: %+v", runs)
	}
	if runs := listed.Schedules[0].Runs; len(runs) != 1 || runs[0].QueryID != listed.Schedules[0].LastQueryID || runs[0].Outcome != "Written" || runs[0].Rows != 6 || runs[0].DurationMs < 0 {
		t.Fatalf("the run log lists the run for Query history: %+v", runs)
	}
	entries, _ := os.ReadDir(folder)
	if len(entries) != 2 {
		t.Fatalf("the file and its record, and no temporary file, are left: %v", entries)
	}
	// steward (round 32): a file of rows only said nothing of where it came from.
	recordName := recordFileName(listed.Schedules[0].LastFile)
	record, err := os.ReadFile(filepath.Join(folder, recordName))
	if err != nil || !strings.HasPrefix(string(record), "Record of "+listed.Schedules[0].LastFile+"\r\n") {
		t.Fatalf("the record beside the file names it: %q %v", record, err)
	}
	for _, want := range []string{demoSource, listed.Schedules[0].LastQueryID, "Rows written"} {
		if !strings.Contains(string(record), want) {
			t.Errorf("the record gives %q: %s", want, record)
		}
	}
	if response := send(http.MethodDelete, "/api/v1/export-schedules/"+schedule.ID, ""); response.Code != http.StatusNoContent {
		t.Fatalf("deleted: %d", response.Code)
	}
	if response := send(http.MethodDelete, "/api/v1/export-schedules/"+schedule.ID, ""); response.Code != http.StatusNotFound {
		t.Fatalf("deleted once: %d", response.Code)
	}
}

func TestSchedulesAreOffWhenNotRunLocally(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := NewRuntime(demo.Provider{}, "snowflake", true, nil, logger, WithExportSchedules("", t.TempDir()))
	defer runtime.Close()
	recorder := httptest.NewRecorder()
	runtime.Handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/v1/export-schedules", nil))
	if recorder.Code != http.StatusNotFound {
		t.Fatalf("a managed deployment has no scheduled exports: %d", recorder.Code)
	}
}

func TestAScheduleWaitsForItsOwnConnection(t *testing.T) {
	dir := t.TempDir()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, logger)
	defer runtime.Close()
	app := application{connections: runtime.Manager, logger: logger, exports: newExportStore(), schedules: newScheduleStore(filepath.Join(dir, "schedules.json"), dir, logger)}
	defer app.exports.Close()
	if got := app.scheduleConnection(); got != "demo data" {
		t.Fatalf("the demo is named as such: %q", got)
	}
	app.schedules.now = func() time.Time { return at("2026-12-28 08:00") }
	schedule, err := app.schedules.add(exportSchedule{Name: "Pack", Every: "day", At: "07:00", Connection: "ACME as ANA", Request: exportRequest{Format: "csv"}})
	if err != nil {
		t.Fatal(err)
	}
	app.schedules.mu.Lock()
	app.schedules.schedules[0].Created = at("2026-12-27 12:00")
	app.schedules.mu.Unlock()
	app.runSchedule(schedule, false)
	listed := app.schedules.list()[0]
	if listed.Waiting != "Waiting for Gridline to connect to ACME as ANA" || !listed.LastRun.IsZero() {
		t.Fatalf("waits without spending its run: %+v", listed)
	}
	if due := app.schedules.due(); len(due) != 1 {
		t.Fatal("still due, so it runs once the connection is back")
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 1 {
		t.Fatalf("nothing but the schedules file is written: %v", entries)
	}
}

func TestAScheduledExcelPackWritesASheetPerExport(t *testing.T) {
	dir := t.TempDir()
	folder := filepath.Join(dir, "Scheduled exports")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, logger, WithExportSchedules(filepath.Join(dir, "schedules.json"), folder))
	defer runtime.Close()
	send := func(method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	pivot := `{"format":"xlsx","pivot":{"source":"` + demoSource + `","rows":["region"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"filters":[{"column":"status","operator":"not_equals","value":"None"}],"limit":500},"measureNames":["Sales"],"notesLeftOut":1,"typedLeftOut":2}`
	targets := `{"format":"csv","pivot":{"source":"DEMO.PUBLIC.SALES_TARGETS","rows":["region","month@month"],"columns":[],"measures":[{"function":"sum","column":"target_sales"}],"limit":500},"measureNames":["Target sales"]}`
	created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Monday pack","sheet":"Region pivot","every":"week","weekday":1,"at":"07:00","export":`+pivot+`}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("created: %d %s", created.Code, created.Body)
	}
	var schedule exportSchedule
	if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil {
		t.Fatal(err)
	}
	if response := send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/sheets", `{"sheet":"","export":`+targets+`}`); response.Code != http.StatusBadRequest {
		t.Fatalf("a sheet needs a name: %d %s", response.Code, response.Body)
	}
	added := send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/sheets", `{"sheet":"Targets: by month","export":`+targets+`}`)
	if added.Code != http.StatusOK {
		t.Fatalf("added: %d %s", added.Code, added.Body)
	}
	if err := json.NewDecoder(added.Body).Decode(&schedule); err != nil || len(schedule.Sheets) != 1 || schedule.Sheets[0].Request.Format != "xlsx" {
		t.Fatalf("the sheet is added as Excel, whatever the file type sent: %+v %v", schedule.Sheets, err)
	}
	view := `{"source":"DEMO.PUBLIC.SALES_TARGETS","format":"xlsx","columns":["region","target_sales"],"limit":100}`
	if response := send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/sheets", `{"sheet":"Targets rows","export":`+view+`}`); response.Code != http.StatusOK {
		t.Fatalf("a view is added: %d %s", response.Code, response.Body)
	}
	extra := send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/sheets", `{"sheet":"Spare","export":`+targets+`}`)
	if extra.Code != http.StatusOK {
		t.Fatalf("added a spare: %d", extra.Code)
	}
	if response := send(http.MethodDelete, "/api/v1/export-schedules/"+schedule.ID+"/sheets/2", ""); response.Code != http.StatusOK {
		t.Fatalf("the spare is removed: %d %s", response.Code, response.Body)
	}
	if response := send(http.MethodDelete, "/api/v1/export-schedules/"+schedule.ID+"/sheets/5", ""); response.Code != http.StatusNotFound {
		t.Fatalf("a sheet that is not there: %d", response.Code)
	}
	csv := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Rows","every":"day","at":"07:00","export":`+targets+`}`)
	var csvSchedule exportSchedule
	_ = json.NewDecoder(csv.Body).Decode(&csvSchedule)
	if response := send(http.MethodPost, "/api/v1/export-schedules/"+csvSchedule.ID+"/sheets", `{"sheet":"More","export":`+targets+`}`); response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), "Excel") {
		t.Fatalf("a CSV file has one sheet: %d %s", response.Code, response.Body)
	}
	if response := send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", ""); response.Code != http.StatusAccepted {
		t.Fatalf("run now: %d", response.Code)
	}
	var ran exportSchedule
	deadline := time.Now().Add(60 * time.Second)
	for time.Now().Before(deadline) {
		var listed scheduleList
		if err := json.NewDecoder(send(http.MethodGet, "/api/v1/export-schedules", "").Body).Decode(&listed); err != nil {
			t.Fatal(err)
		}
		for _, each := range listed.Schedules {
			if each.ID == schedule.ID {
				ran = each
			}
		}
		if ran.LastOutcome != "" {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if ran.LastOutcome != "Written, 3 sheets" || ran.LastRows <= 6 {
		t.Fatalf("the pack is written with both sheets' rows: %q, %d rows", ran.LastOutcome, ran.LastRows)
	}
	// steward (round 30): the record said neither which sheet had which
	// columns nor what a pivot was filtered by.
	if sheets := ran.Runs[0].Sheets; len(sheets) != 3 || sheets[0].Name != "Region pivot" || strings.Join(sheets[0].Columns, ", ") != "Region, Net sales" || strings.Join(sheets[0].FilteredBy, ", ") != "Status" || len(sheets[2].FilteredBy) != 0 || strings.Join(sheets[2].Columns, ", ") != "Region, Target sales" {
		t.Errorf("each sheet's columns and filters: %+v", sheets)
	}
	data, err := os.ReadFile(filepath.Join(folder, ran.LastFile))
	if err != nil {
		t.Fatal(err)
	}
	parts := sheetsOf(t, data)
	// Each sheet opens with its columns wide enough, a scheduled file's as any other's.
	for index := 1; index <= 3; index++ {
		if sheet := parts[fmt.Sprintf("xl/worksheets/sheet%d.xml", index)]; !strings.Contains(sheet, "<cols><col ") {
			t.Fatalf("sheet %d has no column widths", index)
		}
	}
	book := parts["xl/workbook.xml"]
	// A colon is not allowed in a sheet name, so it is left out.
	if !strings.Contains(book, `<sheet name="Region pivot" sheetId="1" r:id="rId1"/><sheet name="Targets by month" sheetId="2" r:id="rId2"/><sheet name="Targets rows" sheetId="3" r:id="rId3"/><sheet name="Provenance" sheetId="4" r:id="rId4"/>`) {
		t.Errorf("the workbook lists its sheets in order: %s", book)
	}
	if !strings.Contains(parts["xl/worksheets/sheet1.xml"], ">Sales<") || !strings.Contains(parts["xl/worksheets/sheet2.xml"], ">Target sales<") {
		t.Error("each export is on its own sheet, under its own headings")
	}
	// A pivot's sheet is laid out as the pivot is shown: a subtotal under each
	// region, a grand total, and its months as dates shown as months.
	targetsSheet := parts["xl/worksheets/sheet2.xml"]
	if strings.Count(targetsSheet, ">Total<") < 2 || strings.Count(targetsSheet, ">Grand total<") != 1 || !strings.Contains(parts["xl/worksheets/sheet1.xml"], ">Grand total<") {
		t.Errorf("each pivot sheet has its subtotals and a grand total: %s", targetsSheet)
	}
	// Months are shown as months; the demo's first and last months are
	// partial, and the format marks them so, as the pivot does.
	if !strings.Contains(parts["xl/styles.xml"], `;mmm yyyy"/>`) || !strings.Contains(parts["xl/styles.xml"], `mmm yyyy&#34; (partial)&#34;`) {
		t.Errorf("months are shown as months, the partial ones marked: %s", parts["xl/styles.xml"])
	}
	provenance := parts["xl/worksheets/sheet4.xml"]
	// What stays in the workbook is said, as for a download.
	if !strings.Contains(provenance, ">Cell notes not in the file<") || !strings.Contains(provenance, ">Typed values not in the file<") {
		t.Errorf("the Provenance sheet says the sheet's notes and typed values are not in the file: %s", provenance)
	}
	if strings.Count(provenance, ">Exported by<") != 1 || strings.Count(provenance, ">Gridline version<") != 1 {
		t.Errorf("the Provenance sheet says once who ran it and when: %s", provenance)
	}
	if !strings.Contains(provenance, ">Run now of scheduled export: ") {
		t.Errorf("a Run now is named as one, not as the schedule's own run: %s", provenance)
	}
	if !strings.Contains(parts["xl/worksheets/sheet3.xml"], ">Target sales<") {
		t.Errorf("a view's sheet is headed with the grid's names: %s", parts["xl/worksheets/sheet3.xml"])
	}
	if strings.Count(provenance, ">Sheet<") != 3 || !strings.Contains(provenance, "DEMO.PUBLIC.SALES_TARGETS") || !strings.Contains(provenance, demoSource) {
		t.Errorf("the Provenance sheet describes each sheet: %s", provenance)
	}
	if entries, _ := os.ReadDir(folder); len(entries) != 1 {
		t.Fatalf("no temporary file is left: %v", entries)
	}
}

func TestPackSheetNamesAreOnesASpreadsheetAccepts(t *testing.T) {
	names := xlsxSheetNames([]string{"Region: pivot", "region  PIVOT", "", "Provenance", "A very long name that goes past thirty-one characters", "[Targets]/*?"})
	want := []string{"Region pivot", "region PIVOT (2)", "Sheet 3", "Provenance (2)", "A very long name that goes past", "Targets"}
	if strings.Join(names, "|") != strings.Join(want, "|") {
		t.Fatalf("got %q", names)
	}
}

// firstrun (round 36): the sheet read "Net sales by Region and Busines".
func TestALongSheetNameEndsAtAWord(t *testing.T) {
	for name, want := range map[string]string{
		"Net sales by region, monthly - Weekly":      "Net sales by region, monthly",
		"Net sales by Region and Business date":      "Net sales by Region",
		"Net sales by region - Weekly":               "Net sales by region - Weekly",
		"Net sales by region and by store, daily":    "Net sales by region",
		"Extraordinarilylongsinglewordwithoutspaces": "Extraordinarilylongsinglewordwi",
		"Pay Extraordinarilylongsingleword2026":      "Pay Extraordinarilylongsinglewo",
	} {
		if got := xlsxSheetNames([]string{name})[0]; got != want {
			t.Errorf("%q is named %q, not %q", name, got, want)
		}
	}
}

func TestAScheduledRunCutShortSaysHowManyRowsItWrote(t *testing.T) {
	dir := t.TempDir()
	folder := filepath.Join(dir, "Scheduled exports")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, logger, WithExportSchedules(filepath.Join(dir, "schedules.json"), folder))
	defer runtime.Close()
	send := func(method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"All rows","every":"day","at":"07:00","export":{"format":"csv","source":"`+demoSource+`","limit":100,"offset":0}}`)
	var schedule exportSchedule
	if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || created.Code != http.StatusCreated {
		t.Fatalf("created: %d %v", created.Code, err)
	}
	send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", "")
	var listed scheduleList
	for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		if err := json.NewDecoder(send(http.MethodGet, "/api/v1/export-schedules", "").Body).Decode(&listed); err != nil {
			t.Fatal(err)
		}
		if len(listed.Schedules) == 1 && listed.Schedules[0].LastOutcome != "" {
			break
		}
	}
	if got, want := listed.Schedules[0].LastOutcome, "Written, cut short at the row limit (5,000 rows)"; got != want {
		t.Fatalf("the rows written, not a limit the provider never reached: %q, want %q", got, want)
	}
}

func TestCountsAreWrittenWithThousandsSeparators(t *testing.T) {
	for count, want := range map[int64]string{0: "0", 999: "999", 1000: "1,000", 5000: "5,000", 1000000: "1,000,000", -12345: "-12,345"} {
		if got := groupDigits(count); got != want {
			t.Errorf("groupDigits(%d) = %q, want %q", count, got, want)
		}
	}
}

func TestAScheduleKeepsItsLatestRunsNewestFirst(t *testing.T) {
	store := newScheduleStore("", "", slog.New(slog.NewTextHandler(io.Discard, nil)))
	store.schedules = []exportSchedule{{ID: "s"}}
	start := time.Date(2026, 12, 1, 7, 30, 0, 0, time.UTC)
	for index := range maximumScheduleRuns + 3 {
		store.finish("s", start.Add(time.Duration(index)*time.Hour), 1500*time.Millisecond, scheduleRun{Outcome: "Written", Rows: int64(index), QueryID: fmt.Sprintf("q%d", index)})
	}
	runs := store.schedules[0].Runs
	if len(runs) != maximumScheduleRuns || runs[0].QueryID != fmt.Sprintf("q%d", maximumScheduleRuns+2) || runs[len(runs)-1].QueryID != "q3" || runs[0].DurationMs != 1500 {
		t.Fatalf("the latest %d runs, newest first: %+v", maximumScheduleRuns, runs)
	}
}

func TestAScheduledParquetPivotIsWritten(t *testing.T) {
	dir := t.TempDir()
	folder := filepath.Join(dir, "Scheduled exports")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, logger, WithExportSchedules(filepath.Join(dir, "schedules.json"), folder))
	defer runtime.Close()
	send := func(method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	pivot := `{"format":"parquet","pivot":{"source":"` + demoSource + `","rows":["region"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":500},"measureNames":["Sales"]}`
	created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Region parquet","every":"day","at":"07:00","export":`+pivot+`}`)
	var schedule exportSchedule
	if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || created.Code != http.StatusCreated {
		t.Fatalf("created: %d %v", created.Code, err)
	}
	send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", "")
	var listed scheduleList
	for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		if err := json.NewDecoder(send(http.MethodGet, "/api/v1/export-schedules", "").Body).Decode(&listed); err != nil {
			t.Fatal(err)
		}
		if len(listed.Schedules) == 1 && listed.Schedules[0].LastOutcome != "" {
			break
		}
	}
	got := listed.Schedules[0]
	if got.LastOutcome != "Written" || !strings.HasSuffix(got.LastFile, ".parquet") || got.LastRows != 6 {
		t.Fatalf("the Parquet file is written, not closed twice: %q %q %d rows", got.LastOutcome, got.LastFile, got.LastRows)
	}
	data, err := os.ReadFile(filepath.Join(folder, got.LastFile))
	if err != nil || !bytes.HasPrefix(data, []byte("PAR1")) || !bytes.HasSuffix(data, []byte("PAR1")) {
		t.Fatalf("a whole Parquet file: %d bytes, %v", len(data), err)
	}
}

func TestADeletedSchedulesRunsStayInQueryHistory(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "schedules.json")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	store := newScheduleStore(path, dir, logger)
	ran, _ := store.add(exportSchedule{Name: "Monday pack", Every: "day", At: "07:00"})
	never, _ := store.add(exportSchedule{Name: "Never ran", Every: "day", At: "07:00"})
	store.finish(ran.ID, time.Date(2026, 12, 21, 7, 0, 0, 0, time.UTC), 7700*time.Millisecond, scheduleRun{Outcome: "Written", Rows: 26, QueryID: "q1"})
	for _, id := range []string{ran.ID, never.ID} {
		if removed, err := store.remove(id); err != nil || !removed {
			t.Fatalf("removed: %v %v", removed, err)
		}
	}
	ended := newScheduleStore(path, dir, logger).endedRuns()
	if len(ended) != 1 || ended[0].Name != "Monday pack" || len(ended[0].Runs) != 1 || ended[0].Runs[0].QueryID != "q1" || ended[0].Deleted.IsZero() {
		t.Fatalf("a deleted schedule's runs are kept across a restart, and one that never ran leaves none: %+v", ended)
	}
	for index := 0; index < maximumEndedSchedules+3; index++ {
		added, _ := store.add(exportSchedule{Name: fmt.Sprintf("S%d", index), Every: "day", At: "07:00"})
		store.finish(added.ID, time.Now(), time.Second, scheduleRun{Outcome: "Written"})
		_, _ = store.remove(added.ID)
	}
	if ended := store.endedRuns(); len(ended) != maximumEndedSchedules || ended[0].Name != fmt.Sprintf("S%d", maximumEndedSchedules+2) {
		t.Fatalf("at most %d kept, the latest first: %d %q", maximumEndedSchedules, len(ended), ended[0].Name)
	}
}

func TestAScheduleKeepsWhereItCameFromAndCanBeUpdated(t *testing.T) {
	dir := t.TempDir()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, logger, WithExportSchedules(filepath.Join(dir, "schedules.json"), filepath.Join(dir, "out")))
	defer runtime.Close()
	send := func(method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	pivot := func(measure string) string {
		return `{"format":"csv","pivot":{"source":"` + demoSource + `","rows":["region"],"columns":[],"measures":[{"function":"sum","column":"` + measure + `"}],"limit":500}}`
	}
	created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Daily","every":"day","at":"07:00","origin":"sheet-1","fingerprint":"abc123","export":`+pivot("net_sales")+`}`)
	var schedule exportSchedule
	if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || schedule.Origin != "sheet-1" || schedule.Fingerprint != "abc123" {
		t.Fatalf("origin kept: %d %+v %v", created.Code, schedule.scheduleOrigin, err)
	}
	odd := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Odd","every":"day","at":"07:00","origin":"sheet 1<","fingerprint":"x","export":`+pivot("net_sales")+`}`)
	var oddSchedule exportSchedule
	if err := json.NewDecoder(odd.Body).Decode(&oddSchedule); err != nil || oddSchedule.Origin != "" || oddSchedule.Fingerprint != "" {
		t.Fatalf("an origin that is not a plain token is dropped: %+v", oddSchedule.scheduleOrigin)
	}
	updated := send(http.MethodPut, "/api/v1/export-schedules/"+schedule.ID+"/request", `{"fingerprint":"def456","export":`+strings.Replace(pivot("gross_sales"), `"csv"`, `"xlsx"`, 1)+`}`)
	if updated.Code != http.StatusOK {
		t.Fatalf("updated: %d %s", updated.Code, updated.Body)
	}
	var saved exportSchedule
	if err := json.NewDecoder(updated.Body).Decode(&saved); err != nil {
		t.Fatal(err)
	}
	if saved.Fingerprint != "def456" || saved.Origin != "sheet-1" || saved.Request.Pivot == nil || saved.Request.Pivot.Measures[0].Column != "gross_sales" || saved.Request.Format != "csv" || saved.Name != "Daily" || saved.At != "07:00" {
		t.Fatalf("the new pivot, the schedule's own file type, name and time: %+v", saved)
	}
	sheet := 3
	body, _ := json.Marshal(scheduleUpdateRequest{Sheet: &sheet, Fingerprint: "x", Export: exportRequest{}})
	if response := send(http.MethodPut, "/api/v1/export-schedules/"+schedule.ID+"/request", strings.Replace(string(body), `"export":{}`, `"export":`+pivot("net_sales"), 1)); response.Code != http.StatusNotFound {
		t.Fatalf("a sheet that is not there: %d %s", response.Code, response.Body)
	}
	if response := send(http.MethodPut, "/api/v1/export-schedules/nope/request", `{"export":`+pivot("net_sales")+`}`); response.Code != http.StatusNotFound {
		t.Fatalf("a schedule that is gone: %d", response.Code)
	}
}

// Two runs in the same minute (the 07:00 run and a Run now) each keep their
// file: the second takes the next free name instead of replacing the first.
func TestRunsInTheSameMinuteKeepTheirOwnFiles(t *testing.T) {
	folder := t.TempDir()
	write := func(text string) string {
		temp := filepath.Join(folder, ".gridline-"+text)
		if err := os.WriteFile(temp, []byte(text), 0o600); err != nil {
			t.Fatal(err)
		}
		return temp
	}
	names := []string{}
	for _, text := range []string{"first", "second", "third"} {
		name, err := placeRunFile(folder, write(text), "Pack 2026-12-28 0700.xlsx")
		if err != nil {
			t.Fatal(err)
		}
		names = append(names, name)
	}
	if strings.Join(names, "|") != "Pack 2026-12-28 0700.xlsx|Pack 2026-12-28 0700 (2).xlsx|Pack 2026-12-28 0700 (3).xlsx" {
		t.Fatalf("each run gets its own name: %q", names)
	}
	if data, _ := os.ReadFile(filepath.Join(folder, names[0])); string(data) != "first" {
		t.Fatalf("the first run's file is kept: %q", data)
	}
}

func TestAScheduledFileNamesItsSheetAfterTheScheduleWhenTheTabKeptTheAppsName(t *testing.T) {
	for _, test := range []struct{ sheet, want string }{
		{"Pivot (2)", "Weekly revenue by region"},
		{"Pivot", "Weekly revenue by region"},
		{"Worksheet 3", "Weekly revenue by region"},
		{"", "Weekly revenue by region"},
		{"Region pivot", "Region pivot"},
		{"Pivot of regions", "Pivot of regions"},
	} {
		schedule := exportSchedule{Name: "Weekly revenue by region", Sheet: test.sheet}
		if got := schedule.sheetNames()[0]; got != test.want {
			t.Errorf("tab %q: sheet %q, want %q", test.sheet, got, test.want)
		}
	}
}

// hr (round 32): the card listed "Pivot (3)" and "Pivot (2)", and the file's
// tabs were "MoM pack" and "Pivot (2)".
func TestAPackNamesEachTabAfterItsOwnSheet(t *testing.T) {
	for _, test := range []struct {
		sheet string
		more  []string
		want  []string
	}{
		{"Pivot (3)", []string{"Pivot (2)"}, []string{"Pivot (3)", "Pivot (2)"}},
		{"Pay: bands/2026", []string{"pay bands 2026"}, []string{"Pay bands 2026", "pay bands 2026 (2)"}},
		// Saved before the sheet's name was kept.
		{"", []string{"Pivot (2)"}, []string{"MoM pack", "Pivot (2)"}},
	} {
		schedule := exportSchedule{Name: "MoM pack", Sheet: test.sheet}
		for _, name := range test.more {
			schedule.Sheets = append(schedule.Sheets, scheduleSheet{Name: name})
		}
		if got := schedule.sheetNames(); !slices.Equal(got, test.want) {
			t.Errorf("tabs = %q, want %q", got, test.want)
		}
	}
}

func TestAScheduledRunAndARunNowAreNamedApart(t *testing.T) {
	schedule := exportSchedule{Name: "West sales"}
	local := application{}
	if got := local.scheduleRunner(schedule, false); got != "scheduled export: West sales" {
		t.Errorf("at its time: %q", got)
	}
	if got := local.scheduleRunner(schedule, true); got != "Run now of scheduled export: West sales" {
		t.Errorf("Run now: %q", got)
	}
	hosted := application{hosted: newHostedSchedules(nil, "demo data"), runCtx: withPrincipal(context.Background(), Principal{ID: "BEN"})}
	if got := hosted.scheduleRunner(schedule, true); got != "BEN (Run now of scheduled export: West sales)" {
		t.Errorf("on a server the person is named: %q", got)
	}
}

// steward (round 23): a schedule did not say who made it.
func TestAScheduleRecordsWhoMadeIt(t *testing.T) {
	app := application{}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/export-schedules", nil)
	if got := app.scheduleOwner(request); got != "" {
		t.Errorf("on demo data no one is named: %q", got)
	}
	person := request.WithContext(withPrincipal(request.Context(), Principal{ID: "ana@example.com"}))
	if got := app.scheduleOwner(person); got != "ana@example.com" {
		t.Errorf("a verified person is recorded: %q", got)
	}
}

// supply (round 24): a run was listed as "Written, 87 rows" for 86 rows
// and a total line, which its email counted apart.
func TestARunIsListedWithItsDataRowsNotItsTotalLines(t *testing.T) {
	dir := t.TempDir()
	folder := filepath.Join(dir, "exports")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, logger, WithExportSchedules(filepath.Join(dir, "schedules.json"), folder))
	defer runtime.Close()
	send := func(method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	pivot := `{"format":"xlsx","pivot":{"source":"` + demoSource + `","rows":["region"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":500},"measureNames":["Sales"],"pivotOptions":{"grandTotals":true}}`
	created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Regions","every":"day","at":"07:00","export":`+pivot+`}`)
	var schedule exportSchedule
	if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || created.Code != http.StatusCreated {
		t.Fatalf("created: %d %v", created.Code, err)
	}
	send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", "")
	var listed scheduleList
	for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		if err := json.NewDecoder(send(http.MethodGet, "/api/v1/export-schedules", "").Body).Decode(&listed); err != nil {
			t.Fatal(err)
		}
		if len(listed.Schedules) == 1 && listed.Schedules[0].LastOutcome != "" {
			break
		}
	}
	if len(listed.Schedules) != 1 || listed.Schedules[0].LastOutcome != "Written" || listed.Schedules[0].LastRows != 6 {
		t.Fatalf("six regions, not their total line: %+v", listed.Schedules)
	}
}

// steward (round 24): a schedule's run log kept no record of the columns a
// run sent, so a column restricted after a run could not be traced.
func TestARunNamesTheColumnsItSent(t *testing.T) {
	labels := map[string]string{"region": "Region", "net_sales": "Net sales", "status": "Status"}
	rows := model.ExportTicket{Spec: model.QuerySpec{Columns: []string{"region", "net_sales"}}, Labels: labels}
	if got := sentColumns(rows); !slices.Equal(got, []string{"Region", "Net sales"}) {
		t.Errorf("rows: %v", got)
	}
	pivot := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}, {Function: "average", Column: "net_sales"}}}, Labels: labels}
	if got := sentColumns(pivot); !slices.Equal(got, []string{"Region", "Status", "Net sales"}) {
		t.Errorf("pivot, each field once: %v", got)
	}
	// supply (round 25): a compared table's value and a value shown against it
	// are in the file, and were missing from the run's columns.
	pivot.PivotOptions.Values = []model.PivotExportValue{{Measure: 0, Name: "Net sales"}, {Measure: 2, Name: "Target sales"}, {Measure: 0, Name: "Var %", Kind: "percent_difference", CompareTo: 2}}
	if got := sentColumns(pivot); !slices.Equal(got, []string{"Region", "Status", "Net sales", "Target sales", "Var %"}) {
		t.Errorf("pivot, as the file heads its values: %v", got)
	}
	if got := appendNew([]string{"Region"}, []string{"Region", "Status", ""}); !slices.Equal(got, []string{"Region", "Status"}) {
		t.Errorf("a pack's sheets add only new names: %v", got)
	}
}

func TestOnlyFilesThatCannotHoldTheirRecordGetOneBeside(t *testing.T) {
	for format, wanted := range map[string]int{"csv": 2, "tsv": 2, "jsonl": 2, "xlsx": 1, "parquet": 1} {
		dir := t.TempDir()
		folder := filepath.Join(dir, "Scheduled exports")
		runtime := NewRuntime(demo.Provider{}, "demo", false, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), WithExportSchedules(filepath.Join(dir, "schedules.json"), folder))
		send := func(method, path, body string) *httptest.ResponseRecorder {
			request := httptest.NewRequest(method, path, strings.NewReader(body))
			request.Header.Set("Content-Type", "application/json")
			recorder := httptest.NewRecorder()
			runtime.Handler.ServeHTTP(recorder, request)
			return recorder
		}
		created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Rows","every":"day","at":"07:00","export":{"format":"`+format+`","source":"`+demoSource+`","limit":100,"offset":0,"columns":["order_id","region"]}}`)
		var schedule exportSchedule
		if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || created.Code != http.StatusCreated {
			t.Fatalf("%s created: %d %v", format, created.Code, err)
		}
		send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", "")
		var listed scheduleList
		for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
			if err := json.NewDecoder(send(http.MethodGet, "/api/v1/export-schedules", "").Body).Decode(&listed); err != nil {
				t.Fatal(err)
			}
			if len(listed.Schedules) == 1 && listed.Schedules[0].LastOutcome != "" {
				break
			}
		}
		entries, _ := os.ReadDir(folder)
		if len(entries) != wanted {
			t.Errorf("%s: %d files, want %d: %v", format, len(entries), wanted, entries)
		}
		if format == "jsonl" {
			data, _ := os.ReadFile(filepath.Join(folder, listed.Schedules[0].LastFile))
			for _, line := range strings.Split(strings.TrimSpace(string(data)), "\n") {
				if row := map[string]any{}; json.Unmarshal([]byte(line), &row) != nil || len(row) != 2 {
					t.Fatalf("every line of the file is still a row: %q", line)
				}
			}
		}
		runtime.Close()
	}
}
