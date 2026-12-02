package main

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// HTTP routes, handlers, and response helpers.

type application struct {
	provider    TableProvider
	connections *connectionManager
	logger      *slog.Logger
	sessions    *querySessionStore
	aggregates  *aggregateResultCache
}

// currentProvider returns the active data provider. When a connection manager
// is present it owns the provider so the browser can switch accounts at runtime.
func (app application) currentProvider() TableProvider {
	if app.connections != nil {
		return app.connections.Provider()
	}
	return app.provider
}

func (app application) routes() http.Handler {
	if app.sessions == nil {
		app.sessions = newQuerySessionStore()
	}
	if app.connections != nil {
		sessions, aggregates := app.sessions, app.aggregates
		app.connections.setOnChange(func() {
			sessions.reset()
			if aggregates != nil {
				aggregates.reset()
			}
		})
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /api/v1/query", app.handleQuery)
	mux.HandleFunc("POST /api/v1/query-sessions", app.handleCreateQuerySession)
	mux.HandleFunc("/api/v1/query-sessions/", app.handleQuerySession)
	mux.HandleFunc("GET /api/v1/count", app.handleCount)
	mux.HandleFunc("GET /api/v1/counts", app.handleCountStatus)
	mux.HandleFunc("POST /api/v1/counts", app.handleCountRequest)
	mux.HandleFunc("GET /api/v1/sources", app.handleSources)
	mux.HandleFunc("GET /api/v1/databases", app.handleDatabases)
	mux.HandleFunc("GET /api/v1/source-columns", app.handleSourceColumns)
	mux.HandleFunc("POST /api/v1/aggregate", app.handleAggregate)
	mux.HandleFunc("POST /api/v1/pivot", app.handlePivot)
	mux.HandleFunc("POST /api/v1/distinct-values", app.handleDistinctValues)
	mux.HandleFunc("/api/v1/connection", app.handleConnection)
	mux.HandleFunc("/api/v1/connection/profiles/", app.handleConnectionProfile)
	mux.Handle("/", webHandler())
	return app.withMiddleware(mux)
}

func (app application) handleCount(w http.ResponseWriter, r *http.Request) {
	counter, ok := app.currentProvider().(ExactRowCounter)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "exact row count is not enabled"})
		return
	}
	started := time.Now()
	count, err := counter.ExactRowCount(r.Context(), r.URL.Query().Get("source"))
	if err != nil {
		app.writeProviderError(w, "count rows", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"rows": count, "exact": true, "elapsedMs": time.Since(started).Milliseconds()})
}

func (app application) handleCountStatus(w http.ResponseWriter, r *http.Request) {
	counter, ok := app.currentProvider().(AsyncExactRowCounter)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "background exact row counts are not enabled"})
		return
	}
	status, err := counter.ExactRowCountStatus(r.Context(), r.URL.Query().Get("source"))
	if err != nil {
		app.writeProviderError(w, "read row count status", err)
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (app application) handleCountRequest(w http.ResponseWriter, r *http.Request) {
	counter, ok := app.currentProvider().(AsyncExactRowCounter)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "background exact row counts are not enabled"})
		return
	}
	status, err := counter.RequestExactRowCount(r.Context(), r.URL.Query().Get("source"))
	if err != nil {
		app.writeProviderError(w, "request row count", err)
		return
	}
	responseStatus := http.StatusOK
	if status.State == exactCountQueued || status.State == exactCountRunning {
		responseStatus = http.StatusAccepted
	}
	writeJSON(w, responseStatus, status)
}

func (app application) handleSources(w http.ResponseWriter, r *http.Request) {
	catalog, ok := app.currentProvider().(SourceCatalog)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "source selection is not enabled"})
		return
	}
	var sources []DataSource
	var err error
	if database := r.URL.Query().Get("database"); database != "" {
		browser, ok := app.currentProvider().(DatabaseCatalog)
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "database selection is not enabled"})
			return
		}
		sources, err = browser.SourcesIn(r.Context(), database)
	} else {
		sources, err = catalog.Sources(r.Context())
	}
	if err != nil {
		app.writeProviderError(w, "list sources", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"sources": sources})
}

func (app application) handleDatabases(w http.ResponseWriter, r *http.Request) {
	browser, ok := app.currentProvider().(DatabaseCatalog)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "database selection is not enabled"})
		return
	}
	databases, err := browser.Databases(r.Context())
	if err != nil {
		app.writeProviderError(w, "list databases", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"databases": databases})
}

func (app application) handleSourceColumns(w http.ResponseWriter, r *http.Request) {
	catalog, ok := app.currentProvider().(SourceCatalog)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "source selection is not enabled"})
		return
	}
	columns, err := catalog.SourceColumns(r.Context(), r.URL.Query().Get("source"))
	if err != nil {
		app.writeProviderError(w, "discover columns", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"columns": columns})
}

func (app application) handleQuery(w http.ResponseWriter, r *http.Request) {
	limit := 100
	if requested := r.URL.Query().Get("limit"); requested != "" {
		parsed, err := strconv.Atoi(requested)
		if err != nil || parsed < 25 || parsed > 500 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "limit must be between 25 and 500"})
			return
		}
		limit = parsed
	}
	sortKey := r.URL.Query().Get("sort")
	direction := r.URL.Query().Get("direction")
	if direction == "" {
		direction = "asc"
	}
	if direction != "asc" && direction != "desc" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "direction must be asc or desc"})
		return
	}

	filters, err := parseFilters(r.URL.Query().Get("filters"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	requestedColumns, err := parseRequestedColumns(r.URL.Query().Get("columns"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	page, err := app.currentProvider().Query(r.Context(), QuerySpec{
		Source: r.URL.Query().Get("source"), Cursor: r.URL.Query().Get("cursor"), Limit: limit, Sort: sortKey,
		Direction: direction, Search: r.URL.Query().Get("search"), Filters: filters, Columns: requestedColumns,
	})
	if err != nil {
		app.writeProviderError(w, "query data", err)
		return
	}
	writeJSON(w, http.StatusOK, page)
}

func (app application) writeProviderError(w http.ResponseWriter, operation string, err error) {
	message := err.Error()
	status := http.StatusBadRequest
	app.logger.Error("provider request failed", "operation", operation, "error", err)
	if strings.Contains(strings.ToLower(message), "snowflake") {
		message = "Snowflake request failed; check the server logs for details"
		status = http.StatusBadGateway
	}
	writeJSON(w, status, map[string]string{"error": message})
}

func (app application) withMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'")
		next.ServeHTTP(w, r)
		app.logger.Info("request", "method", r.Method, "path", r.URL.Path, "duration", time.Since(started))
	})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
