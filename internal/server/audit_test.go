package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// failingAudit is an audit log whose table can be taken away.
type failingAudit struct {
	*fileAuditRepository
	broken bool
}

func (repository *failingAudit) Append(ctx context.Context, event model.AuditEvent) error {
	if repository.broken {
		return errors.New("insufficient privileges")
	}
	return repository.fileAuditRepository.Append(ctx, event)
}

func auditedApp(t *testing.T) (http.Handler, *failingAudit, *auditLog) {
	t.Helper()
	memory, _ := newFileAuditRepository("")
	repository := &failingAudit{fileAuditRepository: memory}
	app := identityApp()
	app.audit = newAuditLog(repository, []string{"carla"})
	app.workbooks = newWorkbookStore(newMemoryWorkbookRepository(100))
	handler := app.routes()
	t.Cleanup(app.audit.Close)
	t.Cleanup(app.workbooks.Close)
	return handler, repository, app.audit
}

func readAudit(t *testing.T, handler http.Handler, person, query string) auditPage {
	t.Helper()
	response := do(handler, person, http.MethodGet, "/api/v1/audit"+query, "")
	var page auditPage
	if err := json.Unmarshal(response.Body.Bytes(), &page); err != nil || response.Code != http.StatusOK {
		t.Fatalf("audit: %d %s", response.Code, response.Body.String())
	}
	return page
}

func actionsOf(events []model.AuditEvent) []string {
	var out []string
	for _, event := range events {
		out = append(out, event.Action)
	}
	return out
}

func TestAnExportIsInTheAuditLogWithoutItsValues(t *testing.T) {
	handler, _, _ := auditedApp(t)
	body := `{"source":"` + demoSource + `","fileName":"west","format":"csv","columns":["region","status"],"filters":[{"column":"region","operator":"equals","value":"Midwest"}],"restrictedColumns":["region"]}`
	created := do(handler, "ana", http.MethodPost, "/api/v1/exports", body)
	var ticket exportResponse
	if err := json.Unmarshal(created.Body.Bytes(), &ticket); err != nil || created.Code != http.StatusCreated {
		t.Fatalf("export: %d %s", created.Code, created.Body.String())
	}
	if file := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+ticket.ID+"/download", ""); file.Code != http.StatusOK {
		t.Fatalf("download: %d %s", file.Code, file.Body.String())
	}
	page := readAudit(t, handler, "ana", "")
	if got := actionsOf(page.Events); !slices.Equal(got, []string{model.AuditExportFinish, model.AuditExportAsk}) {
		t.Fatalf("events = %v", got)
	}
	finished := page.Events[0]
	if finished.Person != "ana" || finished.Source != demoSource || finished.Rows == nil || finished.Outcome == "" || !strings.Contains(finished.Detail, "filtered by region") || len(finished.Restricted) != 1 || !strings.HasPrefix(finished.Restricted[0], "region: ") {
		t.Fatalf("finished = %+v", finished)
	}
	if whole, _ := json.Marshal(page); strings.Contains(string(whole), "Midwest") {
		t.Fatalf("a filter's value is in the log: %s", whole)
	}
}

func TestOnlyReviewersSeeEverybodysEvents(t *testing.T) {
	handler, _, _ := auditedApp(t)
	for _, person := range []string{"ana", "ben"} {
		if response := do(handler, person, http.MethodPost, "/api/v1/audit/restrictions", `{"source":"DB.S.T","columns":["PAY"]}`); response.Code != http.StatusNoContent {
			t.Fatalf("restrict: %d %s", response.Code, response.Body.String())
		}
	}
	if page := readAudit(t, handler, "ana", "?person=ben"); page.Reviewer || len(page.Events) != 0 {
		t.Fatalf("ana read ben's events: %+v", page)
	}
	if page := readAudit(t, handler, "ana", ""); len(page.Events) != 1 || page.Events[0].Person != "ana" {
		t.Fatalf("ana's own = %+v", page)
	}
	if page := readAudit(t, handler, "carla", "?person=BE&source=s.t&action=column.restrict"); !page.Reviewer || len(page.Events) != 1 || page.Events[0].Person != "ben" {
		t.Fatalf("carla's = %+v", page)
	}
	first := readAudit(t, handler, "carla", "?limit=1")
	second := readAudit(t, handler, "carla", "?limit=1&before="+first.Next)
	if first.Next == "" || second.Next != "" || second.Events[0].ID == first.Events[0].ID {
		t.Fatalf("pages = %+v %+v", first, second)
	}
	for _, bad := range []string{"?limit=0", "?limit=5000", "?action=all", "?from=today", "?before=xyz"} {
		if response := do(handler, "carla", http.MethodGet, "/api/v1/audit"+bad, ""); response.Code != http.StatusBadRequest {
			t.Fatalf("%s: %d", bad, response.Code)
		}
	}
}

func TestActionsThatExposeAreRefusedWhenTheLogCannotBeWritten(t *testing.T) {
	handler, repository, log := auditedApp(t)
	workbook := createWorkbook(t, handler, "ana", "Plan")
	shares := "/api/v1/workbooks/" + workbook.ID + "/shares"
	if response := do(handler, "ana", http.MethodPut, shares, `{"people":["BEN"]}`); response.Code/100 != 2 {
		t.Fatalf("share: %d %s", response.Code, response.Body.String())
	}
	repository.broken = true
	refused := []struct{ method, path, body string }{
		{http.MethodPost, "/api/v1/exports", `{"source":"` + demoSource + `","fileName":"x","format":"csv"}`},
		{http.MethodPost, "/api/v1/audit/restrictions", `{"lift":true,"source":"T","columns":["PAY"]}`},
		{http.MethodPut, shares, `{"people":["BEN","DAN"]}`},
		{http.MethodDelete, "/api/v1/workbooks/" + workbook.ID, ""},
	}
	for _, each := range refused {
		if response := do(handler, "ana", each.method, each.path, each.body); response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), "was not done") {
			t.Fatalf("%s %s: %d %s", each.method, each.path, response.Code, response.Body.String())
		}
	}
	// What only holds data back goes on, and is written once the table is there again.
	if response := do(handler, "ana", http.MethodPost, "/api/v1/audit/restrictions", `{"source":"T","columns":["PAY"]}`); response.Code != http.StatusNoContent {
		t.Fatalf("restrict: %d", response.Code)
	}
	if response := do(handler, "ana", http.MethodPut, shares, `{"people":[]}`); response.Code/100 != 2 {
		t.Fatalf("ending a share: %d %s", response.Code, response.Body.String())
	}
	if page := readAudit(t, handler, "carla", ""); !strings.Contains(page.Trouble, "waiting to be written: 2") {
		t.Fatalf("trouble = %q", page.Trouble)
	}
	if page := readAudit(t, handler, "ana", ""); page.Trouble != "" {
		t.Fatalf("only reviewers are told: %q", page.Trouble)
	}
	repository.broken = false
	log.retry()
	page := readAudit(t, handler, "carla", "")
	if got := actionsOf(page.Events); page.Trouble != "" || !slices.Equal(got, []string{model.AuditWorkbookShare, model.AuditRestrict, model.AuditWorkbookShare}) {
		t.Fatalf("after: %q %v", page.Trouble, got)
	}
}

func TestADeploymentWithoutAnAuditLogSaysSo(t *testing.T) {
	handler := identityApp().routes()
	if response := do(handler, "ana", http.MethodGet, "/api/v1/audit", ""); response.Code != http.StatusNotFound {
		t.Fatalf("code = %d", response.Code)
	}
}

func TestReviewersAreReadAsSnowflakeReadsNames(t *testing.T) {
	names, err := ParseReviewers(` ana, "Ben Cole" ,, ANA `)
	if err != nil || !slices.Equal(names, []string{"ANA", "Ben Cole"}) {
		t.Fatalf("names = %v, %v", names, err)
	}
	if _, err := ParseReviewers(`"ana`); err == nil {
		t.Fatal("a quote without its pair must be refused")
	}
}

func TestTheAuditFileIsReadBackAfterARestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "audit.jsonl")
	first, _ := newFileAuditRepository(path)
	event := model.AuditEvent{ID: "e1", At: time.Now().UTC(), Person: "ana", Action: model.AuditRestrict}
	for range 2 { // a second try of the same event is not a second event
		if err := first.Append(context.Background(), event); err != nil {
			t.Fatal(err)
		}
	}
	again, err := newFileAuditRepository(path)
	if err != nil {
		t.Fatal(err)
	}
	if events, _ := again.List(context.Background(), model.AuditFilter{Limit: 10}); len(events) != 1 || events[0].ID != "e1" {
		t.Fatalf("events = %+v", events)
	}
}

func TestTheHostedDemoLetsOneChooseOnlyItsPeople(t *testing.T) {
	dir := t.TempDir()
	open := func() Runtime {
		options, err := DemoHostedOptions(dir)
		if err != nil {
			t.Fatal(err)
		}
		return NewDemoHostedRuntime(slog.New(slog.NewTextHandler(io.Discard, nil)), options...)
	}
	runtime := open()
	as := func(person, method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		request.AddCookie(&http.Cookie{Name: demoPersonCookie, Value: person})
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	if err := runtime.RecordStart("test"); err != nil {
		t.Fatal(err)
	}
	if response := as("", http.MethodPost, "/api/v1/demo-person", `{"name":"BEN_COLE"}`); response.Code != http.StatusNoContent || !strings.Contains(response.Header().Get("Set-Cookie"), "BEN_COLE") {
		t.Fatalf("choose: %d %s", response.Code, response.Body.String())
	}
	if response := as("", http.MethodPost, "/api/v1/demo-person", `{"name":"ROOT"}`); response.Code != http.StatusBadRequest {
		t.Fatalf("a stranger: %d", response.Code)
	}
	if body := as("ROOT", http.MethodGet, "/api/v1/connection", "").Body.String(); !strings.Contains(body, `"person":"ANA_RUIZ"`) {
		t.Fatalf("an unknown name is the first person: %s", body)
	}
	created := as("BEN_COLE", http.MethodPost, "/api/v1/workbooks", `{"name":"Plan","content":`+sampleWorkbook+`}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", created.Code, created.Body.String())
	}
	runtime.Close()
	runtime = open()
	defer runtime.Close()
	if body := as("BEN_COLE", http.MethodGet, "/api/v1/workbooks", "").Body.String(); !strings.Contains(body, "Plan") {
		t.Fatalf("the workbook is gone after a restart: %s", body)
	}
	if body := as(DemoReviewer, http.MethodGet, "/api/v1/audit", "").Body.String(); !strings.Contains(body, "Server started") {
		t.Fatalf("the start is not in the log: %s", body)
	}
}
