package server

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// Several people can share one Gridline process when each runs their queries
// under their own Snowflake identity. personProviders gives each verified person
// their own provider (and so their own connection pool, column metadata, source
// catalog and exact-count cache), created on first use and closed after they
// have been idle. Nothing a provider holds is ever shared between people.

const (
	personIdleTimeout = 45 * time.Minute // longer than a query session lives (querySessionTTL)
	personMaxPeople   = 64
	personConnectWait = 45 * time.Second
)

var errTooManyPeople = errors.New("too many people are connected; try again shortly")

// personConnector opens a provider for one person. The context carries the
// request, so a hosted connector can read that request's verified credential.
type personConnector func(ctx context.Context, who Principal) (model.TableProvider, error)

type personEntry struct {
	ready    chan struct{} // closed when the connection attempt finishes
	provider model.TableProvider
	err      error
	lastUsed time.Time
}

type personProviders struct {
	connect personConnector
	idle    time.Duration
	max     int
	now     func() time.Time
	// onEvict runs after a person's provider is closed for idleness, so state
	// that points into it (query sessions) can be released.
	onEvict func(Principal)

	mu      sync.Mutex
	entries map[string]*personEntry
	closed  bool
	stop    chan struct{}
	started sync.Once
}

func newPersonProviders(connect personConnector) *personProviders {
	return &personProviders{
		connect: connect, idle: personIdleTimeout, max: personMaxPeople, now: time.Now,
		entries: make(map[string]*personEntry), stop: make(chan struct{}),
	}
}

// startJanitor closes idle people's providers in the background until Close.
func (people *personProviders) startJanitor(every time.Duration) {
	people.started.Do(func() { go people.runJanitor(every) })
}

func (people *personProviders) runJanitor(every time.Duration) {
	ticker := time.NewTicker(every)
	defer ticker.Stop()
	for {
		select {
		case <-people.stop:
			return
		case <-ticker.C:
			people.evictIdle()
		}
	}
}

// For returns the person's provider, connecting on first use. A failed attempt
// is not remembered, so the next request tries again.
func (people *personProviders) For(ctx context.Context, who Principal) (model.TableProvider, error) {
	people.mu.Lock()
	if people.closed {
		people.mu.Unlock()
		return nil, errors.New("the server is shutting down")
	}
	if entry, ok := people.entries[who.ID]; ok {
		entry.lastUsed = people.now()
		people.mu.Unlock()
		select {
		case <-entry.ready:
			return entry.provider, entry.err
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	if len(people.entries) >= people.max {
		people.mu.Unlock()
		return nil, errTooManyPeople
	}
	entry := &personEntry{ready: make(chan struct{}), lastUsed: people.now()}
	people.entries[who.ID] = entry
	people.mu.Unlock()

	// The attempt must outlive this request if others are waiting on it, but it
	// still reads this request's values (the caller's credential).
	connectCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), personConnectWait)
	defer cancel()
	provider, err := people.connect(connectCtx, who)
	people.mu.Lock()
	entry.provider, entry.err = provider, err
	if err != nil {
		delete(people.entries, who.ID)
		entry.err = fmt.Errorf("connect to Snowflake as the signed-in person: %w", err)
	}
	people.mu.Unlock()
	close(entry.ready)
	return entry.provider, entry.err
}

// Touch records activity by a person so their provider is kept while any of
// their query sessions may still be in use.
func (people *personProviders) Touch(id string) {
	people.mu.Lock()
	defer people.mu.Unlock()
	if entry, ok := people.entries[id]; ok {
		entry.lastUsed = people.now()
	}
}

func (people *personProviders) evictIdle() {
	people.mu.Lock()
	var evicted []string
	var providers []model.TableProvider
	cutoff := people.now().Add(-people.idle)
	for id, entry := range people.entries {
		select {
		case <-entry.ready:
		default:
			continue // still connecting
		}
		if entry.lastUsed.Before(cutoff) {
			evicted = append(evicted, id)
			providers = append(providers, entry.provider)
			delete(people.entries, id)
		}
	}
	people.mu.Unlock()
	for index, provider := range providers {
		CloseProvider(provider)
		if people.onEvict != nil {
			people.onEvict(Principal{ID: evicted[index]})
		}
	}
}

// Close releases every person's provider. It is safe to call more than once.
func (people *personProviders) Close() {
	people.mu.Lock()
	if people.closed {
		people.mu.Unlock()
		return
	}
	people.closed = true
	close(people.stop)
	var providers []model.TableProvider
	for _, entry := range people.entries {
		select {
		case <-entry.ready:
			if entry.err == nil {
				providers = append(providers, entry.provider)
			}
		default:
		}
	}
	people.entries = make(map[string]*personEntry)
	people.mu.Unlock()
	for _, provider := range providers {
		CloseProvider(provider)
	}
}

// count reports how many people currently hold a provider (for tests and logs).
func (people *personProviders) count() int {
	people.mu.Lock()
	defer people.mu.Unlock()
	return len(people.entries)
}
