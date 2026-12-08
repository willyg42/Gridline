package server

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
	"github.com/willyg42/gridline/internal/snowflake"
)

// fakeCallers stands in for Snowflake: it knows which token belongs to whom.
type fakeCallers struct {
	mu       sync.Mutex
	owners   map[string]string // caller token -> user
	checks   atomic.Int32
	opened   map[string]*personFake
	latest   map[string]func() string
	block    chan struct{}
	failNext bool
}

func newFakeCallers() *fakeCallers {
	return &fakeCallers{
		owners: map[string]string{"tok-ana-1": "ANA", "tok-ana-2": "ANA", "tok-ben": "BEN"},
		opened: map[string]*personFake{}, latest: map[string]func() string{},
	}
}

func (f *fakeCallers) CurrentUser(_ context.Context, token string) (string, error) {
	f.checks.Add(1)
	if f.block != nil {
		<-f.block
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.failNext {
		f.failNext = false
		return "", errors.New("snowflake said: token detail")
	}
	user, ok := f.owners[token]
	if !ok {
		return "", errors.New("invalid OAuth access token")
	}
	return user, nil
}

func (f *fakeCallers) OpenProvider(_ context.Context, person string, latest func() string) (model.TableProvider, error) {
	user := f.owners[latest()]
	if user != person {
		return nil, errors.New("opened for the wrong person")
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	fake := &personFake{who: user}
	f.opened[user] = fake
	f.latest[user] = latest
	return fake, nil
}

func callerRequest(path, user, token string) *http.Request {
	r := httptest.NewRequest(http.MethodGet, path, nil)
	if user != "" {
		r.Header.Set(snowflake.CallerUserHeader, user)
	}
	if token != "" {
		r.Header.Set(snowflake.CallerTokenHeader, token)
	}
	return r
}

func discardLogger() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

func serve(handler http.Handler, r *http.Request) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	return w
}

func TestCallerRuntimeRefusesRequestsWithoutIngressHeaders(t *testing.T) {
	runtime := NewCallerRuntime(newFakeCallers(), discardLogger())
	defer runtime.Close()
	for _, r := range []*http.Request{
		callerRequest("/api/v1/sources", "", ""),
		callerRequest("/api/v1/sources", "ANA", ""),
		callerRequest("/api/v1/sources", "", "tok-ana-1"),
	} {
		if w := serve(runtime.Handler, r); w.Code != http.StatusUnauthorized {
			t.Fatalf("%v: status %d", r.Header, w.Code)
		}
	}
	// The readiness probe has no identity and must still be answered.
	if w := serve(runtime.Handler, callerRequest("/api/v1/health", "", "")); w.Code != http.StatusOK {
		t.Fatalf("health status %d", w.Code)
	}
}

func TestCallerIdentityComesFromSnowflakeNotTheHeader(t *testing.T) {
	identity := newCallerIdentity(newFakeCallers(), discardLogger())
	// Ben's token with Ana's name in the header: Snowflake says Ben, so refuse.
	if _, err := identity.resolve(callerRequest("/", "ANA", "tok-ben")); err == nil {
		t.Fatal("a header that disagrees with Snowflake must be refused")
	}
	who, err := identity.resolve(callerRequest("/", "ben", "tok-ben"))
	if err != nil || who.ID != "BEN" {
		t.Fatalf("who = %+v, %v", who, err)
	}
	if _, err := identity.resolve(callerRequest("/", "ANA", "forged")); !errors.Is(err, errNotSignedIn) {
		t.Fatalf("an unknown token must be refused, got %v", err)
	}
}

func TestCallerTokenIsVerifiedOncePerMinute(t *testing.T) {
	callers := newFakeCallers()
	identity := newCallerIdentity(callers, discardLogger())
	clock := time.Now()
	identity.now = func() time.Time { return clock }
	for range 3 {
		if _, err := identity.resolve(callerRequest("/", "ANA", "tok-ana-1")); err != nil {
			t.Fatal(err)
		}
	}
	if callers.checks.Load() != 1 {
		t.Fatalf("checks = %d, want 1", callers.checks.Load())
	}
	clock = clock.Add(callerVerifiedFor)
	if _, err := identity.resolve(callerRequest("/", "ANA", "tok-ana-1")); err != nil {
		t.Fatal(err)
	}
	if callers.checks.Load() != 2 {
		t.Fatalf("an expired check must ask Snowflake again; checks = %d", callers.checks.Load())
	}
}

func TestFailedCallerCheckIsNotRememberedOrShown(t *testing.T) {
	callers := newFakeCallers()
	callers.failNext = true
	runtime := NewCallerRuntime(callers, discardLogger())
	defer runtime.Close()
	w := serve(runtime.Handler, callerRequest("/api/v1/sources", "ANA", "tok-ana-1"))
	if w.Code != http.StatusUnauthorized || strings.Contains(w.Body.String(), "detail") {
		t.Fatalf("status %d body %s", w.Code, w.Body.String())
	}
	if w := serve(runtime.Handler, callerRequest("/api/v1/sources", "ANA", "tok-ana-1")); w.Code != http.StatusOK {
		t.Fatalf("retry status %d: %s", w.Code, w.Body.String())
	}
	if callers.checks.Load() != 2 {
		t.Fatalf("checks = %d, want 2", callers.checks.Load())
	}
}

func TestConcurrentRequestsWithOneTokenVerifyOnce(t *testing.T) {
	callers := newFakeCallers()
	callers.block = make(chan struct{})
	identity := newCallerIdentity(callers, discardLogger())
	var wg sync.WaitGroup
	for range 5 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := identity.resolve(callerRequest("/", "ANA", "tok-ana-1")); err != nil {
				t.Error(err)
			}
		}()
	}
	for callers.checks.Load() == 0 {
		time.Sleep(time.Millisecond)
	}
	time.Sleep(10 * time.Millisecond)
	close(callers.block)
	wg.Wait()
	if callers.checks.Load() != 1 {
		t.Fatalf("checks = %d, want 1", callers.checks.Load())
	}
}

func TestCallerChecksAreBounded(t *testing.T) {
	callers := newFakeCallers()
	identity := newCallerIdentity(callers, discardLogger())
	identity.max = 1
	if _, err := identity.resolve(callerRequest("/", "ANA", "tok-ana-1")); err != nil {
		t.Fatal(err)
	}
	if _, err := identity.resolve(callerRequest("/", "BEN", "tok-ben")); !errors.Is(err, errTooManyPeople) {
		t.Fatalf("a full table must refuse new tokens, got %v", err)
	}
	identity.now = func() time.Time { return time.Now().Add(2 * callerVerifiedFor) }
	if _, err := identity.resolve(callerRequest("/", "BEN", "tok-ben")); err != nil {
		t.Fatalf("expired checks must make room: %v", err)
	}
}

func TestEachCallerGetsTheirOwnProviderWithTheirLatestToken(t *testing.T) {
	callers := newFakeCallers()
	runtime := NewCallerRuntime(callers, discardLogger())
	defer runtime.Close()
	for _, r := range []*http.Request{
		callerRequest("/api/v1/sources", "ANA", "tok-ana-1"),
		callerRequest("/api/v1/sources", "BEN", "tok-ben"),
		callerRequest("/api/v1/sources", "ANA", "tok-ana-2"),
	} {
		if w := serve(runtime.Handler, r); w.Code != http.StatusOK {
			t.Fatalf("status %d: %s", w.Code, w.Body.String())
		}
	}
	callers.mu.Lock()
	defer callers.mu.Unlock()
	if len(callers.opened) != 2 || callers.opened["ANA"] == nil || callers.opened["BEN"] == nil {
		t.Fatalf("opened = %v", callers.opened)
	}
	// Ana's pool opens new connections with the token of her latest request.
	if got := callers.latest["ANA"](); got != "tok-ana-2" {
		t.Fatalf("Ana's latest token = %q", got)
	}
	if got := callers.latest["BEN"](); got != "tok-ben" {
		t.Fatalf("Ben's latest token = %q", got)
	}
}

func TestClosingAnIdlePersonForgetsTheirToken(t *testing.T) {
	callers := newFakeCallers()
	identity := newCallerIdentity(callers, discardLogger())
	people := newPersonProviders(identity.connector())
	app := application{logger: discardLogger(), identify: identity.resolve, people: people, callers: identity}
	handler := app.routes()
	defer people.Close()
	if w := serve(handler, callerRequest("/api/v1/sources", "ANA", "tok-ana-1")); w.Code != http.StatusOK {
		t.Fatalf("status %d", w.Code)
	}
	people.idle = -time.Second
	people.evictIdle()
	if identity.latestToken("ANA") != "" {
		t.Fatal("an evicted person's token must be dropped")
	}
	callers.mu.Lock()
	closed := callers.opened["ANA"].closed.Load()
	callers.mu.Unlock()
	if closed != 1 {
		t.Fatalf("closed = %d", closed)
	}
}
