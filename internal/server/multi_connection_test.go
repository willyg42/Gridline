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
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
	"github.com/willyg42/gridline/internal/snowflake"
)

// namedProvider answers with the one table its account has, so a test can tell
// which connection a request ran on.
type namedProvider struct {
	demo.Provider
	table  string
	closed bool
	// warehouse stands in for this account's stage; each connection has its own.
	warehouse *stagedWarehouse
}

func (provider *namedProvider) Close() error { provider.closed = true; return nil }

func (provider *namedProvider) Sources(context.Context) ([]model.DataSource, error) {
	return []model.DataSource{{Identifier: provider.table, Table: provider.table}}, nil
}

func (provider *namedProvider) SourceColumns(context.Context, string) ([]model.Column, error) {
	return nil, nil
}

func twoConnectionApp(t *testing.T) (http.Handler, *connectionManager, map[string]*namedProvider) {
	t.Helper()
	manager, _, _ := testManager(t, false)
	manager.provider = &namedProvider{table: "PRIMARY_TABLE", warehouse: newStagedWarehouse()}
	opened := map[string]*namedProvider{}
	manager.open = func(settings snowflake.Settings) (model.TableProvider, error) {
		provider := &namedProvider{table: strings.ToUpper(settings.Account) + "_TABLE", warehouse: newStagedWarehouse()}
		opened[settings.Account] = provider
		return provider, nil
	}
	app := application{connections: manager, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	app.staged = newStagedExportStore(newMemoryStagedRepository(10))
	t.Cleanup(app.staged.Close)
	return app.routes(), manager, opened
}

func addConnection(t *testing.T, handler http.Handler, account string) extraConnectionView {
	t.Helper()
	body, _ := json.Marshal(connectionRequest{Account: account, User: "ada", AuthMethod: "external_browser", Database: "D"})
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/v1/connections", bytes.NewReader(body)))
	if response.Code != http.StatusCreated {
		t.Fatalf("add: %d %s", response.Code, response.Body.String())
	}
	var view extraConnectionView
	if err := json.Unmarshal(response.Body.Bytes(), &view); err != nil {
		t.Fatal(err)
	}
	return view
}

func sourcesOn(handler http.Handler, connection string) (int, string) {
	request := httptest.NewRequest(http.MethodGet, "/api/v1/sources", nil)
	if connection != "" {
		request.Header.Set(connectionHeader, connection)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response.Code, response.Body.String()
}

func TestAnAddedConnectionAnswersRequestsThatNameIt(t *testing.T) {
	handler, _, _ := twoConnectionApp(t)
	added := addConnection(t, handler, "org-two")
	if added.ID == "" || added.Connection.Account != "org-two" || strings.Contains(fmt.Sprint(added), "Password") {
		t.Fatalf("added = %+v", added)
	}
	if _, body := sourcesOn(handler, ""); !strings.Contains(body, "PRIMARY_TABLE") {
		t.Fatalf("no header is the primary connection: %s", body)
	}
	if _, body := sourcesOn(handler, added.ID); !strings.Contains(body, "ORG-TWO_TABLE") || strings.Contains(body, "PRIMARY_TABLE") {
		t.Fatalf("the header names the added connection: %s", body)
	}
}

func TestAddingAConnectionLeavesThePrimaryAndItsSessionsAlone(t *testing.T) {
	handler, manager, _ := twoConnectionApp(t)
	primary := manager.Provider()
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions", strings.NewReader(`{"source":"`+demoSource+`","limit":25}`)))
	if response.Code != http.StatusCreated {
		t.Fatalf("session: %d %s", response.Code, response.Body.String())
	}
	var created createQuerySessionResponse
	_ = json.Unmarshal(response.Body.Bytes(), &created)
	addConnection(t, handler, "org-two")
	if manager.Provider() != primary || primary.(*namedProvider).closed {
		t.Fatal("the primary connection is untouched")
	}
	status := httptest.NewRecorder()
	handler.ServeHTTP(status, httptest.NewRequest(http.MethodGet, "/api/v1/query-sessions/"+created.ID, nil))
	if status.Code != http.StatusOK {
		t.Fatalf("the session survives: %d %s", status.Code, status.Body.String())
	}
}

func TestASessionMadeOnOneConnectionIsNotReadableOnAnother(t *testing.T) {
	handler, _, _ := twoConnectionApp(t)
	added := addConnection(t, handler, "org-two")
	create := httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions", strings.NewReader(`{"source":"`+demoSource+`","limit":25}`))
	create.Header.Set(connectionHeader, added.ID)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, create)
	var created createQuerySessionResponse
	_ = json.Unmarshal(response.Body.Bytes(), &created)
	if response.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", response.Code, response.Body.String())
	}
	for name, header := range map[string]string{"primary": "", "added": added.ID} {
		request := httptest.NewRequest(http.MethodGet, "/api/v1/query-sessions/"+created.ID, nil)
		if header != "" {
			request.Header.Set(connectionHeader, header)
		}
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		want := http.StatusOK
		if name == "primary" {
			want = http.StatusGone
		}
		if recorder.Code != want {
			t.Fatalf("%s: %d %s", name, recorder.Code, recorder.Body.String())
		}
	}
}

func TestACloseConnectionIsReleasedAndRefused(t *testing.T) {
	handler, manager, opened := twoConnectionApp(t)
	added := addConnection(t, handler, "org-two")
	request := httptest.NewRequest(http.MethodDelete, "/api/v1/connections/"+added.ID, nil)
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent || !opened["org-two"].closed {
		t.Fatalf("remove: %d, closed %v", response.Code, opened["org-two"].closed)
	}
	if code, body := sourcesOn(handler, added.ID); code != http.StatusNotFound || !strings.Contains(body, "closed") {
		t.Fatalf("a closed connection is a plain 404, not the primary: %d %s", code, body)
	}
	again := httptest.NewRecorder()
	handler.ServeHTTP(again, httptest.NewRequest(http.MethodDelete, "/api/v1/connections/"+added.ID, nil))
	if again.Code != http.StatusNotFound {
		t.Fatalf("removing twice: %d", again.Code)
	}
	if len(manager.Connections()) != 0 {
		t.Fatal("the registry is empty")
	}
}

func TestOnlyAFewConnectionsMayBeAddedAndAnUnknownIDIsRefused(t *testing.T) {
	handler, manager, _ := twoConnectionApp(t)
	for i := range maxExtraConnections {
		addConnection(t, handler, fmt.Sprintf("org-%d", i))
	}
	body, _ := json.Marshal(connectionRequest{Account: "one-more", User: "ada", AuthMethod: "external_browser", Database: "D"})
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/v1/connections", bytes.NewReader(body)))
	if response.Code != http.StatusConflict || len(manager.Connections()) != maxExtraConnections {
		t.Fatalf("limit: %d %s", response.Code, response.Body.String())
	}
	if code, _ := sourcesOn(handler, "not-a-connection"); code != http.StatusNotFound {
		t.Fatalf("unknown id: %d", code)
	}
}

// ownStream is a one-row export that names the connection that produced it.
type ownStream struct {
	table string
	done  bool
}

func (stream *ownStream) Columns() []model.ExportColumn {
	return []model.ExportColumn{{Header: "FROM", Type: "TEXT"}}
}
func (stream *ownStream) Next() ([]any, bool, error) {
	if stream.done {
		return nil, false, nil
	}
	stream.done = true
	return []any{stream.table}, true, nil
}
func (stream *ownStream) Truncated() bool { return false }
func (stream *ownStream) QueryID() string { return "q-" + stream.table }
func (stream *ownStream) Close() error    { return nil }

func (provider *namedProvider) ValidateExport(context.Context, model.QuerySpec) error { return nil }
func (provider *namedProvider) OpenExport(context.Context, model.QuerySpec, int64) (model.ExportStream, error) {
	return &ownStream{table: provider.table}, nil
}

// startExport asks for a CSV export, on a connection or not, and returns the
// download id.
func startExport(t *testing.T, handler http.Handler, connection string, extra string) (string, *httptest.ResponseRecorder) {
	t.Helper()
	request := httptest.NewRequest(http.MethodPost, "/api/v1/exports", strings.NewReader(`{"source":"`+demoSource+`","fileName":"x","format":"csv"`+extra+`}`))
	if connection != "" {
		request.Header.Set(connectionHeader, connection)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	var created exportResponse
	_ = json.Unmarshal(response.Body.Bytes(), &created)
	return created.ID, response
}

func download(handler http.Handler, id string) *httptest.ResponseRecorder {
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/v1/exports/"+id+"/download", nil))
	return response
}

func TestADownloadReadsFromTheConnectionItWasStartedOn(t *testing.T) {
	handler, _, _ := twoConnectionApp(t)
	added := addConnection(t, handler, "org-two")
	for name, c := range map[string]struct{ header, want string }{"added": {added.ID, "ORG-TWO_TABLE"}, "main": {"", "PRIMARY_TABLE"}} {
		id, response := startExport(t, handler, c.header, "")
		if response.Code != http.StatusCreated || id == "" {
			t.Fatalf("%s start: %d %s", name, response.Code, response.Body.String())
		}
		// The download link is a plain request: no header.
		got := download(handler, id)
		if got.Code != http.StatusOK || !strings.Contains(got.Body.String(), c.want) {
			t.Fatalf("%s download: %d %q, want rows from %s", name, got.Code, got.Body.String(), c.want)
		}
		if name == "added" && strings.Contains(got.Body.String(), "PRIMARY_TABLE") {
			t.Fatal("an export from the added connection must never read the primary one")
		}
	}
}

func TestADownloadWhoseConnectionWasClosedIsRefusedNotRunOnThePrimary(t *testing.T) {
	handler, _, _ := twoConnectionApp(t)
	added := addConnection(t, handler, "org-two")
	id, _ := startExport(t, handler, added.ID, "")
	handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodDelete, "/api/v1/connections/"+added.ID, nil))
	got := download(handler, id)
	if got.Code != http.StatusNotFound || !strings.Contains(got.Body.String(), "closed") || strings.Contains(got.Body.String(), "PRIMARY_TABLE") {
		t.Fatalf("download after close: %d %s", got.Code, got.Body.String())
	}
}

func (provider *namedProvider) StartStagedExport(ctx context.Context, spec model.QuerySpec, limit int64, numbered bool) (string, error) {
	return provider.warehouse.StartStagedExport(ctx, spec, limit, numbered)
}
func (provider *namedProvider) StagedQueryState(ctx context.Context, id string) (model.StagedQueryState, error) {
	return provider.warehouse.StagedQueryState(ctx, id)
}
func (provider *namedProvider) WriteStagedExport(ctx context.Context, write model.StagedWrite) (string, error) {
	return provider.warehouse.WriteStagedExport(ctx, write)
}
func (provider *namedProvider) StagedFiles(ctx context.Context, job string) ([]model.StagedFile, error) {
	return provider.warehouse.StagedFiles(ctx, job)
}
func (provider *namedProvider) OpenStagedFile(ctx context.Context, job, name string) (io.ReadCloser, int64, error) {
	return provider.warehouse.OpenStagedFile(ctx, job, name)
}
func (provider *namedProvider) RemoveStagedFiles(ctx context.Context, job string) error {
	return provider.warehouse.RemoveStagedFiles(ctx, job)
}
func (provider *namedProvider) CancelQuery(ctx context.Context, id string) error {
	return provider.warehouse.CancelQuery(ctx, id)
}

// stagedOn is a request to the large-export endpoints, with or without a
// connection header.
func stagedOn(handler http.Handler, method, path, connection, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	if connection != "" {
		request.Header.Set(connectionHeader, connection)
	}
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, request)
	return response
}

func TestALargeExportRunsOnTheConnectionItWasStartedOn(t *testing.T) {
	handler, _, opened := twoConnectionApp(t)
	added := addConnection(t, handler, "org-two")
	response := stagedOn(handler, http.MethodPost, "/api/v1/exports", added.ID, `{"source":"`+demoSource+`","fileName":"x","format":"csv","staged":true}`)
	if response.Code != http.StatusAccepted {
		t.Fatalf("start: %d %s", response.Code, response.Body.String())
	}
	var job stagedExportView
	if err := json.Unmarshal(response.Body.Bytes(), &job); err != nil {
		t.Fatal(err)
	}
	second := opened["org-two"].warehouse
	if second.next != 1 {
		t.Fatalf("the added connection should hold the statement, has %d", second.next)
	}
	// Later requests carry no header: the job still goes to its own connection.
	stagedOn(handler, http.MethodGet, "/api/v1/export-jobs/"+job.ID, "", "")
	stagedOn(handler, http.MethodGet, "/api/v1/export-jobs", "", "")
	second.finish(second.lastQuery(), model.StagedQueryState{Done: true, Rows: 10})
	stagedOn(handler, http.MethodGet, "/api/v1/export-jobs/"+job.ID, "", "")
	if len(second.writes) == 0 {
		t.Fatal("the file should be written on the connection that ran the query")
	}
	if remove := stagedOn(handler, http.MethodDelete, "/api/v1/export-jobs/"+job.ID, "", ""); remove.Code != http.StatusNoContent {
		t.Fatalf("remove: %d %s", remove.Code, remove.Body.String())
	}
	if len(second.removed) != 1 {
		t.Fatalf("files removed on the added connection: %v", second.removed)
	}
}

func TestALargeExportWhoseConnectionWasClosedIsNeverRunOnThePrimary(t *testing.T) {
	handler, manager, _ := twoConnectionApp(t)
	added := addConnection(t, handler, "org-two")
	response := stagedOn(handler, http.MethodPost, "/api/v1/exports", added.ID, `{"source":"`+demoSource+`","fileName":"x","format":"csv","staged":true}`)
	var job stagedExportView
	_ = json.Unmarshal(response.Body.Bytes(), &job)
	stagedOn(handler, http.MethodDelete, "/api/v1/connections/"+added.ID, "", "")
	primary := manager.Provider().(*namedProvider).warehouse
	for _, call := range [][2]string{{http.MethodGet, "/api/v1/export-jobs/" + job.ID}, {http.MethodDelete, "/api/v1/export-jobs/" + job.ID}} {
		got := stagedOn(handler, call[0], call[1], "", "")
		if got.Code != http.StatusNotFound || !strings.Contains(got.Body.String(), "closed") {
			t.Fatalf("%s: %d %s", call[0], got.Code, got.Body.String())
		}
	}
	if primary.next != 0 || len(primary.removed) != 0 || len(primary.cancelled) != 0 {
		t.Fatal("nothing may reach the primary connection")
	}
	// The list still shows it, as last stored.
	if list := stagedOn(handler, http.MethodGet, "/api/v1/export-jobs", "", ""); list.Code != http.StatusOK || !strings.Contains(list.Body.String(), job.ID) {
		t.Fatalf("list: %d %s", list.Code, list.Body.String())
	}
}

func TestManagedAndPerPersonDeploymentsHaveOneConnection(t *testing.T) {
	manager, _, _ := testManager(t, true)
	app := application{connections: manager, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := app.routes()
	if response := httptest.NewRecorder(); true {
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/v1/connections", strings.NewReader(`{}`)))
		if response.Code != http.StatusForbidden {
			t.Fatalf("managed add: %d", response.Code)
		}
	}
	if code, _ := sourcesOn(handler, "anything"); code != http.StatusBadRequest {
		t.Fatalf("managed header: %d", code)
	}
	perPerson := httptest.NewRequest(http.MethodGet, "/api/v1/sources", nil)
	perPerson.Header.Set("X-Test-Person", "ana")
	perPerson.Header.Set(connectionHeader, "anything")
	recorder := httptest.NewRecorder()
	identityApp().routes().ServeHTTP(recorder, perPerson)
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("a deployment without a registry: %d", recorder.Code)
	}
}

func TestClosingEverythingClosesAddedConnectionsToo(t *testing.T) {
	handler, manager, opened := twoConnectionApp(t)
	primary := manager.Provider().(*namedProvider)
	addConnection(t, handler, "org-two")
	manager.CloseAll()
	if !primary.closed || !opened["org-two"].closed {
		t.Fatal("shutdown closes every connection")
	}
}
