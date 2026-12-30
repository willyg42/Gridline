package server

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// HTTP routes, handlers, and response helpers.

const healthPath = "/api/v1/health"

type application struct {
	provider    model.TableProvider
	connections *connectionManager
	logger      *slog.Logger
	sessions    *querySessionStore
	aggregates  *aggregateResultCache
	// identify resolves who made a request; nil means one local identity.
	identify identityResolver
	// people, when set, gives each verified person their own provider so every
	// query runs under that person's Snowflake identity.
	people *personProviders
	// callers, in a hosted caller's-rights deployment, verifies each caller and
	// holds their latest token for opening connections.
	callers *callerIdentity
	// exports holds pending download tickets; created on first use.
	exports *exportStore
	// staged, when set, lets Snowflake write very large exports in the
	// background (GRIDLINE_EXPORT_STAGED=on).
	staged *stagedExportStore
	// workbooks, when set, keeps workbooks on the server (hosted deployments
	// with caller identity only).
	workbooks *workbookStore
	// audit, when set, is the log shared by everyone who uses a hosted
	// deployment (caller identity only).
	audit *auditLog
	// rules, when set, restrict columns of a table for everyone (table_rules.go).
	rules *tableRules
	// spend, when set, keeps each person's estimated warehouse use.
	spend *spendLedger
	// history, when set, keeps each person's query history and the changes a
	// steward asks about (local runs only).
	history *queryHistory
	// schedules, when set, writes saved exports to a folder on a schedule
	// (local runs only).
	schedules *scheduleStore
	// mail, when set, emails scheduled files to the people a schedule names.
	mail *mailStore
	// hosted, when set, keeps and runs everybody's schedules on a hosted
	// deployment (caller identity only). schedules is then set for one
	// person's request, or one run, and runAs says whom it reads as.
	hosted *hostedSchedules
	runAs  string
	// runCtx is what a hosted run works under (runContext).
	runCtx context.Context
	// demoPeople are the people to choose from in the hosted demo.
	demoPeople []DemoPerson
	// support, when set, serves the support bundle (local runs only).
	support *supportInfo
	// signIn, when set, starts Gridline when its person signs in to this
	// computer, at their wish (local runs only), and unattended signs in to
	// Snowflake after such a start.
	signIn      *signInStart
	unattended  *unattendedStart
	supportMode string
	// version is the server's own, for the record of the files it writes.
	version        string
	supportManaged bool
}

// providerFor returns the data provider for whoever made the request. With
// per-person connections that is their own provider; otherwise a connection
// manager owns the provider so the browser can switch accounts at runtime.
// Every read goes through it, so the provider it gives keeps to the table rules.
func (app application) providerFor(ctx context.Context) (model.TableProvider, error) {
	provider, err := app.rawProviderFor(ctx)
	if err != nil {
		return nil, err
	}
	return app.governed(provider)
}

func (app application) rawProviderFor(ctx context.Context) (model.TableProvider, error) {
	if app.people != nil {
		return app.people.For(ctx, principalFrom(ctx))
	}
	if app.connections != nil {
		if id := connectionFrom(ctx); id != "" {
			provider, ok := app.connections.ExtraProvider(id)
			if !ok {
				return nil, errNoSuchConnection
			}
			return provider, nil
		}
		return app.connections.Provider(), nil
	}
	return app.provider, nil
}

func (app application) routes() http.Handler {
	if app.sessions == nil {
		app.sessions = newQuerySessionStore()
	}
	if app.sessions.cacheFor > 0 {
		// A shared store needs its expired rows removed; the in-memory one
		// removes them as it is used.
		app.sessions.logger = app.logger
		app.sessions.startSweeper(sessionSweepEach)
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
	if app.exports == nil {
		app.exports = newExportStore()
	}
	app.exports.logger = app.logger
	app.exports.startSweeper(sessionSweepEach)
	if app.staged != nil {
		app.staged.logger = app.logger
		// With caller identity only the person can remove their files, so
		// expired jobs are removed on their next visit instead.
		if app.people == nil {
			app.staged.startSweeper(sessionSweepEach, func(connection string) model.StagedExporter {
				provider, err := app.providerFor(withConnection(context.Background(), connection))
				if err != nil {
					return nil
				}
				exporter, _ := provider.(model.StagedExporter)
				return exporter
			})
		}
	}
	if app.audit != nil {
		app.audit.logger = app.logger
		app.audit.startRetrying(auditRetryEvery)
		if app.staged != nil {
			app.staged.onFinish = app.auditStagedExport
		}
	}
	if app.rules != nil {
		app.rules.logger = app.logger
	}
	if app.workbooks != nil {
		app.workbooks.logger = app.logger
		app.workbooks.startSweeper(sessionSweepEach)
	}
	if app.people != nil {
		sessions, callers := app.sessions, app.callers
		app.people.onEvict = func(who Principal) {
			sessions.stopOwner(who.ID)
			if callers != nil {
				callers.forget(who.ID)
			}
		}
		app.people.startJanitor(time.Minute)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+healthPath, func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("POST /api/v1/query-sessions", app.handleCreateQuerySession)
	mux.HandleFunc("/api/v1/query-sessions/", app.handleQuerySession)
	mux.HandleFunc("GET /api/v1/count", app.handleCount)
	mux.HandleFunc("GET /api/v1/counts", app.handleCountStatus)
	mux.HandleFunc("POST /api/v1/counts", app.handleCountRequest)
	mux.HandleFunc("GET /api/v1/sources", app.handleSources)
	mux.HandleFunc("GET /api/v1/databases", app.handleDatabases)
	mux.HandleFunc("GET /api/v1/source-search", app.handleSourceSearch)
	mux.HandleFunc("GET /api/v1/source-columns", app.handleSourceColumns)
	mux.HandleFunc("GET /api/v1/source-sample", app.handleSourceSample)
	mux.HandleFunc("GET /api/v1/source-info", app.handleSourceInfo)
	mux.HandleFunc("POST /api/v1/source-changes", app.handleSourceChanges)
	mux.HandleFunc("POST /api/v1/row-diff", app.handleRowDiff)
	mux.HandleFunc("GET /api/v1/spend", app.handleGetSpend)
	mux.HandleFunc("POST /api/v1/spend", app.handleAddSpend)
	mux.HandleFunc("PUT /api/v1/spend/limit", app.handleSpendLimit)
	mux.HandleFunc("PUT /api/v1/spend/cap", app.handleSpendCap)
	mux.HandleFunc("POST /api/v1/spend/import", app.handleImportSpend)
	mux.HandleFunc("GET /api/v1/query-history", app.handleGetQueryHistory)
	mux.HandleFunc("POST /api/v1/query-history", app.handleAddQueryHistory)
	mux.HandleFunc("DELETE /api/v1/query-history", app.handleClearQueryHistory)
	mux.HandleFunc("GET /api/v1/query-stats", app.handleQueryStats)
	mux.HandleFunc("GET /api/v1/support-bundle", app.handleSupportBundle)
	mux.HandleFunc("POST /api/v1/open-log-folder", app.handleOpenLogFolder)
	mux.HandleFunc("GET /api/v1/connection-choices", app.handleConnectionChoices)
	mux.HandleFunc("POST /api/v1/matching-count", app.handleMatchingCount)
	mux.HandleFunc("POST /api/v1/shown-figure", app.handleShownFigure)
	mux.HandleFunc("POST /api/v1/exports", app.handleCreateExport)
	mux.HandleFunc("GET /api/v1/exports/{id}/download", app.handleExportDownload)
	mux.HandleFunc("POST /api/v1/report-check", app.handleReportCheck)
	mux.HandleFunc("GET /api/v1/export-schedules", app.scheduleRoute(application.handleListSchedules))
	mux.HandleFunc("POST /api/v1/export-schedules", app.scheduleRoute(application.handleCreateSchedule))
	mux.HandleFunc("DELETE /api/v1/export-schedules/{id}", app.scheduleRoute(application.handleDeleteSchedule))
	mux.HandleFunc("POST /api/v1/export-schedules/{id}/run", app.scheduleRoute(application.handleRunSchedule))
	mux.HandleFunc("POST /api/v1/export-schedules/{id}/sheets", app.scheduleRoute(application.handleAddScheduleSheet))
	mux.HandleFunc("DELETE /api/v1/export-schedules/{id}/sheets/{sheet}", app.scheduleRoute(application.handleRemoveScheduleSheet))
	mux.HandleFunc("POST /api/v1/export-schedules/open-folder", app.scheduleRoute(application.handleOpenScheduleFolder))
	mux.HandleFunc("PUT /api/v1/export-schedules/restrictions", app.scheduleRoute(application.handleScheduleRestrictions))
	mux.HandleFunc("PUT /api/v1/export-schedules/{id}/email", app.scheduleRoute(application.handleScheduleEmail))
	mux.HandleFunc("PUT /api/v1/export-schedules/{id}/request", app.scheduleRoute(application.handleUpdateSchedule))
	mux.HandleFunc("PUT /api/v1/export-schedules/{id}/timing", app.scheduleRoute(application.handleRetimeSchedule))
	mux.HandleFunc("PUT /api/v1/export-schedules/{id}/paused", app.scheduleRoute(application.handlePauseSchedule))
	mux.HandleFunc("GET /api/v1/sign-in-start", app.handleGetSignInStart)
	mux.HandleFunc("PUT /api/v1/sign-in-start", app.handleSetSignInStart)
	mux.HandleFunc("POST /api/v1/quit", app.handleQuit)
	mux.HandleFunc("POST /api/v1/connection/stop-reconnecting", app.handleStopReconnecting)
	mux.HandleFunc("GET /api/v1/mail-server", app.handleGetMailServer)
	mux.HandleFunc("PUT /api/v1/mail-server", app.handleSaveMailServer)
	mux.HandleFunc("DELETE /api/v1/mail-server", app.handleRemoveMailServer)
	mux.HandleFunc("POST /api/v1/mail-server/test", app.handleTestMailServer)
	mux.HandleFunc("POST /api/v1/demo-person", app.handleDemoPerson)
	mux.HandleFunc("GET /api/v1/audit", app.handleAudit)
	mux.HandleFunc("POST /api/v1/audit/file", app.handleAuditFile)
	mux.HandleFunc("POST /api/v1/audit/schedules/{id}/pause", app.handleReviewerPause)
	mux.HandleFunc("POST /api/v1/audit/restrictions", app.handleAuditRestriction)
	mux.HandleFunc("GET /api/v1/table-rules", app.handleGetTableRules)
	mux.HandleFunc("GET /api/v1/table-rules/schedules", app.handleRuleSchedules)
	mux.HandleFunc("POST /api/v1/table-rules", app.handleSetTableRule)
	mux.HandleFunc("GET /api/v1/export-jobs", app.handleListStagedExports)
	mux.HandleFunc("GET /api/v1/export-jobs/{id}", app.handleGetStagedExport)
	mux.HandleFunc("DELETE /api/v1/export-jobs/{id}", app.handleDeleteStagedExport)
	mux.HandleFunc("GET /api/v1/export-jobs/{id}/files/{name}", app.handleDownloadStagedExport)
	mux.HandleFunc("GET /api/v1/export-jobs/{id}/record", app.handleStagedExportRecord)
	mux.HandleFunc("GET /api/v1/workbooks", app.handleListWorkbooks)
	mux.HandleFunc("POST /api/v1/workbooks", app.handleCreateWorkbook)
	mux.HandleFunc("GET /api/v1/workbooks/{id}", app.handleGetWorkbook)
	mux.HandleFunc("PUT /api/v1/workbooks/{id}", app.handleSaveWorkbook)
	mux.HandleFunc("DELETE /api/v1/workbooks/{id}", app.handleDeleteWorkbook)
	mux.HandleFunc("GET /api/v1/workbooks/trash", app.handleListTrashedWorkbooks)
	mux.HandleFunc("POST /api/v1/workbooks/{id}/restore", app.handleUntrashWorkbook)
	mux.HandleFunc("GET /api/v1/workbooks/{id}/versions", app.handleListWorkbookVersions)
	mux.HandleFunc("GET /api/v1/workbooks/{id}/versions/{version}", app.handleGetWorkbookVersion)
	mux.HandleFunc("POST /api/v1/workbooks/{id}/versions/{version}/restore", app.handleRestoreWorkbookVersion)
	mux.HandleFunc("GET /api/v1/workbooks/{id}/shares", app.handleWorkbookShares)
	mux.HandleFunc("PUT /api/v1/workbooks/{id}/shares", app.handleWorkbookShares)
	mux.HandleFunc("POST /api/v1/pivot", app.handlePivot)
	mux.HandleFunc("POST /api/v1/distinct-values", app.handleDistinctValues)
	mux.HandleFunc("POST /api/v1/column-statistics", app.handleColumnStatistics)
	mux.HandleFunc("/api/v1/connection", app.handleConnection)
	mux.HandleFunc("/api/v1/connection/profiles/", app.handleConnectionProfile)
	mux.HandleFunc("/api/v1/connections", app.handleConnections)
	mux.HandleFunc("/api/v1/connections/{id}", app.handleConnectionByID)
	mux.Handle("/", webHandler())
	return app.withMiddleware(mux)
}

func (app application) handleCount(w http.ResponseWriter, r *http.Request) {
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	counter, ok := provider.(model.ExactRowCounter)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "exact row count is not enabled"})
		return
	}
	started := time.Now()
	source := r.URL.Query().Get("source")
	// Where the provider can say, the answer names the query that counted
	// (or that it was counted earlier, or from metadata) for the Query history.
	if described, ok := provider.(model.DescribedRowCounter); ok {
		count, err := described.DescribedRowCount(r.Context(), source)
		if err != nil {
			app.writeProviderError(w, "count rows", err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"rows": count.Rows, "exact": true, "elapsedMs": time.Since(started).Milliseconds(), "queryId": count.QueryID, "basis": count.Basis})
		return
	}
	count, err := counter.ExactRowCount(r.Context(), source)
	if err != nil {
		app.writeProviderError(w, "count rows", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"rows": count, "exact": true, "elapsedMs": time.Since(started).Milliseconds()})
}

func (app application) handleCountStatus(w http.ResponseWriter, r *http.Request) {
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	counter, ok := provider.(model.AsyncExactRowCounter)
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
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	counter, ok := provider.(model.AsyncExactRowCounter)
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
	if status.State == model.ExactCountQueued || status.State == model.ExactCountRunning {
		responseStatus = http.StatusAccepted
	}
	writeJSON(w, responseStatus, status)
}

func (app application) handleSources(w http.ResponseWriter, r *http.Request) {
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	catalog, ok := provider.(model.SourceCatalog)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "source selection is not enabled"})
		return
	}
	var sources []model.DataSource
	if database := r.URL.Query().Get("database"); database != "" {
		browser, ok := provider.(model.DatabaseCatalog)
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "database selection is not enabled"})
			return
		}
		ctx := r.Context()
		if r.URL.Query().Get("refresh") == "1" {
			ctx = model.WithFreshCatalog(ctx)
		}
		sources, err = browser.SourcesIn(ctx, database)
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
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	browser, ok := provider.(model.DatabaseCatalog)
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
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	catalog, ok := provider.(model.SourceCatalog)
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

func (app application) writeProviderError(w http.ResponseWriter, operation string, err error) {
	message := err.Error()
	status := http.StatusBadRequest
	app.logger.Error("provider request failed", "operation", operation, "error", err)
	if errors.Is(err, errTooManyPeople) {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
		return
	}
	var shown model.ShownError
	if errors.As(err, &shown) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": shown.Message})
		return
	}
	if errors.Is(err, model.ErrSearchDisabled) {
		// The person can act on this one, so it is shown as written.
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": model.ErrSearchDisabled.Error()})
		return
	}
	lower := strings.ToLower(message)
	if strings.Contains(lower, "time travel data is not available") || strings.Contains(lower, "future data is not yet available") {
		// Reading as of a time Snowflake cannot serve: the person can pick another.
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Snowflake has no history for this table at that time: it is older than the table's time travel period, or earlier than the table existed."})
		return
	}
	if problem := warehouseProblem(err); problem != "" {
		// The person (or their administrator) can act on this one.
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": problem})
		return
	}
	if strings.Contains(lower, "snowflake") {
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
		if r.URL.Path == healthPath {
			// The platform's readiness probe reaches the container directly and
			// carries no identity; the answer reveals nothing.
			next.ServeHTTP(w, r)
			return
		}
		identify := app.identify
		if identify == nil {
			identify = localIdentity
		}
		principal, err := identify(r)
		if errors.Is(err, errTooManyPeople) {
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
			return
		}
		if err != nil || principal.ID == "" {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "sign in to continue"})
			return
		}
		if app.people != nil {
			app.people.Touch(principal.ID)
		}
		if app.hosted != nil {
			app.hosted.visited(principal.ID)
		}
		ctx := withPrincipal(r.Context(), principal)
		if id := r.Header.Get(connectionHeader); id != "" {
			// Only a local run has added connections; everywhere else the header
			// is refused rather than quietly answered from the primary one.
			if app.connections == nil || app.connections.Info().Managed || app.people != nil {
				writeJSON(w, http.StatusBadRequest, map[string]string{"error": "this deployment has one connection"})
				return
			}
			if _, ok := app.connections.ExtraProvider(id); !ok {
				writeJSON(w, http.StatusNotFound, map[string]string{"error": errNoSuchConnection.Error()})
				return
			}
			ctx = withConnection(ctx, id)
		}
		if raw := r.Header.Get(asOfHeader); raw != "" {
			asOfCtx, status, message := app.withAsOfFrom(ctx, raw)
			if message != "" {
				writeJSON(w, status, map[string]string{"error": message})
				return
			}
			ctx = asOfCtx
		}
		if message := app.spendCapRefusal(r.WithContext(ctx)); message != "" {
			writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": message, "code": "spend-cap"})
			return
		}
		ctx = app.stamped(ctx)
		next.ServeHTTP(w, r.WithContext(ctx))
		app.logger.Info("request", "method", r.Method, "path", r.URL.Path, "duration", time.Since(started))
	})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
