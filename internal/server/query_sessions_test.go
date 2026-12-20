package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

func TestQuerySessionCreatesImmutablePagedResultContract(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := app.routes()
	body := bytes.NewBufferString(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","limit":25,"sort":"order_id","direction":"asc","columns":["order_id","region"]}`)
	request := httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions", body)
	request.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var session createQuerySessionResponse
	if err := json.NewDecoder(recorder.Body).Decode(&session); err != nil {
		t.Fatal(err)
	}
	if session.ID == "" || !session.ExpiresAt.After(session.CreatedAt) {
		t.Fatalf("unexpected session metadata: %#v", session)
	}
	if session.State != querySessionReady {
		t.Fatalf("expected ready session, got %q", session.State)
	}

	request = httptest.NewRequest(http.MethodGet, "/api/v1/query-sessions/"+url.PathEscape(session.ID)+"/pages", nil)
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected page 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var page model.QueryPage
	if err := json.NewDecoder(recorder.Body).Decode(&page); err != nil {
		t.Fatal(err)
	}
	if len(page.Rows) != 25 || len(page.Columns) != 2 || page.NextCursor == "" {
		t.Fatalf("unexpected session page: %d rows, %d columns, cursor %q", len(page.Rows), len(page.Columns), page.NextCursor)
	}

	request = httptest.NewRequest(http.MethodGet, "/api/v1/query-sessions/"+url.PathEscape(session.ID)+"/pages?cursor="+url.QueryEscape(page.NextCursor), nil)
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected second page 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var second model.QueryPage
	if err := json.NewDecoder(recorder.Body).Decode(&second); err != nil {
		t.Fatal(err)
	}
	if second.RowIDs[0] == page.RowIDs[0] {
		t.Fatal("query session repeated the first page")
	}
}

func TestQuerySessionJumpsToBoundedPageContainingRow(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := app.routes()
	request := httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions", bytes.NewBufferString(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","limit":250,"direction":"asc"}`))
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var created createQuerySessionResponse
	if err := json.NewDecoder(recorder.Body).Decode(&created); err != nil {
		t.Fatal(err)
	}

	request = httptest.NewRequest(http.MethodGet, "/api/v1/query-sessions/"+created.ID+"/pages?row=1000001", nil)
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected jump page 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var page model.QueryPage
	if err := json.NewDecoder(recorder.Body).Decode(&page); err != nil {
		t.Fatal(err)
	}
	if page.StartRow != 1000001 || len(page.Rows) != 250 || page.CurrentCursor == "" || page.PreviousCursor == "" || page.NextCursor == "" {
		t.Fatalf("unexpected jump page metadata: start=%d rows=%d current=%q previous=%q next=%q", page.StartRow, len(page.Rows), page.CurrentCursor, page.PreviousCursor, page.NextCursor)
	}
	if got := page.Rows[0]["order_id"]; got != "ORD-0001000001" {
		t.Fatalf("jumped to %v; want row 1,000,001", got)
	}
}

func TestQuerySessionRejectsInvalidJumpRow(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := app.routes()
	request := httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions", bytes.NewBufferString(`{"limit":25,"direction":"asc"}`))
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	var created createQuerySessionResponse
	if err := json.NewDecoder(recorder.Body).Decode(&created); err != nil {
		t.Fatal(err)
	}
	request = httptest.NewRequest(http.MethodGet, "/api/v1/query-sessions/"+created.ID+"/pages?row=0", nil)
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d: %s", recorder.Code, recorder.Body.String())
	}
}

func TestQuerySessionExpires(t *testing.T) {
	now := time.Date(2026, time.October, 29, 12, 0, 0, 0, time.UTC)
	store := newQuerySessionStore()
	store.ttl = time.Minute
	store.now = func() time.Time { return now }
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), sessions: store}
	session, err := store.create(context.Background(), "s1", localPrincipalID, model.QuerySpec{Limit: 25, Direction: "asc"})
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(2 * time.Minute)
	request := httptest.NewRequest(http.MethodGet, "/api/v1/query-sessions/"+session.ID+"/pages", nil)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusGone {
		t.Fatalf("expected 410, got %d: %s", recorder.Code, recorder.Body.String())
	}
	if _, found, _ := store.repository.Get(context.Background(), session.ID, now); found {
		t.Fatal("an expired session must be removed")
	}
}

func TestQuerySessionClonesDefinitionAndIgnoresCreationCursor(t *testing.T) {
	store := newQuerySessionStore()
	spec := model.QuerySpec{Cursor: "client-controlled", Limit: 25, Direction: "asc", Columns: []string{"order_id"}}
	session, err := store.create(context.Background(), "s1", localPrincipalID, spec)
	if err != nil {
		t.Fatal(err)
	}
	spec.Columns[0] = "mutated"
	stored, ok, err := store.get(context.Background(), session.ID, localPrincipalID)
	if err != nil || !ok {
		t.Fatal("query session was not stored")
	}
	if stored.Spec.Cursor != "" {
		t.Fatalf("creation cursor was retained: %q", stored.Spec.Cursor)
	}
	if stored.Spec.Columns[0] != "order_id" {
		t.Fatalf("query session definition was mutated: %#v", stored.Spec.Columns)
	}
	stored.Spec.Columns[0] = "changed by a reader"
	again, _, _ := store.get(context.Background(), session.ID, localPrincipalID)
	if again.Spec.Columns[0] != "order_id" {
		t.Fatal("a reader must not change the stored definition")
	}
}

type blockingTableProvider struct {
	demo.Provider
	started chan struct{}
}

func (provider blockingTableProvider) Query(ctx context.Context, _ model.QuerySpec) (model.QueryPage, error) {
	close(provider.started)
	<-ctx.Done()
	return model.QueryPage{}, ctx.Err()
}

func TestQuerySessionCancelStopsInflightPage(t *testing.T) {
	provider := blockingTableProvider{started: make(chan struct{})}
	app := application{provider: provider, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := app.routes()
	created := do(handler, "", http.MethodPost, "/api/v1/query-sessions", `{"limit":25,"direction":"asc"}`)
	id := between(created.Body.String(), `"id":"`, `"`)
	result := make(chan int, 1)
	go func() { result <- do(handler, "", http.MethodGet, "/api/v1/query-sessions/"+id+"/pages", "").Code }()
	select {
	case <-provider.started:
	case <-time.After(time.Second):
		t.Fatal("page request did not start")
	}
	if got := do(handler, "", http.MethodPost, "/api/v1/query-sessions/"+id+"/cancel", "").Code; got != http.StatusOK {
		t.Fatalf("cancel status %d", got)
	}
	select {
	case code := <-result:
		if code == http.StatusOK {
			t.Fatal("a cancelled page must not succeed")
		}
	case <-time.After(time.Second):
		t.Fatal("in-flight page was not cancelled")
	}
}

func TestQuerySessionCloseStopsInflightPage(t *testing.T) {
	provider := blockingTableProvider{started: make(chan struct{})}
	app := application{provider: provider, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := app.routes()
	created := do(handler, "", http.MethodPost, "/api/v1/query-sessions", `{"limit":25,"direction":"asc"}`)
	id := between(created.Body.String(), `"id":"`, `"`)
	result := make(chan int, 1)
	go func() { result <- do(handler, "", http.MethodGet, "/api/v1/query-sessions/"+id+"/pages", "").Code }()
	<-provider.started
	if got := do(handler, "", http.MethodDelete, "/api/v1/query-sessions/"+id, "").Code; got != http.StatusNoContent {
		t.Fatalf("close status %d", got)
	}
	select {
	case <-result:
	case <-time.After(time.Second):
		t.Fatal("closing a session must stop its running page")
	}
	if got := do(handler, "", http.MethodGet, "/api/v1/query-sessions/"+id, "").Code; got != http.StatusGone {
		t.Fatalf("a closed session must be gone, got %d", got)
	}
}

func TestQuerySessionStoreRejectsCapacityWithoutEviction(t *testing.T) {
	store := newSharedQuerySessionStore(newMemorySessionRepository(1), 0)
	spec := model.QuerySpec{Limit: 25, Direction: "asc"}
	if _, err := store.create(context.Background(), "first", localPrincipalID, spec); err != nil {
		t.Fatal(err)
	}
	if _, err := store.create(context.Background(), "second", localPrincipalID, spec); !errors.Is(err, errQuerySessionCapacity) {
		t.Fatalf("capacity error = %v", err)
	}
	if _, found, _ := store.get(context.Background(), "first", localPrincipalID); !found {
		t.Fatal("existing session was evicted")
	}
}

func TestQuerySessionEndpointReportsCapacity(t *testing.T) {
	store := newSharedQuerySessionStore(newMemorySessionRepository(1), 0)
	if _, err := store.create(context.Background(), "existing", localPrincipalID, model.QuerySpec{Limit: 25, Direction: "asc"}); err != nil {
		t.Fatal(err)
	}
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), sessions: store}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions", bytes.NewBufferString(`{"limit":25,"direction":"asc"}`))
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("expected 503, got %d: %s", recorder.Code, recorder.Body.String())
	}
	if recorder.Header().Get("Retry-After") != "2" {
		t.Fatalf("retry header = %q", recorder.Header().Get("Retry-After"))
	}
}
func TestQuerySessionReportsStatusAndCancels(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := app.routes()
	request := httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions", bytes.NewBufferString(`{"limit":25,"direction":"asc"}`))
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var created createQuerySessionResponse
	if err := json.NewDecoder(recorder.Body).Decode(&created); err != nil {
		t.Fatal(err)
	}

	request = httptest.NewRequest(http.MethodGet, "/api/v1/query-sessions/"+created.ID, nil)
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var status querySessionStatusResponse
	if err := json.NewDecoder(recorder.Body).Decode(&status); err != nil {
		t.Fatal(err)
	}
	if status.State != querySessionReady {
		t.Fatalf("expected ready status, got %#v", status)
	}

	request = httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions/"+created.ID+"/cancel", nil)
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected cancel 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	if err := json.NewDecoder(recorder.Body).Decode(&status); err != nil {
		t.Fatal(err)
	}
	if status.State != querySessionCancelled {
		t.Fatalf("expected cancelled status, got %#v", status)
	}

	request = httptest.NewRequest(http.MethodGet, "/api/v1/query-sessions/"+created.ID+"/pages", nil)
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusConflict {
		t.Fatalf("expected page conflict after cancellation, got %d: %s", recorder.Code, recorder.Body.String())
	}
}

// sessionWorkProvider notes the session each page belongs to and which sessions
// were released, as a provider that keeps work for a session would.
type sessionWorkProvider struct {
	demo.Provider
	seen     *[]model.QuerySessionContext
	released *[]string
}

func (provider sessionWorkProvider) Query(ctx context.Context, spec model.QuerySpec) (model.QueryPage, error) {
	if session, ok := model.QuerySessionFrom(ctx); ok {
		*provider.seen = append(*provider.seen, session)
	}
	return provider.Provider.Query(ctx, spec)
}

func (provider sessionWorkProvider) ReleaseQuerySession(id string) {
	*provider.released = append(*provider.released, id)
}

func TestQuerySessionPagesCarryTheSessionAndEndingItReleasesWork(t *testing.T) {
	var seen []model.QuerySessionContext
	var released []string
	app := application{provider: sessionWorkProvider{seen: &seen, released: &released}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := app.routes()
	newSession := func() string {
		created := do(handler, "", http.MethodPost, "/api/v1/query-sessions", `{"limit":25,"direction":"asc"}`)
		return between(created.Body.String(), `"id":"`, `"`)
	}
	first, second := newSession(), newSession()
	if got := do(handler, "", http.MethodGet, "/api/v1/query-sessions/"+first+"/pages", "").Code; got != http.StatusOK {
		t.Fatalf("page status %d", got)
	}
	if len(seen) != 1 || seen[0].ID != first || seen[0].Expires.IsZero() {
		t.Fatalf("the provider should see the session and when it ends: %+v", seen)
	}
	do(handler, "", http.MethodDelete, "/api/v1/query-sessions/"+first, "")
	do(handler, "", http.MethodPost, "/api/v1/query-sessions/"+second+"/cancel", "")
	if len(released) != 2 || released[0] != first || released[1] != second {
		t.Fatalf("closing and cancelling should release each session: %v", released)
	}
}
