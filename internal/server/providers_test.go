package server

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// personFake stands in for one person's Snowflake provider.
type personFake struct {
	demo.Provider
	who        string
	aggregates atomic.Int32
	closed     atomic.Int32
}

func (p *personFake) Aggregate(ctx context.Context, spec model.AggregateSpec) (model.AggregateResult, error) {
	p.aggregates.Add(1)
	return demo.Provider{}.Aggregate(ctx, spec)
}

func (p *personFake) Close() error { p.closed.Add(1); return nil }

type connectLog struct {
	mu        sync.Mutex
	made      map[string]*personFake
	attempts  atomic.Int32
	failFirst bool
}

func (c *connectLog) connect(_ context.Context, who Principal) (model.TableProvider, error) {
	n := c.attempts.Add(1)
	if c.failFirst && n == 1 {
		return nil, errors.New("snowflake said: secret detail")
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.made == nil {
		c.made = map[string]*personFake{}
	}
	fake := &personFake{who: who.ID}
	c.made[who.ID] = fake
	return fake, nil
}

func TestEachPersonGetsTheirOwnProviderAndKeepsIt(t *testing.T) {
	log := &connectLog{}
	people := newPersonProviders(log.connect)
	ana1, _ := people.For(context.Background(), Principal{ID: "ana"})
	ana2, _ := people.For(context.Background(), Principal{ID: "ana"})
	ben, _ := people.For(context.Background(), Principal{ID: "ben"})
	if ana1 != ana2 {
		t.Fatal("the same person should reuse their provider")
	}
	if ana1 == ben {
		t.Fatal("different people must never share a provider")
	}
	if log.attempts.Load() != 2 {
		t.Fatalf("expected 2 connections, got %d", log.attempts.Load())
	}
}

func TestConcurrentFirstRequestsConnectOnce(t *testing.T) {
	log := &connectLog{}
	people := newPersonProviders(func(ctx context.Context, who Principal) (model.TableProvider, error) {
		time.Sleep(30 * time.Millisecond)
		return log.connect(ctx, who)
	})
	var wg sync.WaitGroup
	results := make([]model.TableProvider, 8)
	for i := range results {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results[i], _ = people.For(context.Background(), Principal{ID: "ana"})
		}()
	}
	wg.Wait()
	if log.attempts.Load() != 1 {
		t.Fatalf("expected one connection attempt, got %d", log.attempts.Load())
	}
	for _, r := range results {
		if r != results[0] || r == nil {
			t.Fatal("every waiter should get the same provider")
		}
	}
}

func TestAFailedConnectionIsNotRemembered(t *testing.T) {
	log := &connectLog{failFirst: true}
	people := newPersonProviders(log.connect)
	if _, err := people.For(context.Background(), Principal{ID: "ana"}); err == nil {
		t.Fatal("the first attempt should fail")
	}
	if people.count() != 0 {
		t.Fatal("a failed attempt must not occupy a slot")
	}
	if _, err := people.For(context.Background(), Principal{ID: "ana"}); err != nil {
		t.Fatalf("the next request should try again: %v", err)
	}
}

func TestTooManyPeopleIsRefused(t *testing.T) {
	people := newPersonProviders((&connectLog{}).connect)
	people.max = 2
	for _, id := range []string{"a", "b"} {
		if _, err := people.For(context.Background(), Principal{ID: id}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := people.For(context.Background(), Principal{ID: "c"}); !errors.Is(err, errTooManyPeople) {
		t.Fatalf("expected errTooManyPeople, got %v", err)
	}
	if _, err := people.For(context.Background(), Principal{ID: "a"}); err != nil {
		t.Fatal("people already connected must still be served")
	}
}

func TestIdlePeopleAreClosedAndActivityKeepsThemAlive(t *testing.T) {
	log := &connectLog{}
	people := newPersonProviders(log.connect)
	clock := time.Date(2026, 1, 1, 9, 0, 0, 0, time.UTC)
	people.now = func() time.Time { return clock }
	people.idle = 10 * time.Minute
	var evicted []string
	people.onEvict = func(who Principal) { evicted = append(evicted, who.ID) }
	people.For(context.Background(), Principal{ID: "ana"})
	people.For(context.Background(), Principal{ID: "ben"})
	clock = clock.Add(8 * time.Minute)
	people.Touch("ana")
	clock = clock.Add(5 * time.Minute)
	people.evictIdle()
	if len(evicted) != 1 || evicted[0] != "ben" {
		t.Fatalf("only ben was idle, evicted %v", evicted)
	}
	if log.made["ben"].closed.Load() != 1 || log.made["ana"].closed.Load() != 0 {
		t.Fatal("ben's provider should be closed and ana's left open")
	}
	if _, err := people.For(context.Background(), Principal{ID: "ben"}); err != nil || log.attempts.Load() != 3 {
		t.Fatalf("ben should reconnect with a fresh provider (attempts %d, err %v)", log.attempts.Load(), err)
	}
}

func TestCloseReleasesEveryProviderOnce(t *testing.T) {
	log := &connectLog{}
	people := newPersonProviders(log.connect)
	people.For(context.Background(), Principal{ID: "ana"})
	people.For(context.Background(), Principal{ID: "ben"})
	people.Close()
	people.Close()
	for who, fake := range log.made {
		if fake.closed.Load() != 1 {
			t.Errorf("%s's provider closed %d times", who, fake.closed.Load())
		}
	}
	if _, err := people.For(context.Background(), Principal{ID: "ana"}); err == nil {
		t.Fatal("no connections after Close")
	}
}

func TestAWaiterCanGiveUp(t *testing.T) {
	release := make(chan struct{})
	people := newPersonProviders(func(ctx context.Context, who Principal) (model.TableProvider, error) {
		<-release
		return &personFake{who: who.ID}, nil
	})
	go people.For(context.Background(), Principal{ID: "ana"})
	for people.count() == 0 {
		time.Sleep(time.Millisecond)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if _, err := people.For(ctx, Principal{ID: "ana"}); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("expected the waiter to time out, got %v", err)
	}
	close(release)
}

func peopleApp(log *connectLog) (application, *personProviders) {
	people := newPersonProviders(log.connect)
	app := identityApp()
	app.people = people
	return app, people
}

func TestRequestsRunOnTheirOwnPersonsProvider(t *testing.T) {
	log := &connectLog{}
	app, _ := peopleApp(log)
	handler := app.routes()
	body := `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["region"],"measures":[{"function":"count"}],"limit":20}`
	for _, who := range []string{"ana", "ana", "ben"} {
		if got := do(handler, who, http.MethodPost, "/api/v1/pivot", body).Code; got != http.StatusOK {
			t.Fatalf("%s: expected 200, got %d", who, got)
		}
	}
	// ana's repeat is served from her cache; ben's provider is asked separately,
	// exactly as often as ana's was for her first pivot.
	ana, ben := log.made["ana"].aggregates.Load(), log.made["ben"].aggregates.Load()
	if ana == 0 || ana != ben {
		t.Errorf("each person's provider should compute the pivot once: ana %d, ben %d", ana, ben)
	}
}

func TestAConnectionFailureReachesThePersonWithoutDetail(t *testing.T) {
	log := &connectLog{failFirst: true}
	app, _ := peopleApp(log)
	recorder := do(app.routes(), "ana", http.MethodGet, "/api/v1/sources", "")
	if recorder.Code == http.StatusOK {
		t.Fatal("a failed connection must not look like success")
	}
	if strings.Contains(recorder.Body.String(), "secret detail") {
		t.Fatalf("connection detail leaked to the browser: %s", recorder.Body.String())
	}
}

func TestASessionOutlivesItsOwnersClosedProvider(t *testing.T) {
	log := &connectLog{}
	app, people := peopleApp(log)
	handler := app.routes()
	created := do(handler, "ana", http.MethodPost, "/api/v1/query-sessions", `{"limit":25}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", created.Code, created.Body.String())
	}
	id := between(created.Body.String(), `"id":"`, `"`)
	people.idle = -time.Second // everyone is idle now
	people.evictIdle()
	if log.made["ana"].closed.Load() != 1 {
		t.Fatal("ana's idle provider should be closed")
	}
	// A session is a definition: its next page opens a new provider for ana.
	if got := do(handler, "ana", http.MethodGet, "/api/v1/query-sessions/"+id+"/pages", "").Code; got != http.StatusOK {
		t.Fatalf("ana's session should still serve pages, got %d", got)
	}
	if log.attempts.Load() != 2 {
		t.Fatalf("connect attempts = %d, want a new provider", log.attempts.Load())
	}
	if got := do(handler, "ben", http.MethodGet, "/api/v1/query-sessions/"+id+"/pages", "").Code; got != http.StatusGone {
		t.Fatalf("ben must not read ana's session, got %d", got)
	}
}

func between(text, start, end string) string {
	i := strings.Index(text, start)
	if i < 0 {
		return ""
	}
	rest := text[i+len(start):]
	return rest[:strings.Index(rest, end)]
}
