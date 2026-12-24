package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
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
		"name the scheduled export":                     {Name: " ", Every: "day", At: "07:00"},
		"choose every day, every weekday or every week": {Name: "Pack", Every: "month", At: "07:00"},
		"choose the day of the week":                    {Name: "Pack", Every: "week", Weekday: 7, At: "07:00"},
		"give the time as hours and minutes":            {Name: "Pack", Every: "day", At: "25:00"},
		"at most 80 characters":                         {Name: strings.Repeat("x", 81), Every: "day", At: "07:00"},
	}
	for want, schedule := range cases {
		if err := validateSchedule(&schedule); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%q: got %v", want, err)
		}
	}
	good := exportSchedule{Name: "  Monday pack ", Every: "day", Weekday: 3, At: "07:00"}
	if err := validateSchedule(&good); err != nil || good.Name != "Monday pack" || good.Weekday != 0 {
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
	deadline := time.Now().Add(20 * time.Second)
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
	entries, _ := os.ReadDir(folder)
	if len(entries) != 1 {
		t.Fatalf("no temporary file is left: %v", entries)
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
	app.runSchedule(schedule)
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
