package server

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"sort"
	"strconv"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// Staged exports (docs/staged-exports-design.md): for results too large to
// stream, Snowflake runs the query in the background and writes the file into
// a stage only the identity that ran it can read. A job moves on whenever its
// owner asks about it, on any instance: query done → copy started → copy done →
// files listed. Each step is claimed in the repository first, so two instances
// never both take it.

const (
	stagedKeepFor         = 24 * time.Hour
	stagedDefaultMinutes  = 60
	stagedRunningPerOwner = 2
	stagedKeptPerOwner    = 10
	stagedSweepBatch      = 50
	stagedMemoryMaximum   = 1000
	// stagedStepTimeout bounds the Snowflake calls made while answering one request.
	stagedStepTimeout = 30 * time.Second
	// stagedDownloadsAtOnce bounds how many files one instance passes on at a
	// time, each of which needs a temporary copy on disk.
	stagedDownloadsAtOnce = 4
	stagedCopyChunk       = 1 << 20
)

var stagedFormats = map[string]bool{"csv": true, "tsv": true, "jsonl": true, "parquet": true}

const (
	stagedQueryFailed = "Snowflake could not run the export; check the filters and try again"
	stagedWriteFailed = "Snowflake could not write the file (one file holds at most 5 GB); try Parquet, fewer columns or a filter"
)

type stagedExportStore struct {
	repository model.StagedExportRepository
	logger     *slog.Logger
	now        func() time.Time
	limits     model.StagedLimits
	rowLimit   int64
	timeout    time.Duration
	downloads  chan struct{}
	// onFinish, when set, is told of each job that ends, once.
	onFinish func(model.StagedExport)

	stop    chan struct{}
	started sync.Once
	closed  sync.Once
}

func newStagedExportStore(repository model.StagedExportRepository) *stagedExportStore {
	store := &stagedExportStore{
		repository: repository, logger: slog.Default(), now: time.Now,
		limits:   model.StagedLimits{Running: stagedRunningPerOwner, Kept: stagedKeptPerOwner},
		rowLimit: model.MaxExportRowLimit, timeout: stagedDefaultMinutes * time.Minute,
		downloads: make(chan struct{}, stagedDownloadsAtOnce), stop: make(chan struct{}),
	}
	if value, err := strconv.ParseInt(os.Getenv("GRIDLINE_EXPORT_STAGED_MAX_ROWS"), 10, 64); err == nil && value > 0 {
		store.rowLimit = min(value, model.MaxStagedExportRowLimit)
	}
	if value, err := strconv.Atoi(os.Getenv("GRIDLINE_EXPORT_STAGED_MAX_MINUTES")); err == nil && value > 0 {
		store.timeout = time.Duration(min(value, 24*60)) * time.Minute
	}
	return store
}

// stagedExportView is what the browser sees of a job: no query ids and no
// stage paths.
type stagedExportView struct {
	ID        string             `json:"id"`
	FileName  string             `json:"fileName"`
	Format    string             `json:"format"`
	Status    string             `json:"status"`
	Rows      int64              `json:"rows,omitempty"`
	Truncated bool               `json:"truncated,omitempty"`
	RowLimit  int64              `json:"rowLimit"`
	Files     []model.StagedFile `json:"files,omitempty"`
	Size      int64              `json:"size,omitempty"`
	// Part is the part being written, for an export split into several files.
	Part      int       `json:"part,omitempty"`
	Problem   string    `json:"problem,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
	ExpiresAt time.Time `json:"expiresAt"`
}

func viewStagedExport(job model.StagedExport) stagedExportView {
	status := "preparing"
	switch job.Phase {
	case model.StagedReady:
		status = "ready"
	case model.StagedFailed:
		status = "failed"
	case model.StagedCancelled:
		status = "cancelled"
	}
	view := stagedExportView{
		ID: job.ID, FileName: job.FileName, Format: job.Format, Status: status, Rows: job.Rows, Truncated: job.Truncated,
		RowLimit: job.RowLimit, Part: job.Part, Files: job.Files, Problem: job.Problem, CreatedAt: job.CreatedAt, ExpiresAt: job.ExpiresAt,
	}
	for _, file := range job.Files {
		view.Size += file.Size
	}
	return view
}

// start records a job and submits its query.
func (store *stagedExportStore) start(ctx context.Context, exporter model.StagedExporter, owner, connection, asOf string, spec model.QuerySpec, restricted, rules []string, fileName, format string, record model.StagedExport) (model.StagedExport, error) {
	id, err := newOpaqueID()
	if err != nil {
		return model.StagedExport{}, err
	}
	now := store.now().UTC()
	job := model.StagedExport{
		ID: id, Owner: owner, Connection: connection, AsOf: asOf, Spec: spec, RestrictedColumns: restricted, RulesAtStart: rules, FileName: fileName, Format: format, RowLimit: store.rowLimit,
		Phase: model.StagedQuerying, CreatedAt: now, ExpiresAt: now.Add(stagedKeepFor),
		HiddenColumns: record.HiddenColumns, NotesLeftOut: record.NotesLeftOut, TypedLeftOut: record.TypedLeftOut, Labels: record.Labels, SourceTypes: record.SourceTypes,
	}
	if err := store.repository.Create(ctx, job, store.limits); err != nil {
		return model.StagedExport{}, err
	}
	queryID, err := exporter.StartStagedExport(pinnedContext(ctx, job.AsOf), spec, job.RowLimit, false)
	if err != nil {
		if _, removeErr := store.repository.Delete(context.WithoutCancel(ctx), id, owner); removeErr != nil {
			store.logger.Error("remove staged export", "error", removeErr)
		}
		return model.StagedExport{}, err
	}
	job.QueryID = queryID
	if _, err := store.repository.Advance(ctx, job, model.StagedQuerying); err != nil {
		return model.StagedExport{}, err
	}
	store.logger.Info("staged export started", "person", owner, "source", spec.Source, "format", format, "rowLimit", job.RowLimit, "queryId", queryID)
	return job, nil
}

// advance moves a running job on as far as Snowflake allows now, and returns
// it as stored.
func (store *stagedExportStore) advance(ctx context.Context, exporter model.StagedExporter, job model.StagedExport) (model.StagedExport, error) {
	if !model.StagedRunning(job.Phase) {
		return job, nil
	}
	if job.QueryID == "" {
		// Another instance is between claiming a step and submitting it; if it
		// never finished doing so, the time limit ends the job.
		if store.now().UTC().Sub(job.CreatedAt) > store.timeout {
			return store.finish(ctx, exporter, job, model.StagedFailed, store.timeoutMessage(), "no statement was submitted")
		}
		return job, nil
	}
	state, err := exporter.StagedQueryState(ctx, job.QueryID)
	if err != nil {
		return job, err
	}
	switch {
	case state.Failed && job.Phase == model.StagedQuerying:
		return store.finish(ctx, exporter, job, model.StagedFailed, stagedQueryFailed, state.Problem)
	case state.Failed && job.Probing:
		return store.probeFinished(ctx, exporter, job)
	case state.Failed:
		// A write that failed may have been too big for one file: try parts, or
		// a smaller part, before giving up.
		var retried model.StagedExport
		var applies bool
		var err error
		if job.PartRows == 0 {
			retried, applies, err = store.splitAfterFailure(ctx, exporter, job)
		} else {
			retried, applies, err = store.retryPart(ctx, exporter, job)
		}
		if err != nil && !errors.Is(err, model.ErrStagedNotSplittable) {
			return job, err
		}
		if applies {
			store.logger.Info("staged export retried in parts", "person", job.Owner, "rows", job.Rows, "part", retried.Part, "partRows", retried.PartRows)
			return retried, nil
		}
		return store.finish(ctx, exporter, job, model.StagedFailed, stagedWriteFailed, state.Problem)
	case !state.Done:
		if store.now().UTC().Sub(job.CreatedAt) > store.timeout {
			if err := exporter.CancelQuery(ctx, job.QueryID); err != nil {
				store.logger.Error("cancel staged export", "error", err)
			}
			return store.finish(ctx, exporter, job, model.StagedFailed, store.timeoutMessage(), "timed out")
		}
		return job, nil
	case job.Phase == model.StagedQuerying:
		return store.write(ctx, exporter, job, state.Rows)
	case job.Probing:
		return store.probeFinished(ctx, exporter, job)
	case job.PartRows > 0:
		return store.partFinished(ctx, exporter, job)
	default:
		files, err := exporter.StagedFiles(ctx, job.ID)
		if err != nil {
			return job, err
		}
		return store.ready(ctx, job, files)
	}
}

// ready ends a job whose files are all written.
func (store *stagedExportStore) ready(ctx context.Context, job model.StagedExport, files []model.StagedFile) (model.StagedExport, error) {
	next := job
	next.Phase, next.QueryID, next.Files = model.StagedReady, "", files
	if won, err := store.claim(ctx, &next, job.Phase); err != nil || !won {
		if err != nil {
			return job, err
		}
		return next, nil
	}
	store.logger.Info("staged export", "person", job.Owner, "source", job.Spec.Source, "format", job.Format, "rows", job.Rows,
		"bytes", filesSize(files), "files", len(files), "outcome", map[bool]string{true: "truncated", false: "complete"}[job.Truncated], "queryId", job.ResultID,
		"duration", store.now().UTC().Sub(job.CreatedAt))
	return next, nil
}

// write claims the copy step, then submits the copy of the finished query.
func (store *stagedExportStore) write(ctx context.Context, exporter model.StagedExporter, job model.StagedExport, produced int64) (model.StagedExport, error) {
	next := job
	next.Phase, next.QueryID, next.ResultID = model.StagedWriting, "", job.QueryID
	next.Rows, next.Truncated = min(produced, job.RowLimit), produced > job.RowLimit
	if won, err := store.claim(ctx, &next, model.StagedQuerying); err != nil || !won {
		if err != nil {
			return job, err
		}
		return next, nil
	}
	if job.Numbered {
		// The query was run again for the row number: write it in parts straight away.
		next.PartRows = min(stagedFirstPartRows, next.Rows)
		return store.startPart(ctx, exporter, next, false)
	}
	if next.Rows >= stagedProbeMinRows {
		// An ordered result this big is sampled first; one that cannot be cut
		// into parts just skips the sample.
		probe := model.StagedWrite{
			JobID: job.ID, Spec: job.Spec, ResultID: next.ResultID, Format: job.Format, RowLimit: job.RowLimit,
			FileName: stagedProbeFileName(job.FileName), ToRow: stagedProbeRows,
		}
		if copyID, err := exporter.WriteStagedExport(ctx, probe); err == nil {
			claimed := next
			claimed.QueryID, claimed.Probing = copyID, true
			if _, err := store.repository.Advance(ctx, claimed, model.StagedWriting); err != nil {
				return next, err
			}
			return claimed, nil
		}
	}
	copyID, err := exporter.WriteStagedExport(ctx, model.StagedWrite{
		JobID: job.ID, Spec: job.Spec, ResultID: next.ResultID, Format: job.Format, FileName: job.FileName, RowLimit: job.RowLimit,
	})
	if err != nil {
		return store.finish(ctx, exporter, next, model.StagedFailed, stagedWriteFailed, err.Error())
	}
	claimed := next
	claimed.QueryID = copyID
	if _, err := store.repository.Advance(ctx, claimed, model.StagedWriting); err != nil {
		return next, err
	}
	return claimed, nil
}

// claim stores next if the job is still in phase from, and reports whether it
// did. If another instance moved the job first, next becomes the job as that
// instance stored it.
func (store *stagedExportStore) claim(ctx context.Context, next *model.StagedExport, from string) (bool, error) {
	stored, err := store.repository.Advance(ctx, *next, from)
	if err != nil || stored {
		if stored && store.onFinish != nil && !model.StagedRunning(next.Phase) {
			store.onFinish(*next)
		}
		return stored, err
	}
	current, found, err := store.repository.Get(ctx, next.ID, next.Owner)
	if err != nil {
		return false, err
	}
	if !found {
		return false, errStagedExportGone
	}
	*next = current
	return false, nil
}

var errStagedExportGone = errors.New("this export was removed")

func (store *stagedExportStore) timeoutMessage() string {
	return fmt.Sprintf("the export took longer than %d minutes and was stopped; add a filter and try again", int(store.timeout.Minutes()))
}

// finish ends a job with a message for the person; detail goes to the log.
func (store *stagedExportStore) finish(ctx context.Context, exporter model.StagedExporter, job model.StagedExport, phase, message, detail string) (model.StagedExport, error) {
	store.logger.Error("staged export stopped", "person", job.Owner, "source", job.Spec.Source, "phase", job.Phase, "detail", detail)
	if job.Phase == model.StagedWriting || job.Phase == model.StagedSplitting {
		if err := exporter.RemoveStagedFiles(ctx, job.ID); err != nil {
			store.logger.Error("remove staged export files", "error", err)
		}
	}
	next := job
	next.Phase, next.QueryID, next.Problem, next.Files = phase, "", message, nil
	if _, err := store.claim(ctx, &next, job.Phase); err != nil {
		return job, err
	}
	return next, nil
}

// remove cancels a running job, removes its files and forgets it.
func (store *stagedExportStore) remove(ctx context.Context, exporter model.StagedExporter, job model.StagedExport) error {
	if model.StagedRunning(job.Phase) && job.QueryID != "" {
		if err := exporter.CancelQuery(ctx, job.QueryID); err != nil {
			store.logger.Error("cancel staged export", "error", err)
		}
	}
	if err := exporter.RemoveStagedFiles(ctx, job.ID); err != nil {
		return err
	}
	_, err := store.repository.Delete(ctx, job.ID, job.Owner)
	return err
}

// startSweeper removes expired jobs and their files, as the identity that ran
// them. It runs only where that identity is available without a request (one
// connection for everyone); with caller identity each person's expired jobs
// are removed on their next visit instead.
func (store *stagedExportStore) startSweeper(every time.Duration, exporter func(connection string) model.StagedExporter) {
	store.started.Do(func() {
		go func() {
			ticker := time.NewTicker(every)
			defer ticker.Stop()
			for {
				select {
				case <-store.stop:
					return
				case <-ticker.C:
					store.sweep(exporter)
				}
			}
		}()
	})
}

func (store *stagedExportStore) sweep(exporter func(connection string) model.StagedExporter) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	expired, err := store.repository.ListExpired(ctx, store.now().UTC(), stagedSweepBatch)
	if err != nil {
		store.logger.Error("list expired staged exports", "error", err)
		return
	}
	for _, job := range expired {
		// A job on a connection that was closed keeps its files until that
		// connection is added again; the next sweep tries once more.
		owner := exporter(job.Connection)
		if owner == nil {
			continue
		}
		if err := store.remove(ctx, owner, job); err != nil {
			store.logger.Error("remove expired staged export", "error", err)
		}
	}
}

// Close stops the sweeper.
func (store *stagedExportStore) Close() {
	store.closed.Do(func() { close(store.stop) })
}

// ---- HTTP ------------------------------------------------------------------

// stagedExporterFor returns the requester's provider as a staged exporter, or
// writes the reason it cannot be used.
func (app application) stagedExporterFor(w http.ResponseWriter, r *http.Request) (model.StagedExporter, bool) {
	return app.stagedExporterOn(w, r, connectionFrom(r.Context()))
}

// stagedExporterOn is stagedExporterFor for a named connection: a job runs on
// the one it was started on, whatever the later request carries.
func (app application) stagedExporterOn(w http.ResponseWriter, r *http.Request, connection string) (model.StagedExporter, bool) {
	if app.staged == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "large exports are not turned on"})
		return nil, false
	}
	provider, err := app.providerFor(withConnection(r.Context(), connection))
	if errors.Is(err, errNoSuchConnection) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "that connection was closed; add it again to use this export"})
		return nil, false
	}
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return nil, false
	}
	exporter, ok := provider.(model.StagedExporter)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "large exports need a Snowflake connection"})
		return nil, false
	}
	return exporter, true
}

// stagedExporterQuiet is the provider of a named connection as a staged
// exporter, or nil when there is none to use.
func (app application) stagedExporterQuiet(ctx context.Context, connection string) model.StagedExporter {
	provider, err := app.providerFor(withConnection(ctx, connection))
	if err != nil {
		return nil
	}
	exporter, _ := provider.(model.StagedExporter)
	return exporter
}

// startStagedExport handles POST /api/v1/exports with "staged": true, after the
// definition was validated exactly as for a streamed export.
func (app application) startStagedExport(w http.ResponseWriter, r *http.Request, request exportRequest, spec model.QuerySpec, format exportFormat, fileName string) {
	if request.Pivot != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "a pivot is exported directly; large exports are for rows"})
		return
	}
	if !stagedFormats[format.Name] {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "a large export is written as CSV, TSV, JSON lines or Parquet"})
		return
	}
	exporter, ok := app.stagedExporterFor(w, r)
	if !ok {
		return
	}
	ruled, err := app.ruleExport(model.ExportTicket{Spec: spec, RestrictedColumns: restrictedKeys(request.RestrictedColumns)})
	if err != nil {
		app.writeProviderError(w, "start staged export", err)
		return
	}
	spec, request.RestrictedColumns = ruled.Spec, ruled.RestrictedColumns
	asked := exportEvent(model.AuditExportAsk, model.ExportTicket{Spec: spec, FileName: fileName, Format: format.Name, AsOf: asOfText(r.Context()), RestrictedColumns: restrictedKeys(request.RestrictedColumns), RestrictedLeftOut: leftOutCount(request.RestrictedLeftOut)})
	if !app.auditFirst(w, r, asked) {
		return
	}
	// Before the query is sent: a rule made meanwhile holds the file back.
	inForce, err := app.rulesInForce()
	if err != nil {
		app.auditNotDone(r, asked)
		app.writeProviderError(w, "start staged export", err)
		return
	}
	record := model.StagedExport{HiddenColumns: restrictedKeys(request.HiddenColumns), NotesLeftOut: leftOutCount(request.NotesLeftOut), TypedLeftOut: leftOutCount(request.TypedLeftOut)}
	if provider, err := app.providerFor(r.Context()); err == nil {
		record.Labels, record.SourceTypes = app.recordFields(r.Context(), provider, spec.Source, spec.CalculatedColumns)
	}
	job, err := app.staged.start(r.Context(), exporter, principalFrom(r.Context()).ID, connectionFrom(r.Context()), asOfText(r.Context()), spec, restrictedKeys(request.RestrictedColumns), inForce, fileName, format.Name, record)
	if err != nil {
		app.auditNotDone(r, asked)
	}
	if errors.Is(err, model.ErrStagedExportCapacity) {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": err.Error()})
		return
	}
	if err != nil {
		app.writeProviderError(w, "start staged export", err)
		return
	}
	writeJSON(w, http.StatusAccepted, viewStagedExport(job))
}

func (app application) handleListStagedExports(w http.ResponseWriter, r *http.Request) {
	if _, ok := app.stagedExporterFor(w, r); !ok {
		return
	}
	owner := principalFrom(r.Context()).ID
	jobs, err := app.staged.repository.ListOwned(r.Context(), owner)
	if err != nil {
		app.logger.Error("list staged exports", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": exportsUnavailable})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), stagedStepTimeout)
	defer cancel()
	now := app.staged.now().UTC()
	views := make([]stagedExportView, 0, len(jobs))
	for _, job := range jobs {
		exporter := app.stagedExporterQuiet(ctx, job.Connection)
		if exporter == nil {
			// Its connection was closed: the job is listed as last stored, and its
			// files are cared for once the connection is added again.
			if job.ExpiresAt.After(now) {
				views = append(views, viewStagedExport(job))
			}
			continue
		}
		if !job.ExpiresAt.After(now) {
			// Removed as the owner, who may be the only identity able to.
			if err := app.staged.remove(ctx, exporter, job); err != nil {
				app.logger.Error("remove expired staged export", "error", err)
			}
			continue
		}
		current, err := app.staged.advance(ctx, exporter, job)
		if err != nil {
			app.logger.Error("check staged export", "error", err)
		}
		if !errors.Is(err, errStagedExportGone) {
			views = append(views, viewStagedExport(current))
		}
	}
	sort.SliceStable(views, func(i, j int) bool { return views[i].CreatedAt.After(views[j].CreatedAt) })
	writeJSON(w, http.StatusOK, map[string]any{"exports": views})
}

// ownedStagedExport reads the requester's unexpired job, or answers 404.
func (app application) ownedStagedExport(w http.ResponseWriter, r *http.Request) (model.StagedExport, bool) {
	id := r.PathValue("id")
	if !validOpaqueID(id) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "export not found"})
		return model.StagedExport{}, false
	}
	job, found, err := app.staged.repository.Get(r.Context(), id, principalFrom(r.Context()).ID)
	if err != nil {
		app.logger.Error("read staged export", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": exportsUnavailable})
		return model.StagedExport{}, false
	}
	if !found || !job.ExpiresAt.After(app.staged.now().UTC()) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "export not found"})
		return model.StagedExport{}, false
	}
	return job, true
}

func (app application) handleGetStagedExport(w http.ResponseWriter, r *http.Request) {
	job, ok := app.ownedStagedExport(w, r)
	if !ok {
		return
	}
	exporter, ok := app.stagedExporterOn(w, r, job.Connection)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), stagedStepTimeout)
	defer cancel()
	current, err := app.staged.advance(ctx, exporter, job)
	if errors.Is(err, errStagedExportGone) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "export not found"})
		return
	}
	if err != nil {
		app.logger.Error("check staged export", "error", err)
	}
	writeJSON(w, http.StatusOK, viewStagedExport(current))
}

func (app application) handleDeleteStagedExport(w http.ResponseWriter, r *http.Request) {
	job, ok := app.ownedStagedExport(w, r)
	if !ok {
		return
	}
	exporter, ok := app.stagedExporterOn(w, r, job.Connection)
	if !ok {
		return
	}
	if err := app.staged.remove(r.Context(), exporter, job); err != nil {
		app.writeProviderError(w, "remove staged export", err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func stagedEvent(job model.StagedExport, outcome string) model.AuditEvent {
	event := exportEvent(model.AuditExportFinish, model.ExportTicket{Spec: job.Spec, FileName: job.FileName, Format: job.Format, AsOf: job.AsOf, RestrictedColumns: job.RestrictedColumns})
	event.Person, event.SubjectID, event.Outcome, event.QueryID = job.Owner, job.ID, outcome, job.QueryID
	if job.Phase == model.StagedReady {
		rows := job.Rows
		event.Rows = &rows
	}
	return event
}

// auditStagedExport records that a file Snowflake prepared is ready, or that
// it failed. Each download of it is recorded too.
func (app application) auditStagedExport(job model.StagedExport) {
	event := stagedEvent(job, viewStagedExport(job).Status)
	event.Detail = "Prepared in Snowflake; " + event.Detail
	app.audit.later(event)
}

// handleDownloadStagedExport passes one finished file to the browser, read
// from the stage as the identity that wrote it. The file stays in the stage
// until the job expires or is removed, so a failed download can be retried.
func (app application) handleDownloadStagedExport(w http.ResponseWriter, r *http.Request) {
	job, ok := app.ownedStagedExport(w, r)
	if !ok {
		return
	}
	exporter, ok := app.stagedExporterOn(w, r, job.Connection)
	if !ok {
		return
	}
	name := r.PathValue("name")
	var file *model.StagedFile
	for index := range job.Files {
		if job.Files[index].Name == name {
			file = &job.Files[index]
		}
	}
	if job.Phase != model.StagedReady || file == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "export file not found"})
		return
	}
	if err := app.stagedStillAllowed(job); err != nil {
		app.writeProviderError(w, "download staged export", err)
		return
	}
	select {
	case app.staged.downloads <- struct{}{}:
		defer func() { <-app.staged.downloads }()
	default:
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "too many large downloads are running; try again in a minute"})
		return
	}
	started := time.Now()
	content, size, err := exporter.OpenStagedFile(r.Context(), job.ID, file.Name)
	if err != nil {
		app.writeProviderError(w, "read staged export file", err)
		return
	}
	defer content.Close()
	format, known := exportFormats[job.Format]
	contentType := "application/octet-stream"
	if known {
		contentType = format.ContentType
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", `attachment; filename="`+job.FileName+`"`)
	w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	written, copyErr := copyExtendingDeadline(w, content)
	outcome := "complete"
	if copyErr != nil {
		outcome = "failed"
	}
	app.logger.Info("staged export download", "person", job.Owner, "source", job.Spec.Source, "format", job.Format, "bytes", written,
		"outcome", outcome, "duration", time.Since(started))
	downloaded := stagedEvent(job, outcome)
	downloaded.Detail = "Downloaded a file prepared in Snowflake; " + downloaded.Detail
	app.audit.later(downloaded)
	if copyErr != nil {
		app.logger.Error("staged export download stopped", "person", job.Owner, "error", copyErr)
		panic(http.ErrAbortHandler)
	}
}

// copyExtendingDeadline copies a file to the response, moving the write
// deadline on after each chunk so a long download is not cut off.
func copyExtendingDeadline(w http.ResponseWriter, content io.Reader) (int64, error) {
	buffer := make([]byte, stagedCopyChunk)
	var written int64
	for {
		extendWriteDeadline(w)
		read, err := content.Read(buffer)
		if read > 0 {
			sent, writeErr := w.Write(buffer[:read])
			written += int64(sent)
			if writeErr != nil {
				return written, writeErr
			}
		}
		if errors.Is(err, io.EOF) {
			return written, nil
		}
		if err != nil {
			return written, err
		}
	}
}

// ---- memory repository -----------------------------------------------------

// memoryStagedRepository keeps jobs in this process, for a single instance.
type memoryStagedRepository struct {
	mu      sync.Mutex
	jobs    map[string]model.StagedExport
	maximum int
}

func newMemoryStagedRepository(maximum int) *memoryStagedRepository {
	return &memoryStagedRepository{jobs: make(map[string]model.StagedExport), maximum: maximum}
}

func (repository *memoryStagedRepository) Create(_ context.Context, job model.StagedExport, limits model.StagedLimits) error {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	if len(repository.jobs) >= repository.maximum {
		return model.ErrStagedExportCapacity
	}
	kept, running := 0, 0
	for _, existing := range repository.jobs {
		if existing.Owner == job.Owner {
			kept++
			if model.StagedRunning(existing.Phase) {
				running++
			}
		}
	}
	if kept >= limits.Kept || running >= limits.Running {
		return model.ErrStagedExportCapacity
	}
	repository.jobs[job.ID] = job
	return nil
}

func (repository *memoryStagedRepository) Get(_ context.Context, id, owner string) (model.StagedExport, bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	job, ok := repository.jobs[id]
	if !ok || job.Owner != owner {
		return model.StagedExport{}, false, nil
	}
	return job, true, nil
}

func (repository *memoryStagedRepository) ListOwned(_ context.Context, owner string) ([]model.StagedExport, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	var jobs []model.StagedExport
	for _, job := range repository.jobs {
		if job.Owner == owner {
			jobs = append(jobs, job)
		}
	}
	return jobs, nil
}

func (repository *memoryStagedRepository) Advance(_ context.Context, job model.StagedExport, from string) (bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	current, ok := repository.jobs[job.ID]
	if !ok || current.Owner != job.Owner || current.Phase != from {
		return false, nil
	}
	repository.jobs[job.ID] = job
	return true, nil
}

func (repository *memoryStagedRepository) Delete(_ context.Context, id, owner string) (bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	job, ok := repository.jobs[id]
	if !ok || job.Owner != owner {
		return false, nil
	}
	delete(repository.jobs, id)
	return true, nil
}

func (repository *memoryStagedRepository) ListExpired(_ context.Context, now time.Time, limit int) ([]model.StagedExport, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	var jobs []model.StagedExport
	for _, job := range repository.jobs {
		if !job.ExpiresAt.After(now) && len(jobs) < limit {
			jobs = append(jobs, job)
		}
	}
	return jobs, nil
}
