package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// Query sessions. A session is a stored record (owner, validated definition,
// lifetime, cancelled or not) kept in a model.QuerySessionRepository, so any
// server instance can serve its pages by running the definition with the
// requester's own provider. Only the page requests running right now are local
// to an instance. See docs/shared-state-design.md.

const (
	querySessionTTL      = 30 * time.Minute
	maximumQuerySessions = 256
)

var errQuerySessionCancelled = errors.New("query session was cancelled")

type querySessionState string

const (
	querySessionReady     querySessionState = "ready"
	querySessionCancelled querySessionState = "cancelled"
)

type createQuerySessionResponse struct {
	ID        string            `json:"id"`
	State     querySessionState `json:"state"`
	CreatedAt time.Time         `json:"createdAt"`
	ExpiresAt time.Time         `json:"expiresAt"`
}

type querySessionStatusResponse struct {
	ID          string            `json:"id"`
	State       querySessionState `json:"state"`
	CreatedAt   time.Time         `json:"createdAt"`
	ExpiresAt   time.Time         `json:"expiresAt"`
	StartedAt   *time.Time        `json:"startedAt,omitempty"`
	CompletedAt *time.Time        `json:"completedAt,omitempty"`
}

func querySessionResponse(record model.QuerySessionRecord) querySessionStatusResponse {
	created := record.CreatedAt
	response := querySessionStatusResponse{
		ID: record.ID, State: querySessionReady, CreatedAt: record.CreatedAt, ExpiresAt: record.ExpiresAt,
		StartedAt: &created, CompletedAt: &created,
	}
	if record.CancelledAt != nil {
		response.State, response.CompletedAt = querySessionCancelled, record.CancelledAt
	}
	return response
}

func cloneQuerySpec(spec model.QuerySpec) model.QuerySpec {
	clone := spec
	clone.Cursor = ""
	clone.Filters = append([]model.Filter(nil), spec.Filters...)
	clone.ThenBy = append([]model.SortKey(nil), spec.ThenBy...)
	clone.SortOrders = append([]model.ValueOrder(nil), spec.SortOrders...)
	clone.Columns = append([]string(nil), spec.Columns...)
	clone.SearchColumns = append([]string(nil), spec.SearchColumns...)
	clone.CalculatedColumns = append([]model.CalculatedColumnSpec(nil), spec.CalculatedColumns...)
	return clone
}

func cloneSessionRecord(record model.QuerySessionRecord) model.QuerySessionRecord {
	record.Spec = cloneQuerySpec(record.Spec)
	if record.CancelledAt != nil {
		at := *record.CancelledAt
		record.CancelledAt = &at
	}
	return record
}

const sessionStoreUnavailable = "query sessions are unavailable right now; try again shortly"

func (app application) handleCreateQuerySession(w http.ResponseWriter, r *http.Request) {
	var spec model.QuerySpec
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024))
	if err := decoder.Decode(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "query session requires a valid JSON specification"})
		return
	}
	if err := model.ValidateQuerySpec(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	// Opening the provider here reports a connection problem when the session
	// is created rather than on its first page.
	if _, err := app.providerFor(r.Context()); err != nil {
		app.writeProviderError(w, "open query session", err)
		return
	}
	sessionID, err := model.NewID()
	if err != nil {
		app.logger.Error("create query session identifier", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "could not create query session"})
		return
	}
	record, err := app.sessions.create(r.Context(), sessionID, ownerFrom(r.Context()), spec)
	if err != nil {
		app.logger.Error("store query session", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": sessionStoreUnavailable})
		return
	}
	writeJSON(w, http.StatusCreated, createQuerySessionResponse{ID: record.ID, State: querySessionReady, CreatedAt: record.CreatedAt, ExpiresAt: record.ExpiresAt})
}

func (app application) handleQuerySession(w http.ResponseWriter, r *http.Request) {
	path := strings.TrimPrefix(r.URL.Path, "/api/v1/query-sessions/")
	parts := strings.Split(strings.Trim(path, "/"), "/")
	owner := ownerFrom(r.Context())
	if len(parts) == 1 && r.Method == http.MethodDelete {
		if err := app.sessions.delete(r.Context(), parts[0], owner); err != nil {
			app.logger.Error("close query session", "error", err)
		}
		app.releaseSessionWork(r.Context(), parts[0])
		w.WriteHeader(http.StatusNoContent)
		return
	}
	isStatus := len(parts) == 1 && r.Method == http.MethodGet
	isCancel := len(parts) == 2 && parts[1] == "cancel" && r.Method == http.MethodPost
	isPage := len(parts) == 2 && parts[1] == "pages" && r.Method == http.MethodGet
	isEdge := len(parts) == 2 && parts[1] == "data-edge" && r.Method == http.MethodPost
	isFind := len(parts) == 2 && parts[1] == "find" && r.Method == http.MethodPost
	isTotals := len(parts) == 2 && parts[1] == "totals" && r.Method == http.MethodPost
	isRank := len(parts) == 2 && parts[1] == "rank" && r.Method == http.MethodPost
	isLookup := len(parts) == 2 && parts[1] == "lookup" && r.Method == http.MethodPost
	if !isStatus && !isCancel && !isPage && !isEdge && !isFind && !isTotals && !isRank && !isLookup {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "query session endpoint not found"})
		return
	}
	var record model.QuerySessionRecord
	var found bool
	var err error
	if isCancel {
		record, found, err = app.sessions.cancel(r.Context(), parts[0], owner)
	} else {
		record, found, err = app.sessions.get(r.Context(), parts[0], owner)
	}
	if err != nil {
		app.logger.Error("read query session", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": sessionStoreUnavailable})
		return
	}
	if !found {
		writeJSON(w, http.StatusGone, map[string]string{"error": "query session expired; refresh the worksheet"})
		return
	}
	if isCancel {
		app.releaseSessionWork(r.Context(), record.ID)
	}
	if isEdge {
		app.writeDataEdge(w, r, record)
		return
	}
	if isFind {
		app.writeFindNext(w, r, record)
		return
	}
	if isLookup {
		sessionQuestion(app, w, r, record, "lookup", "a lookup needs a column, a value and the columns to return",
			(*model.LookupRequest).Validate, model.LookupFinder.Lookup)
		return
	}
	if isTotals {
		app.writeTotals(w, r, record)
		return
	}
	if isRank {
		sessionQuestion(app, w, r, record, "rank", "ranking needs rules with a column and a kind",
			(*model.RankRequest).Validate, model.RankProvider.Rank)
		return
	}
	if !isPage {
		writeJSON(w, http.StatusOK, querySessionResponse(record))
		return
	}
	page, err := app.sessionPage(r, record)
	if err != nil {
		var bad badRowError
		switch {
		case errors.As(err, &bad):
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		case errors.Is(err, errQuerySessionCancelled):
			writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		default:
			app.writeProviderError(w, "query session page", err)
		}
		return
	}
	writeJSON(w, http.StatusOK, page)
}

type badRowError struct{}

func (badRowError) Error() string { return "row must be between 1 and 1,000,000,000,000" }

// maximumQuestionBytes is room for a list of 500 values to look up.
const maximumQuestionBytes = 512 * 1024

// sessionQuestion answers a question about a session's whole result (a jump,
// a find, or totals): it reads and checks the request, then runs it with the
// requester's own provider under the session, like a page, so cancelling or
// closing the session stops it. A provider or view that cannot answer gives
// 501, and the browser keeps to the loaded rows.
func sessionQuestion[Request any, Answer any, Capability any](app application, w http.ResponseWriter, r *http.Request, record model.QuerySessionRecord,
	operation, badRequest string, validate func(*Request) error, answer func(Capability, context.Context, model.QuerySpec, Request) (Answer, error)) {
	var request Request
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maximumQuestionBytes)).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": badRequest})
		return
	}
	if err := validate(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if record.CancelledAt != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": errQuerySessionCancelled.Error()})
		return
	}
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, operation, err)
		return
	}
	capable, ok := provider.(Capability)
	if !ok {
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": model.ErrDataEdgeUnsupported.Error()})
		return
	}
	ctx, finish, err := app.sessions.begin(r.Context(), record.ID, record.Owner)
	if err != nil {
		app.writeProviderError(w, operation, err)
		return
	}
	defer finish()
	ctx = model.WithQuerySession(ctx, model.QuerySessionContext{ID: record.ID, Expires: record.ExpiresAt})
	result, err := answer(capable, ctx, cloneQuerySpec(record.Spec), request)
	switch {
	case errors.Is(err, model.ErrDataEdgeUnsupported):
		writeJSON(w, http.StatusNotImplemented, map[string]string{"error": err.Error()})
	case err != nil:
		app.writeProviderError(w, operation, err)
	default:
		writeJSON(w, http.StatusOK, result)
	}
}

// writeDataEdge answers Ctrl with Up or Down beyond the loaded rows: the row
// the jump lands on in the session's result.
func (app application) writeDataEdge(w http.ResponseWriter, r *http.Request, record model.QuerySessionRecord) {
	sessionQuestion(app, w, r, record, "data edge", "a jump needs a column, a row and a direction",
		(*model.DataEdgeRequest).Validate, model.DataEdgeFinder.DataEdge)
}

// writeFindNext answers Enter in the find bar once the loaded rows hold no
// further match: the next row of the session's result that contains the text.
func (app application) writeFindNext(w http.ResponseWriter, r *http.Request, record model.QuerySessionRecord) {
	sessionQuestion(app, w, r, record, "find", "find needs text, columns, a row and a direction",
		(*model.FindRequest).Validate, model.FindFinder.FindNext)
}

// writeTotals answers a selected column heading: its summary over every row
// of the session's result.
func (app application) writeTotals(w http.ResponseWriter, r *http.Request, record model.QuerySessionRecord) {
	sessionQuestion(app, w, r, record, "totals", "totals need the columns to add up",
		(*model.TotalsRequest).Validate, func(provider model.TotalsProvider, ctx context.Context, spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
			spec, request = request.Product(spec)
			return provider.Totals(ctx, spec, request)
		})
}

// releaseSessionWork tells the requester's provider that a session is over, so
// it can drop anything it kept for the session's later pages. Best effort: what
// it keeps is bounded and expires on its own.
func (app application) releaseSessionWork(ctx context.Context, id string) {
	provider, err := app.providerFor(ctx)
	if err != nil {
		return
	}
	if releaser, ok := provider.(model.QuerySessionReleaser); ok {
		releaser.ReleaseQuerySession(id)
	}
}

// sessionPage runs one page of a session's definition with the requester's own
// provider. The request is registered with the store so cancelling or closing
// the session stops it.
func (app application) sessionPage(r *http.Request, record model.QuerySessionRecord) (model.QueryPage, error) {
	if record.CancelledAt != nil {
		return model.QueryPage{}, errQuerySessionCancelled
	}
	offset := int64(-1)
	if requestedRow := r.URL.Query().Get("row"); requestedRow != "" {
		row, err := strconv.ParseInt(requestedRow, 10, 64)
		if err != nil || row < 1 || row > 1_000_000_000_000 {
			return model.QueryPage{}, badRowError{}
		}
		offset = ((row - 1) / int64(record.Spec.Limit)) * int64(record.Spec.Limit)
	}
	provider, err := app.providerFor(r.Context())
	if err != nil {
		return model.QueryPage{}, err
	}
	ctx, finish, err := app.sessions.begin(r.Context(), record.ID, record.Owner)
	if err != nil {
		return model.QueryPage{}, err
	}
	defer finish()
	ctx = model.WithQuerySession(ctx, model.QuerySessionContext{ID: record.ID, Expires: record.ExpiresAt})
	spec := cloneQuerySpec(record.Spec)
	if offset >= 0 {
		rows, ok := provider.(model.RowPageProvider)
		if !ok {
			return model.QueryPage{}, errors.New("direct row navigation is not supported by this data provider")
		}
		page, err := rows.QueryAt(ctx, spec, offset)
		return app.sayRuledOut(page, record.Spec, err)
	}
	spec.Cursor = r.URL.Query().Get("cursor")
	page, err := provider.Query(ctx, spec)
	page.CurrentCursor = spec.Cursor
	return app.sayRuledOut(page, record.Spec, err)
}
