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
	spec := model.QuerySpec{Limit: 25, Direction: "asc"}
	providerSession := newCompatibilityQuerySession(app.provider, spec)
	sessionID, err := model.NewID()
	if err != nil {
		t.Fatal(err)
	}
	session, err := store.create(sessionID, localPrincipalID, spec, providerSession)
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
	if providerSession.Status().State != querySessionCancelled {
		t.Fatal("expired session did not close its provider resource")
	}
}

func TestQuerySessionClonesDefinitionAndIgnoresCreationCursor(t *testing.T) {
	store := newQuerySessionStore()
	spec := model.QuerySpec{Cursor: "client-controlled", Limit: 25, Direction: "asc", Columns: []string{"order_id"}}
	sessionID, err := model.NewID()
	if err != nil {
		t.Fatal(err)
	}
	session, err := store.create(sessionID, localPrincipalID, spec, newCompatibilityQuerySession(demo.Provider{}, spec))
	if err != nil {
		t.Fatal(err)
	}
	spec.Columns[0] = "mutated"
	stored, ok := store.get(session.ID, localPrincipalID)
	if !ok {
		t.Fatal("query session was not stored")
	}
	if stored.Spec.Cursor != "" {
		t.Fatalf("creation cursor was retained: %q", stored.Spec.Cursor)
	}
	if stored.Spec.Columns[0] != "order_id" {
		t.Fatalf("query session definition was mutated: %#v", stored.Spec.Columns)
	}
}

type blockingTableProvider struct {
	started chan struct{}
}

func (provider blockingTableProvider) Query(ctx context.Context, _ model.QuerySpec) (model.QueryPage, error) {
	close(provider.started)
	<-ctx.Done()
	return model.QueryPage{}, ctx.Err()
}

func TestQuerySessionCancelStopsInflightPage(t *testing.T) {
	provider := blockingTableProvider{started: make(chan struct{})}
	session := newCompatibilityQuerySession(provider, model.QuerySpec{Limit: 25, Direction: "asc"})
	result := make(chan error, 1)
	go func() {
		_, err := session.Page(context.Background(), "")
		result <- err
	}()
	select {
	case <-provider.started:
	case <-time.After(time.Second):
		t.Fatal("page request did not start")
	}
	if err := session.Cancel(context.Background()); err != nil {
		t.Fatalf("cancel session: %v", err)
	}
	select {
	case err := <-result:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("page error = %v, want context cancellation", err)
		}
	case <-time.After(time.Second):
		t.Fatal("in-flight page was not cancelled")
	}
}

func TestQuerySessionStoreRejectsCapacityWithoutEviction(t *testing.T) {
	store := newQuerySessionStore()
	store.maximum = 1
	firstProvider := newCompatibilityQuerySession(demo.Provider{}, model.QuerySpec{Limit: 25, Direction: "asc"})
	if _, err := store.create("first", localPrincipalID, model.QuerySpec{Limit: 25, Direction: "asc"}, firstProvider); err != nil {
		t.Fatal(err)
	}
	secondProvider := newCompatibilityQuerySession(demo.Provider{}, model.QuerySpec{Limit: 25, Direction: "asc"})
	if _, err := store.create("second", localPrincipalID, model.QuerySpec{Limit: 25, Direction: "asc"}, secondProvider); !errors.Is(err, errQuerySessionCapacity) {
		t.Fatalf("capacity error = %v", err)
	}
	if _, found := store.get("first", localPrincipalID); !found {
		t.Fatal("existing session was evicted")
	}
	if firstProvider.Status().State != querySessionReady {
		t.Fatalf("existing session state = %q", firstProvider.Status().State)
	}
}

func TestQuerySessionEndpointReportsCapacity(t *testing.T) {
	store := newQuerySessionStore()
	store.maximum = 1
	if _, err := store.create("existing", localPrincipalID, model.QuerySpec{Limit: 25, Direction: "asc"}, newCompatibilityQuerySession(demo.Provider{}, model.QuerySpec{Limit: 25, Direction: "asc"})); err != nil {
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
