package server

import (
	"context"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

const (
	// sessionReadCache is how long a shared record is reused before reading it
	// again, so a cancel on another instance is seen within this time.
	sessionReadCache = 2 * time.Second
	sessionSweepEach = 5 * time.Minute
)

type cachedSessionRecord struct {
	record model.QuerySessionRecord
	readAt time.Time
}

type runningPage struct {
	owner  string
	cancel context.CancelFunc
}

// querySessionStore keeps session records in a repository and the page
// requests this instance is running. The records may be shared between
// instances; running requests never are.
type querySessionStore struct {
	repository model.QuerySessionRepository
	ttl        time.Duration
	now        func() time.Time
	// cacheFor is zero for the in-memory repository, which needs no cache.
	cacheFor time.Duration
	logger   *slog.Logger

	mu      sync.Mutex
	cache   map[string]cachedSessionRecord
	running map[string]map[uint64]runningPage
	nextID  uint64

	stop    chan struct{}
	started sync.Once
	closed  sync.Once
}

func newQuerySessionStore() *querySessionStore {
	return newSharedQuerySessionStore(newMemorySessionRepository(maximumQuerySessions), 0)
}

func newSharedQuerySessionStore(repository model.QuerySessionRepository, cacheFor time.Duration) *querySessionStore {
	return &querySessionStore{
		repository: repository, ttl: querySessionTTL, now: time.Now, cacheFor: cacheFor, logger: slog.Default(),
		cache: make(map[string]cachedSessionRecord), running: make(map[string]map[uint64]runningPage),
		stop: make(chan struct{}),
	}
}

func (store *querySessionStore) create(ctx context.Context, id, owner string, spec model.QuerySpec) (model.QuerySessionRecord, error) {
	now := store.now().UTC()
	record := model.QuerySessionRecord{ID: id, Owner: owner, Spec: cloneQuerySpec(spec), CreatedAt: now, ExpiresAt: now.Add(store.ttl)}
	if err := store.repository.Create(ctx, cloneSessionRecord(record)); err != nil {
		return model.QuerySessionRecord{}, err
	}
	store.remember(record)
	return record, nil
}

// get returns a session only to the principal that opened it. Anyone else gets
// the same answer as for an unknown id, so a session id reveals nothing.
func (store *querySessionStore) get(ctx context.Context, id, owner string) (model.QuerySessionRecord, bool, error) {
	now := store.now().UTC()
	record, ok := store.cached(id, now)
	if !ok {
		var err error
		var found bool
		record, found, err = store.repository.Get(ctx, id, now)
		if err != nil {
			return model.QuerySessionRecord{}, false, err
		}
		if !found {
			store.forget(id)
			return model.QuerySessionRecord{}, false, nil
		}
		store.remember(record)
	}
	if record.Owner != owner || !record.ExpiresAt.After(now) {
		return model.QuerySessionRecord{}, false, nil
	}
	return cloneSessionRecord(record), true, nil
}

// cancel marks the owner's session cancelled and stops its pages running here.
// Other instances refuse further pages once they read the record again.
func (store *querySessionStore) cancel(ctx context.Context, id, owner string) (model.QuerySessionRecord, bool, error) {
	if _, found, err := store.get(ctx, id, owner); err != nil || !found {
		return model.QuerySessionRecord{}, found, err
	}
	at := store.now().UTC()
	if _, err := store.repository.Cancel(ctx, id, owner, at); err != nil {
		return model.QuerySessionRecord{}, false, err
	}
	store.forget(id)
	store.stopRunning(func(sessionID string, _ runningPage) bool { return sessionID == id })
	return store.get(ctx, id, owner)
}

// delete removes the owner's session and stops its pages running here.
func (store *querySessionStore) delete(ctx context.Context, id, owner string) error {
	deleted, err := store.repository.Delete(ctx, id, owner)
	if deleted {
		store.forget(id)
		store.stopRunning(func(sessionID string, page runningPage) bool { return sessionID == id && page.owner == owner })
	}
	return err
}

// reset forgets every session, used when the connection changes in local mode.
func (store *querySessionStore) reset() {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := store.repository.DeleteAll(ctx); err != nil {
		store.logger.Error("forget query sessions", "error", err)
	}
	store.mu.Lock()
	store.cache = make(map[string]cachedSessionRecord)
	store.mu.Unlock()
	store.stopRunning(func(string, runningPage) bool { return true })
}

// stopOwner stops a person's pages running here, used when their provider is
// closed. Their sessions stay: the next page opens a new provider. Pages read
// as of a pinned time are keyed owner@time (see ownerFrom), so they stop too.
func (store *querySessionStore) stopOwner(owner string) {
	store.stopRunning(func(_ string, page runningPage) bool {
		return ownedBy(page.owner, owner)
	})
}

// ownedBy says key is owner, or owner pinned to a time (owner@RFC 3339). The
// suffix must be a time, so a person whose id is an address is not mistaken for
// another person's pinned pages.
func ownedBy(key, owner string) bool {
	if key == owner {
		return true
	}
	rest, found := strings.CutPrefix(key, owner+"@")
	if !found {
		return false
	}
	_, err := time.Parse(time.RFC3339, rest)
	return err == nil
}

// begin registers a page request so cancel and close can stop it.
func (store *querySessionStore) begin(parent context.Context, id, owner string) (context.Context, func(), error) {
	ctx, cancel := context.WithCancel(parent)
	store.mu.Lock()
	if cached, ok := store.cache[id]; ok && cached.record.CancelledAt != nil {
		store.mu.Unlock()
		cancel()
		return nil, nil, errQuerySessionCancelled
	}
	store.nextID++
	requestID := store.nextID
	if store.running[id] == nil {
		store.running[id] = make(map[uint64]runningPage)
	}
	store.running[id][requestID] = runningPage{owner: owner, cancel: cancel}
	store.mu.Unlock()
	finish := func() {
		cancel()
		store.mu.Lock()
		delete(store.running[id], requestID)
		if len(store.running[id]) == 0 {
			delete(store.running, id)
		}
		store.mu.Unlock()
	}
	return ctx, finish, nil
}

func (store *querySessionStore) stopRunning(match func(string, runningPage) bool) {
	store.mu.Lock()
	var cancels []context.CancelFunc
	for id, pages := range store.running {
		for requestID, page := range pages {
			if match(id, page) {
				cancels = append(cancels, page.cancel)
				delete(pages, requestID)
			}
		}
		if len(pages) == 0 {
			delete(store.running, id)
		}
	}
	store.mu.Unlock()
	for _, cancel := range cancels {
		cancel()
	}
}

func (store *querySessionStore) cached(id string, now time.Time) (model.QuerySessionRecord, bool) {
	if store.cacheFor <= 0 {
		return model.QuerySessionRecord{}, false
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	entry, ok := store.cache[id]
	if !ok || now.Sub(entry.readAt) >= store.cacheFor {
		return model.QuerySessionRecord{}, false
	}
	return entry.record, true
}

func (store *querySessionStore) remember(record model.QuerySessionRecord) {
	store.mu.Lock()
	defer store.mu.Unlock()
	now := store.now().UTC()
	for id, entry := range store.cache {
		if now.Sub(entry.readAt) >= store.cacheFor {
			delete(store.cache, id)
		}
	}
	store.cache[record.ID] = cachedSessionRecord{record: cloneSessionRecord(record), readAt: now}
}

func (store *querySessionStore) forget(id string) {
	store.mu.Lock()
	delete(store.cache, id)
	store.mu.Unlock()
}

// startSweeper deletes expired records in the background until Close. Every
// instance sweeps, so cleanup does not depend on one staying up.
func (store *querySessionStore) startSweeper(every time.Duration) {
	store.started.Do(func() {
		go func() {
			ticker := time.NewTicker(every)
			defer ticker.Stop()
			for {
				select {
				case <-store.stop:
					return
				case <-ticker.C:
					store.sweep()
				}
			}
		}()
	})
}

func (store *querySessionStore) sweep() {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	if _, err := store.repository.DeleteExpired(ctx, store.now().UTC()); err != nil {
		store.logger.Error("remove expired query sessions", "error", err)
	}
}

// Close stops the sweeper and every page running here.
func (store *querySessionStore) Close() {
	store.closed.Do(func() { close(store.stop) })
	store.stopRunning(func(string, runningPage) bool { return true })
}

// memorySessionRepository is the single-instance repository, bounded in size.
type memorySessionRepository struct {
	mu      sync.Mutex
	records map[string]model.QuerySessionRecord
	maximum int
}

func newMemorySessionRepository(maximum int) *memorySessionRepository {
	return &memorySessionRepository{records: make(map[string]model.QuerySessionRecord), maximum: maximum}
}

func (repository *memorySessionRepository) Create(_ context.Context, record model.QuerySessionRecord) error {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	repository.deleteExpiredLocked(record.CreatedAt)
	if len(repository.records) >= repository.maximum {
		delete(repository.records, repository.oldestLocked(record.Owner))
	}
	repository.records[record.ID] = cloneSessionRecord(record)
	return nil
}

// oldestLocked is the session that makes room for a new one of owner's: the
// oldest of their own, or of whoever holds the most when they have none. The
// page that had it opens another when it next asks.
func (repository *memorySessionRepository) oldestLocked(owner string) string {
	held := map[string]int{}
	for _, record := range repository.records {
		held[record.Owner]++
	}
	if held[owner] == 0 {
		for candidate, count := range held {
			if count > held[owner] || (count == held[owner] && candidate < owner) {
				owner = candidate
			}
		}
	}
	oldest := ""
	for id, record := range repository.records {
		if record.Owner == owner && (oldest == "" || record.CreatedAt.Before(repository.records[oldest].CreatedAt)) {
			oldest = id
		}
	}
	return oldest
}

func (repository *memorySessionRepository) Get(_ context.Context, id string, now time.Time) (model.QuerySessionRecord, bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	repository.deleteExpiredLocked(now)
	record, ok := repository.records[id]
	return cloneSessionRecord(record), ok, nil
}

func (repository *memorySessionRepository) Cancel(_ context.Context, id, owner string, at time.Time) (bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	record, ok := repository.records[id]
	if !ok || record.Owner != owner {
		return false, nil
	}
	if record.CancelledAt == nil {
		record.CancelledAt = &at
		repository.records[id] = record
	}
	return true, nil
}

func (repository *memorySessionRepository) Delete(_ context.Context, id, owner string) (bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	record, ok := repository.records[id]
	if !ok || record.Owner != owner {
		return false, nil
	}
	delete(repository.records, id)
	return true, nil
}

func (repository *memorySessionRepository) DeleteAll(context.Context) error {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	repository.records = make(map[string]model.QuerySessionRecord)
	return nil
}

func (repository *memorySessionRepository) DeleteExpired(_ context.Context, now time.Time) (int64, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	return repository.deleteExpiredLocked(now), nil
}

func (repository *memorySessionRepository) deleteExpiredLocked(now time.Time) int64 {
	var removed int64
	for id, record := range repository.records {
		if !record.ExpiresAt.After(now) {
			delete(repository.records, id)
			removed++
		}
	}
	return removed
}
