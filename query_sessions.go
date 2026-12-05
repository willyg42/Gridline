package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	querySessionTTL      = 30 * time.Minute
	maximumQuerySessions = 256
)

var errQuerySessionCancelled = errors.New("query session was cancelled")
var errQuerySessionCapacity = errors.New("query session capacity reached; close an inactive worksheet or retry shortly")

type querySessionState string

const (
	querySessionQueued    querySessionState = "queued"
	querySessionRunning   querySessionState = "running"
	querySessionReady     querySessionState = "ready"
	querySessionFailed    querySessionState = "failed"
	querySessionCancelled querySessionState = "cancelled"
)

type providerQuerySessionStatus struct {
	State       querySessionState `json:"state"`
	QueryID     string            `json:"queryId,omitempty"`
	StartedAt   *time.Time        `json:"startedAt,omitempty"`
	CompletedAt *time.Time        `json:"completedAt,omitempty"`
	Error       string            `json:"error,omitempty"`
}

type providerQuerySession interface {
	Status() providerQuerySessionStatus
	Page(context.Context, string) (QueryPage, error)
	PageAt(context.Context, int64) (QueryPage, error)
	Cancel(context.Context) error
	Close() error
}

type querySessionProvider interface {
	OpenQuerySession(context.Context, string, QuerySpec) (providerQuerySession, error)
}

type querySession struct {
	ID string
	// Owner is the principal that opened the session. Only that person can read,
	// cancel or close it.
	Owner     string
	Spec      QuerySpec
	CreatedAt time.Time
	ExpiresAt time.Time
	Provider  providerQuerySession
}

type querySessionStore struct {
	mu       sync.Mutex
	sessions map[string]querySession
	ttl      time.Duration
	maximum  int
	now      func() time.Time
}

func newQuerySessionStore() *querySessionStore {
	return &querySessionStore{
		sessions: make(map[string]querySession),
		ttl:      querySessionTTL,
		maximum:  maximumQuerySessions,
		now:      time.Now,
	}
}

func newQuerySessionID() (string, error) {
	identifier := make([]byte, 16)
	if _, err := rand.Read(identifier); err != nil {
		return "", err
	}
	return hex.EncodeToString(identifier), nil
}

func (store *querySessionStore) create(id, owner string, spec QuerySpec, provider providerQuerySession) (querySession, error) {
	now := store.now().UTC()
	session := querySession{
		ID:        id,
		Owner:     owner,
		Spec:      cloneQuerySpec(spec),
		CreatedAt: now,
		ExpiresAt: now.Add(store.ttl),
		Provider:  provider,
	}
	store.mu.Lock()
	removed := store.removeExpiredLocked(now)
	if len(store.sessions) >= store.maximum {
		store.mu.Unlock()
		closeQuerySessions(removed)
		return querySession{}, errQuerySessionCapacity
	}
	store.sessions[session.ID] = session
	store.mu.Unlock()
	closeQuerySessions(removed)
	return session, nil
}

// get returns a session only to the principal that opened it. Anyone else gets
// the same answer as for an unknown id, so a session id reveals nothing.
func (store *querySessionStore) get(id, owner string) (querySession, bool) {
	now := store.now().UTC()
	store.mu.Lock()
	removed := store.removeExpiredLocked(now)
	session, ok := store.sessions[id]
	if ok && session.Owner != owner {
		session, ok = querySession{}, false
	}
	store.mu.Unlock()
	closeQuerySessions(removed)
	return session, ok
}

// reset closes and forgets every session, used when the connection changes.
func (store *querySessionStore) reset() {
	store.mu.Lock()
	removed := make([]querySession, 0, len(store.sessions))
	for id, session := range store.sessions {
		removed = append(removed, session)
		delete(store.sessions, id)
	}
	store.mu.Unlock()
	closeQuerySessions(removed)
}

// deleteOwner closes every session a person opened, used when their provider is released.
func (store *querySessionStore) deleteOwner(owner string) {
	store.mu.Lock()
	removed := make([]querySession, 0)
	for id, session := range store.sessions {
		if session.Owner == owner {
			removed = append(removed, session)
			delete(store.sessions, id)
		}
	}
	store.mu.Unlock()
	closeQuerySessions(removed)
}

// delete removes a session, but only for the principal that opened it.
func (store *querySessionStore) delete(id, owner string) (querySession, bool) {
	store.mu.Lock()
	session, ok := store.sessions[id]
	if ok && session.Owner != owner {
		store.mu.Unlock()
		return querySession{}, false
	}
	delete(store.sessions, id)
	store.mu.Unlock()
	return session, ok
}

func (store *querySessionStore) removeExpiredLocked(now time.Time) []querySession {
	removed := make([]querySession, 0)
	for id, session := range store.sessions {
		if !session.ExpiresAt.After(now) {
			removed = append(removed, session)
			delete(store.sessions, id)
		}
	}
	return removed
}

func closeQuerySessions(sessions []querySession) {
	for _, session := range sessions {
		if session.Provider != nil {
			_ = session.Provider.Close()
		}
	}
}

func cloneQuerySpec(spec QuerySpec) QuerySpec {
	clone := spec
	clone.Cursor = ""
	clone.Filters = append([]Filter(nil), spec.Filters...)
	clone.Columns = append([]string(nil), spec.Columns...)
	clone.CalculatedColumns = append([]CalculatedColumnSpec(nil), spec.CalculatedColumns...)
	return clone
}

type createQuerySessionResponse struct {
	ID        string            `json:"id"`
	State     querySessionState `json:"state"`
	CreatedAt time.Time         `json:"createdAt"`
	ExpiresAt time.Time         `json:"expiresAt"`
}

type querySessionStatusResponse struct {
	ID          string            `json:"id"`
	State       querySessionState `json:"state"`
	QueryID     string            `json:"queryId,omitempty"`
	CreatedAt   time.Time         `json:"createdAt"`
	ExpiresAt   time.Time         `json:"expiresAt"`
	StartedAt   *time.Time        `json:"startedAt,omitempty"`
	CompletedAt *time.Time        `json:"completedAt,omitempty"`
	Error       string            `json:"error,omitempty"`
}

func querySessionResponse(session querySession) querySessionStatusResponse {
	status := session.Provider.Status()
	return querySessionStatusResponse{
		ID: session.ID, State: status.State, QueryID: status.QueryID,
		CreatedAt: session.CreatedAt, ExpiresAt: session.ExpiresAt,
		StartedAt: status.StartedAt, CompletedAt: status.CompletedAt, Error: status.Error,
	}
}

func (app application) handleCreateQuerySession(w http.ResponseWriter, r *http.Request) {
	var spec QuerySpec
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024))
	if err := decoder.Decode(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "query session requires a valid JSON specification"})
		return
	}
	if err := validateQuerySpec(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	sessionID, err := newQuerySessionID()
	if err != nil {
		app.logger.Error("create query session identifier", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create query session"})
		return
	}
	providerSession, err := app.openProviderQuerySession(r.Context(), sessionID, spec)
	if err != nil {
		app.writeProviderError(w, "open query session", err)
		return
	}
	session, err := app.sessions.create(sessionID, principalFrom(r.Context()).ID, spec, providerSession)
	if err != nil {
		_ = providerSession.Close()
		if errors.Is(err, errQuerySessionCapacity) {
			w.Header().Set("Retry-After", "2")
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
			return
		}
		app.writeProviderError(w, "store query session", err)
		return
	}
	writeJSON(w, http.StatusCreated, createQuerySessionResponse{ID: session.ID, State: providerSession.Status().State, CreatedAt: session.CreatedAt, ExpiresAt: session.ExpiresAt})
}

func (app application) handleQuerySession(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/v1/query-sessions/")
	parts := strings.Split(strings.Trim(path, "/"), "/")
	if len(parts) == 1 && r.Method == http.MethodDelete {
		if session, ok := app.sessions.delete(parts[0], principalFrom(r.Context()).ID); ok && session.Provider != nil {
			if err := session.Provider.Close(); err != nil {
				app.logger.Error("close query session", "session_id", session.ID, "error", err)
			}
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if len(parts) == 1 && r.Method == http.MethodGet {
		session, ok := app.sessions.get(parts[0], principalFrom(r.Context()).ID)
		if !ok {
			writeJSON(w, http.StatusGone, map[string]string{"error": "query session expired; refresh the worksheet"})
			return
		}
		writeJSON(w, http.StatusOK, querySessionResponse(session))
		return
	}
	if len(parts) == 2 && parts[1] == "cancel" && r.Method == http.MethodPost {
		session, ok := app.sessions.get(parts[0], principalFrom(r.Context()).ID)
		if !ok {
			writeJSON(w, http.StatusGone, map[string]string{"error": "query session expired; refresh the worksheet"})
			return
		}
		if err := session.Provider.Cancel(r.Context()); err != nil && !errors.Is(err, errQuerySessionCancelled) {
			app.writeProviderError(w, "cancel query session", err)
			return
		}
		writeJSON(w, http.StatusOK, querySessionResponse(session))
		return
	}
	if len(parts) != 2 || parts[1] != "pages" || r.Method != http.MethodGet {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "query session endpoint not found"})
		return
	}
	session, ok := app.sessions.get(parts[0], principalFrom(r.Context()).ID)
	if !ok {
		writeJSON(w, http.StatusGone, map[string]string{"error": "query session expired; refresh the worksheet"})
		return
	}
	var page QueryPage
	var err error
	if requestedRow := r.URL.Query().Get("row"); requestedRow != "" {
		row, parseErr := strconv.ParseInt(requestedRow, 10, 64)
		if parseErr != nil || row < 1 || row > 1_000_000_000_000 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "row must be between 1 and 1,000,000,000,000"})
			return
		}
		offset := ((row - 1) / int64(session.Spec.Limit)) * int64(session.Spec.Limit)
		page, err = session.Provider.PageAt(r.Context(), offset)
	} else {
		page, err = session.Provider.Page(r.Context(), r.URL.Query().Get("cursor"))
	}
	if err != nil {
		if errors.Is(err, errQuerySessionCancelled) {
			writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
			return
		}
		app.writeProviderError(w, "query session page", err)
		return
	}
	writeJSON(w, http.StatusOK, page)
}

func (app application) openProviderQuerySession(ctx context.Context, sessionID string, spec QuerySpec) (providerQuerySession, error) {
	base, err := app.providerFor(ctx)
	if err != nil {
		return nil, err
	}
	if provider, ok := base.(querySessionProvider); ok {
		return provider.OpenQuerySession(ctx, sessionID, cloneQuerySpec(spec))
	}
	return newCompatibilityQuerySession(base, spec), nil
}

type compatibilityQuerySession struct {
	mu        sync.RWMutex
	provider  TableProvider
	spec      QuerySpec
	status    providerQuerySessionStatus
	cancelled bool
	requests  map[uint64]context.CancelFunc
	nextID    uint64
}

func newCompatibilityQuerySession(provider TableProvider, spec QuerySpec) *compatibilityQuerySession {
	now := time.Now().UTC()
	return &compatibilityQuerySession{
		provider: provider,
		spec:     cloneQuerySpec(spec),
		status:   providerQuerySessionStatus{State: querySessionReady, StartedAt: &now, CompletedAt: &now},
		requests: make(map[uint64]context.CancelFunc),
	}
}

func (session *compatibilityQuerySession) Status() providerQuerySessionStatus {
	session.mu.RLock()
	defer session.mu.RUnlock()
	return session.status
}

func (session *compatibilityQuerySession) Page(ctx context.Context, cursor string) (QueryPage, error) {
	requestContext, spec, finish, err := session.beginRequest(ctx)
	if err != nil {
		return QueryPage{}, err
	}
	defer finish()
	spec.Cursor = cursor
	page, err := session.provider.Query(requestContext, spec)
	page.CurrentCursor = cursor
	if err == nil && page.QueryID != "" {
		session.mu.Lock()
		session.status.QueryID = page.QueryID
		session.mu.Unlock()
	}
	return page, err
}

func (session *compatibilityQuerySession) PageAt(ctx context.Context, offset int64) (QueryPage, error) {
	requestContext, spec, finish, err := session.beginRequest(ctx)
	if err != nil {
		return QueryPage{}, err
	}
	defer finish()
	provider, ok := session.provider.(RowPageProvider)
	if !ok {
		return QueryPage{}, errors.New("direct row navigation is not supported by this data provider")
	}
	page, err := provider.QueryAt(requestContext, spec, offset)
	if err == nil && page.QueryID != "" {
		session.mu.Lock()
		session.status.QueryID = page.QueryID
		session.mu.Unlock()
	}
	return page, err
}

func (session *compatibilityQuerySession) Cancel(context.Context) error {
	session.mu.Lock()
	if session.cancelled {
		session.mu.Unlock()
		return errQuerySessionCancelled
	}
	now := time.Now().UTC()
	session.cancelled = true
	session.status.State = querySessionCancelled
	session.status.CompletedAt = &now
	cancellations := session.activeCancellationsLocked()
	session.mu.Unlock()
	for _, cancel := range cancellations {
		cancel()
	}
	return nil
}

func (session *compatibilityQuerySession) Close() error {
	session.mu.Lock()
	if session.cancelled {
		session.mu.Unlock()
		return nil
	}
	now := time.Now().UTC()
	session.cancelled = true
	session.status.State = querySessionCancelled
	session.status.CompletedAt = &now
	cancellations := session.activeCancellationsLocked()
	session.mu.Unlock()
	for _, cancel := range cancellations {
		cancel()
	}
	return nil
}

func (session *compatibilityQuerySession) beginRequest(parent context.Context) (context.Context, QuerySpec, func(), error) {
	session.mu.Lock()
	if session.cancelled {
		session.mu.Unlock()
		return nil, QuerySpec{}, nil, errQuerySessionCancelled
	}
	requestContext, cancel := context.WithCancel(parent)
	session.nextID++
	requestID := session.nextID
	session.requests[requestID] = cancel
	spec := cloneQuerySpec(session.spec)
	session.mu.Unlock()
	finish := func() {
		cancel()
		session.mu.Lock()
		delete(session.requests, requestID)
		session.mu.Unlock()
	}
	return requestContext, spec, finish, nil
}

func (session *compatibilityQuerySession) activeCancellationsLocked() []context.CancelFunc {
	cancellations := make([]context.CancelFunc, 0, len(session.requests))
	for requestID, cancel := range session.requests {
		cancellations = append(cancellations, cancel)
		delete(session.requests, requestID)
	}
	return cancellations
}

func validateQuerySpec(spec *QuerySpec) error {
	if spec.Limit == 0 {
		spec.Limit = 250
	}
	if spec.Limit < 25 || spec.Limit > 500 {
		return errors.New("limit must be between 25 and 500")
	}
	if spec.Direction == "" {
		spec.Direction = "asc"
	}
	if spec.Direction != "asc" && spec.Direction != "desc" {
		return errors.New("direction must be asc or desc")
	}
	if len(spec.Filters) > 24 {
		return errors.New("a maximum of 24 filters is supported")
	}
	groupLogics := make(map[string]string)
	for index, filter := range spec.Filters {
		if strings.TrimSpace(filter.Column) == "" || strings.TrimSpace(filter.Operator) == "" || (filterRequiresValue(filter.Operator) && strings.TrimSpace(filter.Value) == "") {
			return errors.New("each filter requires a column, operator, and value")
		}
		if filterUsesRange(filter.Operator) && strings.TrimSpace(filter.ValueTo) == "" {
			return errors.New("between filters require two values")
		}
		filter.Group = normalizedFilterGroup(filter)
		filter.GroupLogic = normalizedFilterGroupLogic(filter)
		if filter.GroupLogic != "and" && filter.GroupLogic != "or" {
			return errors.New("filter group logic must be and or or")
		}
		if prior, found := groupLogics[filter.Group]; found && prior != filter.GroupLogic {
			return fmt.Errorf("filters in group %q must use the same logic", filter.Group)
		}
		groupLogics[filter.Group] = filter.GroupLogic
		spec.Filters[index] = filter
	}
	if len(spec.Columns) > 500 {
		return errors.New("a maximum of 500 projected columns is supported")
	}
	for _, key := range spec.Columns {
		if strings.TrimSpace(key) == "" {
			return errors.New("projected column names cannot be empty")
		}
	}
	if len(spec.CalculatedColumns) > maximumCalculatedColumns {
		return fmt.Errorf("a maximum of %d calculated columns is supported", maximumCalculatedColumns)
	}
	seenCalculatedKeys := make(map[string]bool, len(spec.CalculatedColumns))
	seenCalculatedNames := make(map[string]bool, len(spec.CalculatedColumns))
	allowedTypes := map[string]bool{"number": true, "currency": true, "percent": true, "text": true, "date": true}
	for _, column := range spec.CalculatedColumns {
		key := strings.TrimSpace(column.Key)
		name := strings.TrimSpace(column.Name)
		if !strings.HasPrefix(key, "__calculated__") || len(key) > 160 {
			return errors.New("calculated columns require a valid stable key")
		}
		if name == "" || len(name) > 160 {
			return errors.New("calculated columns require a name of at most 160 characters")
		}
		if len(column.Expression) > 4096 {
			return errors.New("calculated-column formulas cannot exceed 4096 characters")
		}
		if !allowedTypes[column.Type] {
			return fmt.Errorf("calculated column %q has an unsupported type", name)
		}
		normalizedName := strings.ToLower(name)
		if seenCalculatedKeys[key] || seenCalculatedNames[normalizedName] {
			return errors.New("calculated-column keys and names must be unique")
		}
		seenCalculatedKeys[key] = true
		seenCalculatedNames[normalizedName] = true
	}
	return nil
}
