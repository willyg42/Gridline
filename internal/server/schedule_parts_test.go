package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
)

// scheduleClient is a server with schedules in dir, and a way to ask it.
func scheduleClient(t *testing.T, dir string) (Runtime, func(method, path, body string) (*httptest.ResponseRecorder, exportSchedule)) {
	t.Helper()
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), WithExportSchedules(filepath.Join(dir, "schedules.json"), filepath.Join(dir, "out")))
	return runtime, func(method, path, body string) (*httptest.ResponseRecorder, exportSchedule) {
		response := do(runtime.Handler, "", method, "/api/v1/export-schedules"+path, body)
		var schedule exportSchedule
		_ = json.Unmarshal(response.Body.Bytes(), &schedule)
		return response, schedule
	}
}

func listed(t *testing.T, send func(method, path, body string) (*httptest.ResponseRecorder, exportSchedule), id string) exportSchedule {
	t.Helper()
	response, _ := send(http.MethodGet, "", "")
	var list scheduleList
	if err := json.Unmarshal(response.Body.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	for _, schedule := range list.Schedules {
		if schedule.ID == id {
			return schedule
		}
	}
	t.Fatalf("no schedule %s", id)
	return exportSchedule{}
}

func viewOf(columns, extra string) string {
	return `{"format":"xlsx","source":"` + demoSource + `","columns":[` + columns + `]` + extra + `}`
}

func TestAScheduleKeepsTheSavedViewItWasMadeFrom(t *testing.T) {
	dir := t.TempDir()
	runtime, send := scheduleClient(t, dir)
	_, schedule := send(http.MethodPost, "", `{"name":"Leaders","every":"month","monthDay":1,"at":"07:00","origin":"sheet-1","fingerprint":"abc","view":{"id":"v-1","name":" Leaders ","print":"p1"},"export":`+viewOf(`"region"`, "")+`}`)
	if schedule.View == nil || *schedule.View != (scheduleView{ID: "v-1", Name: "Leaders", Print: "p1"}) {
		t.Fatalf("the view is kept: %+v", schedule.View)
	}
	_, odd := send(http.MethodPost, "", `{"name":"Odd","every":"day","at":"07:00","origin":"sheet-1","fingerprint":"abc","view":{"id":"v 1<","name":"X","print":"p1"},"export":`+viewOf(`"region"`, "")+`}`)
	if odd.View != nil || odd.Origin != "sheet-1" {
		t.Fatalf("a view not named plainly is dropped, its origin not: %+v", odd.scheduleOrigin)
	}
	runtime.Close()
	runtime, send = scheduleClient(t, dir)
	defer runtime.Close()
	if after := listed(t, send, schedule.ID); after.View == nil || after.View.Print != "p1" {
		t.Fatalf("and after a restart: %+v", after.View)
	}
	_, updated := send(http.MethodPut, "/"+schedule.ID+"/request", `{"fingerprint":"def","view":{"id":"v-1","name":"Leaders","print":"p2"},"export":`+viewOf(`"region","status"`, "")+`}`)
	if updated.View == nil || updated.View.Print != "p2" || updated.Fingerprint != "def" {
		t.Fatalf("the view as saved now: %+v", updated.scheduleOrigin)
	}
	if _, updated = send(http.MethodPut, "/"+schedule.ID+"/request", `{"fingerprint":"ghi","export":`+viewOf(`"region"`, "")+`}`); updated.View != nil {
		t.Fatalf("a view not saved clears it: %+v", updated.View)
	}
}

// hr (round 33): once the page was loaded again, nothing knew what a
// restriction had taken out of a schedule, so nothing offered it back.
func TestAScheduleKeepsWhatARestrictionTookOut(t *testing.T) {
	dir := t.TempDir()
	runtime, send := scheduleClient(t, dir)
	_, schedule := send(http.MethodPost, "", `{"name":"Txn book","every":"day","at":"07:00","origin":"sheet-1","fingerprint":"abc","export":`+viewOf(`"region","transactions","net_sales"`, "")+`}`)
	path := "/" + schedule.ID + "/request"
	change := func(columns, restricted, what string) exportSchedule {
		t.Helper()
		response, saved := send(http.MethodPut, path, `{"fingerprint":"after",`+what+`,"export":`+viewOf(columns, `,"restrictedColumns":[`+restricted+`]`)+`}`)
		if response.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", what, response.Code, response.Body)
		}
		return saved
	}
	column := func(key string) string { return `{"source":"` + demoSource + `","column":"` + key + `"}` }
	restrict := func(body string) {
		t.Helper()
		if response, _ := send(http.MethodPut, "/restrictions", `{"source":"`+demoSource+`",`+body+`}`); response.Code != http.StatusNoContent {
			t.Fatalf("%s: %d", body, response.Code)
		}
	}
	change(`"region","net_sales"`, `"transactions"`, `"leftOut":`+column("transactions"))
	restrict(`"restrict":["transactions"]`)
	saved := change(`"region"`, `"transactions","net_sales"`, `"leftOut":`+column("net_sales"))
	restrict(`"restrict":["net_sales"]`)
	if saved.LeftOut == nil || len(saved.LeftOut.Columns) != 2 || len(saved.LeftOut.Request.Columns) != 3 || saved.LeftOut.Fingerprint != "abc" {
		t.Fatalf("both are kept, with the export before the first: %+v", saved.LeftOut)
	}
	runtime.Close()
	runtime, send = scheduleClient(t, dir)
	defer runtime.Close()
	restrict(`"lift":["transactions"]`)
	now := listed(t, send, schedule.ID)
	if got := now.LeftOut; got == nil || len(got.Request.RestrictedColumns) != 1 || got.Request.RestrictedColumns[0] != "net_sales" {
		t.Fatalf("the export to go back to knows what is restricted now: %+v", got)
	}
	saved = change(`"region","transactions"`, `"net_sales"`, `"putBack":`+column("transactions"))
	if saved.LeftOut == nil || len(saved.LeftOut.Columns) != 1 || len(saved.Request.Columns) != 2 {
		t.Fatalf("one is back, the other still out: %+v", saved)
	}
	restrict(`"lift":["net_sales"]`)
	if saved = change(`"region","transactions","net_sales"`, ``, `"putBack":`+column("net_sales")); saved.LeftOut != nil || len(saved.Request.Columns) != 3 {
		t.Fatalf("both are back: %+v", saved)
	}
}

func TestAPartHeldBackIsNotSent(t *testing.T) {
	runtime, send := scheduleClient(t, t.TempDir())
	defer runtime.Close()
	_, schedule := send(http.MethodPost, "", `{"name":"Pay","sheet":"Pay bands","every":"day","at":"07:00","export":`+viewOf(`"net_sales"`, "")+`}`)
	hold := `"whole":true,"leftOut":{"source":"` + demoSource + `","column":"net_sales"},"export":{}`
	response, saved := send(http.MethodPut, "/"+schedule.ID+"/request", `{`+hold+`}`)
	if response.Code != http.StatusOK || !saved.heldBack() || !saved.Next.IsZero() || len(saved.Request.Columns) != 1 {
		t.Fatalf("with nothing else the schedule is paused, its export kept: %d %+v", response.Code, saved)
	}
	if now := listed(t, send, schedule.ID); !now.Next.IsZero() || len(now.Restricted) != 0 {
		t.Fatalf("it has no next run, and sends nothing restricted: %+v", now)
	}
	if response, _ := send(http.MethodPost, "/"+schedule.ID+"/run", ""); response.Code != http.StatusConflict {
		t.Fatalf("Run now says why not: %d", response.Code)
	}
	if response, _ := send(http.MethodPost, "/"+schedule.ID+"/sheets", `{"sheet":"Regions","export":`+viewOf(`"region"`, "")+`}`); response.Code != http.StatusOK {
		t.Fatalf("a second sheet: %d %s", response.Code, response.Body)
	}
	now := listed(t, send, schedule.ID)
	if sent := now.sending(); now.heldBack() || now.Next.IsZero() || sent.Sheet != "Regions" || len(sent.Sheets) != 0 || sent.Request.Columns[0] != "region" {
		t.Fatalf("with another sheet it runs, and sends that one: %+v", sent)
	}
	_, saved = send(http.MethodPut, "/"+schedule.ID+"/request", `{"putBack":{"source":"`+demoSource+`","column":"net_sales"},"export":`+viewOf(`"net_sales"`, "")+`}`)
	if saved.LeftOut != nil || len(saved.sending().Sheets) != 1 {
		t.Fatalf("put back, both are sent: %+v", saved.LeftOut)
	}
}

// A schedule held back by a restriction is not due, on a hosted deployment as
// on one computer, and the audit log says when that begins and ends.
func TestAScheduleHeldBackIsNeverDueAndTheAuditLogSaysSo(t *testing.T) {
	made := time.Date(2026, 12, 1, 6, 0, 0, 0, time.UTC)
	free := exportSchedule{ID: "a", Name: "Pay", Every: "day", At: "07:00", Created: made}
	held := free
	held.LeftOut = &scheduleLeftOut{Whole: true, Columns: []leftOutColumn{{Source: "DB.HR", Column: "pay"}}}
	later := made.Add(48 * time.Hour)
	if _, due := dueSince(free, later); !due {
		t.Fatal("a schedule with nothing held back is due")
	}
	if _, due := dueSince(held, later); due || !nextRun(held, made).IsZero() {
		t.Fatal("a schedule held back is due")
	}
	event, first := scheduleChangeEvent(free, held, true)
	if !first || !strings.Contains(event.Detail, "held back while a column is restricted") {
		t.Fatalf("holding back: %+v", event)
	}
	event, first = scheduleChangeEvent(held, free, true)
	if !first || !strings.Contains(event.Detail, "no longer held back by a restriction") {
		t.Fatalf("sending again: %+v", event)
	}
}
