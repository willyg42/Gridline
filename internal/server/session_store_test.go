package server

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// twoInstances are two Gridline processes sharing one session repository, as
// they would share the Snowflake session table.
func twoInstances(t *testing.T) (http.Handler, http.Handler, *querySessionStore, *querySessionStore, *time.Time) {
	t.Helper()
	shared := newMemorySessionRepository(maximumQuerySessions)
	clock := time.Now()
	now := func() time.Time { return clock }
	first := newSharedQuerySessionStore(shared, sessionReadCache)
	second := newSharedQuerySessionStore(shared, sessionReadCache)
	first.now, second.now = now, now
	appA, appB := identityApp(), identityApp()
	appA.provider, appB.provider = demo.Provider{}, demo.Provider{}
	appA.sessions, appB.sessions = first, second
	t.Cleanup(func() { first.Close(); second.Close() })
	return appA.routes(), appB.routes(), first, second, &clock
}

func TestASessionOpenedOnOneInstanceIsServedByAnother(t *testing.T) {
	a, b, _, _, _ := twoInstances(t)
	created := do(a, "ana", http.MethodPost, "/api/v1/query-sessions", `{"limit":25,"direction":"asc"}`)
	id := between(created.Body.String(), `"id":"`, `"`)
	if got := do(b, "ana", http.MethodGet, "/api/v1/query-sessions/"+id+"/pages", ""); got.Code != http.StatusOK {
		t.Fatalf("second instance page: %d %s", got.Code, got.Body.String())
	}
	// Ownership holds on every instance.
	if got := do(b, "ben", http.MethodGet, "/api/v1/query-sessions/"+id+"/pages", "").Code; got != http.StatusGone {
		t.Fatalf("ben on the second instance: %d", got)
	}
	if got := do(b, "ben", http.MethodDelete, "/api/v1/query-sessions/"+id, "").Code; got != http.StatusNoContent {
		t.Fatalf("delete answers the same for everyone: %d", got)
	}
	if got := do(a, "ana", http.MethodGet, "/api/v1/query-sessions/"+id, "").Code; got != http.StatusOK {
		t.Fatalf("ben's delete must not remove ana's session: %d", got)
	}
}

func TestACancelIsSeenByOtherInstancesWithinTheCacheWindow(t *testing.T) {
	a, b, _, _, clock := twoInstances(t)
	created := do(a, "ana", http.MethodPost, "/api/v1/query-sessions", `{"limit":25,"direction":"asc"}`)
	id := between(created.Body.String(), `"id":"`, `"`)
	page := "/api/v1/query-sessions/" + id + "/pages"
	if got := do(b, "ana", http.MethodGet, page, "").Code; got != http.StatusOK {
		t.Fatalf("first page: %d", got)
	}
	if got := do(a, "ana", http.MethodPost, "/api/v1/query-sessions/"+id+"/cancel", "").Code; got != http.StatusOK {
		t.Fatalf("cancel: %d", got)
	}
	if got := do(a, "ana", http.MethodGet, page, "").Code; got != http.StatusConflict {
		t.Fatalf("the cancelling instance must refuse at once: %d", got)
	}
	*clock = clock.Add(sessionReadCache)
	if got := do(b, "ana", http.MethodGet, page, "").Code; got != http.StatusConflict {
		t.Fatalf("the other instance must refuse after the cache window: %d", got)
	}
}

func TestAnExportStartedOnOneInstanceDownloadsFromAnother(t *testing.T) {
	tickets := newMemoryTicketRepository(exportMaxTickets)
	appA, appB := identityApp(), identityApp()
	appA.exports, appB.exports = newSharedExportStore(tickets, true), newSharedExportStore(tickets, true)
	a, b := appA.routes(), appB.routes()
	t.Cleanup(func() { appA.exports.Close(); appB.exports.Close() })
	created := do(a, "ana", http.MethodPost, "/api/v1/exports", `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","columns":["order_id"],"direction":"asc","fileName":"orders"}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", created.Code, created.Body.String())
	}
	id := between(created.Body.String(), `"id":"`, `"`)
	download := "/api/v1/exports/" + id + "/download"
	if got := do(b, "ben", http.MethodGet, download, "").Code; got != http.StatusGone {
		t.Fatalf("another person on the second instance: %d", got)
	}
	got := do(b, "ana", http.MethodGet, download, "")
	if got.Code != http.StatusOK || !strings.HasPrefix(strings.TrimPrefix(got.Body.String(), "\ufeff"), "order_id") {
		t.Fatalf("download on the second instance: %d %.80s", got.Code, got.Body.String())
	}
	if again := do(a, "ana", http.MethodGet, download, "").Code; again != http.StatusGone {
		t.Fatalf("a ticket works once across instances: %d", again)
	}
}

func TestTheSweepRemovesExpiredSharedSessions(t *testing.T) {
	_, _, first, _, clock := twoInstances(t)
	if _, err := first.create(context.Background(), "old", "ana", model.QuerySpec{Limit: 25}); err != nil {
		t.Fatal(err)
	}
	*clock = clock.Add(querySessionTTL)
	first.sweep()
	if _, found, _ := first.repository.Get(context.Background(), "old", clock.Add(-querySessionTTL)); found {
		t.Fatal("the sweep must delete expired records")
	}
}
