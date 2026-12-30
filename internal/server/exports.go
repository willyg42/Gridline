package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// Full filtered export: every row the current search and filters select, in the
// current column order, as a CSV file streamed to the browser's download
// manager. It is two steps so that a bad definition is reported in the app and
// the download itself is a plain link the browser writes straight to disk:
//
//  1. POST /api/v1/exports validates the structured definition and returns an
//     opaque, single-use, short-lived download id owned by the requesting person.
//  2. GET /api/v1/exports/{id}/download runs the query as that person and
//     streams rows. Nothing is buffered, in the server or in the browser.
//
// Limits keep this safe to leave open: a row cap, a time limit, one running
// export per person, a small number overall, and an audit log line per export.

const (
	// Defaults; operators change them with GRIDLINE_EXPORT_MAX_ROWS and
	// GRIDLINE_EXPORT_MAX_MINUTES. Streaming through this server suits results up
	// to a few million rows; larger ones need staged files in the warehouse.
	defaultExportRowLimit = 1_000_000
	defaultExportTimeout  = 15 * time.Minute
	exportTicketTTL       = 2 * time.Minute
	exportMaxTickets      = 256
	exportMaxActive       = 4
	exportFlushEveryRows  = 500
	exportWriteDeadline   = 2 * time.Minute
	exportFileNameMaxSize = 60
)

type exportRequest struct {
	model.QuerySpec
	FileName string `json:"fileName"`
	Format   string `json:"format"`
	// Pivot, when set, exports every cell of this pivot instead of the rows.
	Pivot *model.PivotSpec `json:"pivot,omitempty"`
	// MeasureNames are custom names for the pivot's values, used as headers.
	MeasureNames []string `json:"measureNames,omitempty"`
	// PivotOptions make the pivot's file match it as shown.
	PivotOptions model.PivotExportOptions `json:"pivotOptions,omitzero"`
	// Staged has Snowflake write the file in the background instead of
	// streaming it (see staged_exports.go).
	Staged bool `json:"staged,omitempty"`
	// Edits are the typed cells to list on an extra sheet of an Excel file.
	Edits []model.ExportEdit `json:"edits,omitempty"`
	// NotesLeftOut counts the sheet's cell notes, which the file leaves out.
	NotesLeftOut int `json:"notesLeftOut,omitempty"`
	// TypedLeftOut counts the sheet's typed cells the file does not list.
	TypedLeftOut int `json:"typedLeftOut,omitempty"`
	// HiddenColumns are the keys of the columns hidden on the sheet, which a
	// file of rows is without: its record and a scheduled run's email name them.
	HiddenColumns []string `json:"hiddenColumns,omitempty"`
	// ComparedLeftOut says that the values of the table the pivot is compared
	// with are not in the file, and why.
	ComparedLeftOut *model.ComparedLeftOut `json:"comparedLeftOut,omitempty"`
	// RestrictedLeftOut counts the sheet's restricted columns. Whether the
	// file is without them is worked out from the file (restricted_use.go).
	RestrictedLeftOut int `json:"restrictedLeftOut,omitempty"`
	// RestrictedColumns are those columns' keys, for the file's record and a
	// scheduled run's email to name them (names only, never values).
	RestrictedColumns []string `json:"restrictedColumns,omitempty"`
	// RestrictedKept are those of RestrictedColumns a scheduled view still
	// writes: scheduled before they were restricted, and not taken out since.
	RestrictedKept []string `json:"restrictedKept,omitempty"`
	// RestrictedChosen are the columns, restricted or built from one, that the
	// person was asked about when scheduling this and sends all the same. It is
	// the browser's word, for the audit log.
	RestrictedChosen []string `json:"restrictedChosen,omitempty"`
	// RestrictedCompared are the restricted columns of the table a pivot is
	// compared with, by that table's keys.
	RestrictedCompared []string `json:"restrictedCompared,omitempty"`
	// TakenOut is what a restriction took out besides those columns: checked
	// against the export before any of it is told (restricted_taken_out.go).
	TakenOut *model.RestrictedTakenOut `json:"takenOut,omitempty"`
	// Sheet is the worksheet tab's name, for an Excel file's data sheet.
	Sheet string `json:"sheet,omitempty"`
	// ConditionalFormats are the sheet's conditional formatting rules.
	ConditionalFormats []model.ExportRule `json:"conditionalFormats,omitempty"`
	// Report, when set, is a report sheet (report_sheet.go), which only a
	// scheduled export takes.
	Report *sheetReport `json:"report,omitempty"`
}

// leavesOut are the restricted columns a view's file is written without.
func (request exportRequest) leavesOut() []string {
	kept := restrictedKeys(request.RestrictedKept)
	return slices.DeleteFunc(restrictedKeys(request.RestrictedColumns), func(key string) bool { return slices.Contains(kept, key) })
}

// exportRules are a request's rules for its file: those on a column the file
// leaves out only name it, so what they compare with is neither kept nor told.
func exportRules(request exportRequest, columns []string) []model.ExportRule {
	rules := slices.Clone(request.ConditionalFormats[:min(len(request.ConditionalFormats), model.MaximumExportRules)])
	if request.Pivot != nil {
		return rules
	}
	for index, rule := range rules {
		if slices.Contains(request.RestrictedColumns, rule.Column) || !slices.Contains(columns, rule.Column) {
			rules[index] = rule.Bare()
		}
	}
	return rules
}

// exportStore holds pending download tickets in a repository (shared between
// instances when one is configured) and the running-export gate, which is per
// instance (see docs/shared-state-design.md).
type exportStore struct {
	repository model.ExportTicketRepository
	// shared is set when the repository is shared and needs a sweep.
	shared bool
	logger *slog.Logger

	mu      sync.Mutex
	active  map[string]int
	running int
	now     func() time.Time
	// rowLimit and timeout bound every export.
	rowLimit int64
	timeout  time.Duration

	stop    chan struct{}
	started sync.Once
	closed  sync.Once
}

func newExportStore() *exportStore {
	return newSharedExportStore(newMemoryTicketRepository(exportMaxTickets), false)
}

func newSharedExportStore(repository model.ExportTicketRepository, shared bool) *exportStore {
	store := &exportStore{repository: repository, shared: shared, logger: slog.Default(), active: make(map[string]int), now: time.Now,
		rowLimit: defaultExportRowLimit, timeout: defaultExportTimeout, stop: make(chan struct{})}
	if value, err := strconv.ParseInt(os.Getenv("GRIDLINE_EXPORT_MAX_ROWS"), 10, 64); err == nil && value > 0 {
		store.rowLimit = min(value, model.MaxExportRowLimit)
	}
	if value, err := strconv.Atoi(os.Getenv("GRIDLINE_EXPORT_MAX_MINUTES")); err == nil && value > 0 {
		store.timeout = time.Duration(min(value, 24*60)) * time.Minute
	}
	return store
}

// limitFor is the most rows an export in this format may hold.
func (store *exportStore) limitFor(format exportFormat) int64 {
	if format.MaxRows > 0 {
		return min(store.rowLimit, format.MaxRows)
	}
	return store.rowLimit
}

var errExportCapacity = errors.New("too many exports are waiting; try again shortly")

const exportsUnavailable = "exports are unavailable right now; try again shortly"

// create stores a download ticket for what `ticket` describes (who, which
// connection, the query or pivot, the file name) and gives it an ID, the
// format's row limit and an expiry.
func (store *exportStore) create(ctx context.Context, ticket model.ExportTicket, format exportFormat) (string, time.Time, error) {
	raw := make([]byte, 24)
	if _, err := rand.Read(raw); err != nil {
		return "", time.Time{}, err
	}
	ticket.ID = hex.EncodeToString(raw)
	ticket.Format = format.Name
	ticket.RowLimit = store.limitFor(format)
	ticket.ExpiresAt = store.now().UTC().Add(exportTicketTTL)
	if err := store.repository.Create(ctx, ticket); err != nil {
		return "", time.Time{}, err
	}
	return ticket.ID, ticket.ExpiresAt, nil
}

// take returns and removes a ticket. It works once, only for the person it was
// issued to, and only before it expires; every other case looks the same.
func (store *exportStore) take(ctx context.Context, id, owner string) (model.ExportTicket, exportFormat, bool, error) {
	ticket, ok, err := store.repository.Take(ctx, id, owner, store.now().UTC())
	if err != nil || !ok {
		return model.ExportTicket{}, exportFormat{}, false, err
	}
	format, known := exportFormats[ticket.Format]
	if !known {
		return model.ExportTicket{}, exportFormat{}, false, nil
	}
	return ticket, format, true, nil
}

// startSweeper deletes expired tickets from a shared repository until Close.
func (store *exportStore) startSweeper(every time.Duration) {
	if !store.shared {
		return
	}
	store.started.Do(func() {
		go func() {
			ticker := time.NewTicker(every)
			defer ticker.Stop()
			for {
				select {
				case <-store.stop:
					return
				case <-ticker.C:
					ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
					if _, err := store.repository.DeleteExpired(ctx, store.now().UTC()); err != nil {
						store.logger.Error("remove expired export tickets", "error", err)
					}
					cancel()
				}
			}
		}()
	})
}

// Close stops the sweeper.
func (store *exportStore) Close() {
	store.closed.Do(func() { close(store.stop) })
}

// memoryTicketRepository is the single-instance repository, bounded in size.
type memoryTicketRepository struct {
	mu      sync.Mutex
	tickets map[string]model.ExportTicket
	maximum int
}

func newMemoryTicketRepository(maximum int) *memoryTicketRepository {
	return &memoryTicketRepository{tickets: make(map[string]model.ExportTicket), maximum: maximum}
}

func (repository *memoryTicketRepository) Create(_ context.Context, ticket model.ExportTicket) error {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	repository.deleteExpiredLocked(ticket.ExpiresAt.Add(-exportTicketTTL))
	if len(repository.tickets) >= repository.maximum {
		return errExportCapacity
	}
	repository.tickets[ticket.ID] = ticket
	return nil
}

func (repository *memoryTicketRepository) Take(_ context.Context, id, owner string, now time.Time) (model.ExportTicket, bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	ticket, ok := repository.tickets[id]
	if !ok || ticket.Owner != owner {
		return model.ExportTicket{}, false, nil
	}
	delete(repository.tickets, id)
	if !ticket.ExpiresAt.After(now) {
		return model.ExportTicket{}, false, nil
	}
	return ticket, true, nil
}

func (repository *memoryTicketRepository) DeleteExpired(_ context.Context, now time.Time) (int64, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	return repository.deleteExpiredLocked(now), nil
}

func (repository *memoryTicketRepository) deleteExpiredLocked(now time.Time) int64 {
	var removed int64
	for id, ticket := range repository.tickets {
		if !ticket.ExpiresAt.After(now) {
			delete(repository.tickets, id)
			removed++
		}
	}
	return removed
}

// acquire reserves a running slot: one per person and a few overall.
func (store *exportStore) acquire(owner string) (release func(), ok bool) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.active[owner] >= 1 || store.running >= exportMaxActive {
		return nil, false
	}
	store.active[owner]++
	store.running++
	var once sync.Once
	return func() {
		once.Do(func() {
			store.mu.Lock()
			defer store.mu.Unlock()
			if store.active[owner]--; store.active[owner] <= 0 {
				delete(store.active, owner)
			}
			store.running--
		})
	}, true
}

var unsafeFileName = regexp.MustCompile(`[^A-Za-z0-9_-]+`)

// exportFileName makes a download name from a worksheet name, whatever the
// browser sent, with the format's extension.
func exportFileName(name string, format exportFormat) string {
	safe := strings.Trim(unsafeFileName.ReplaceAllString(name, "-"), "-")
	for strings.Contains(safe, "--") {
		safe = strings.ReplaceAll(safe, "--", "-")
	}
	if len(safe) > exportFileNameMaxSize {
		safe = strings.Trim(safe[:exportFileNameMaxSize], "-")
	}
	if safe == "" {
		safe = "export"
	}
	return safe + format.Extension
}

// Typed cells that may travel with an Excel export, and how long each field is.
const (
	exportRequestMaxBytes = 2 << 20
	exportEditsMax        = 5000
	exportEditFieldMax    = 2000
)

// validateExportEdits accepts typed cells only for a row export in Excel.
func validateExportEdits(request exportRequest, format exportFormat) error {
	if len(request.Edits) == 0 {
		return nil
	}
	if format.Name != "xlsx" || request.Pivot != nil || request.Staged {
		return errors.New("typed cells can only be added to an Excel export of rows")
	}
	if len(request.Edits) > exportEditsMax {
		return fmt.Errorf("at most %d typed cells can be added to an export", exportEditsMax)
	}
	for _, edit := range request.Edits {
		for _, field := range []string{edit.Worksheet, edit.Row, edit.Column, edit.Kind, edit.Typed} {
			if len(field) > exportEditFieldMax {
				return errors.New("a typed cell is too long to add to an export")
			}
		}
	}
	return nil
}

type exportResponse struct {
	ID       string    `json:"id"`
	RowLimit int64     `json:"rowLimit"`
	Expires  time.Time `json:"expiresAt"`
	FileName string    `json:"fileName"`
	Format   string    `json:"format"`
	// Record is what the file will say about where it came from, as far as that is known
	// before the download (the rows written and the warehouse query ID are added to the
	// file itself). The browser offers it as a note for file types that cannot carry one.
	Record []exportRecordLine `json:"record,omitempty"`
}

// exportRecordLine is one item of an export's record.
type exportRecordLine struct {
	Item  string `json:"item"`
	Value string `json:"value"`
}

// checkExportRequest validates an export, or a scheduled one, as the grid
// does its queries: the query or pivot, the provider's support for it, the
// format and any edits. It returns the query to run and the format, or a
// problem that writes the answer to give.
func (app application) checkExportRequest(r *http.Request, request *exportRequest) (model.QuerySpec, exportFormat, func(http.ResponseWriter)) {
	refuse := func(status int, message string) func(http.ResponseWriter) {
		return func(w http.ResponseWriter) { writeJSON(w, status, map[string]string{"error": message}) }
	}
	providerProblem := func(operation string, err error) func(http.ResponseWriter) {
		return func(w http.ResponseWriter) { app.writeProviderError(w, operation, err) }
	}
	if request.Report != nil {
		return checkReportRequest(request, refuse)
	}
	spec := request.QuerySpec
	spec.Cursor = ""
	// The page limit does not apply to an export; validate everything else as the grid does.
	spec.Limit = 250
	if request.Pivot != nil {
		// A pivot carries its own source, search and filters.
		spec = model.QuerySpec{Source: request.Pivot.Source}
	} else {
		left, err := withoutRestricted(spec, request.leavesOut())
		if err != nil {
			return spec, exportFormat{}, refuse(http.StatusBadRequest, err.Error())
		}
		spec, request.Columns = left, left.Columns
		if err := model.ValidateQuerySpec(&spec); err != nil {
			return spec, exportFormat{}, refuse(http.StatusBadRequest, err.Error())
		}
	}
	provider, err := app.providerFor(r.Context())
	if err != nil {
		return spec, exportFormat{}, providerProblem("connect", err)
	}
	if request.Pivot != nil {
		if err := app.rulePivot(*request.Pivot); err != nil {
			return spec, exportFormat{}, providerProblem("validate export", err)
		}
		names, err := measureHeaders(request.MeasureNames, len(request.Pivot.Measures))
		if err != nil {
			return spec, exportFormat{}, refuse(http.StatusBadRequest, err.Error())
		}
		request.MeasureNames = names
		if err := validatePivotExport(provider, request.Pivot); err != nil {
			if errors.Is(err, errPivotExportUnsupported) {
				return spec, exportFormat{}, refuse(http.StatusNotFound, err.Error())
			}
			return spec, exportFormat{}, refuse(http.StatusBadRequest, err.Error())
		}
		if err := model.ValidateComparedPivot(*request.Pivot, request.PivotOptions.Compare); err != nil {
			return spec, exportFormat{}, refuse(http.StatusBadRequest, err.Error())
		}
		if err := model.ValidatePivotExportOptions(&request.PivotOptions, request.PivotOptions.Summaries(*request.Pivot)); err != nil {
			return spec, exportFormat{}, refuse(http.StatusBadRequest, err.Error())
		}
	} else {
		// Options of a pivot's file mean nothing for rows.
		request.PivotOptions = model.PivotExportOptions{}
		exporter, ok := provider.(model.RowExporter)
		if !ok {
			return spec, exportFormat{}, refuse(http.StatusNotFound, "export is not enabled for this data provider")
		}
		if err := exporter.ValidateExport(r.Context(), spec); err != nil {
			return spec, exportFormat{}, providerProblem("validate export", err)
		}
	}
	if request.Format == "" {
		request.Format = "csv"
	}
	format, ok := exportFormats[request.Format]
	if !ok {
		return spec, exportFormat{}, refuse(http.StatusBadRequest, "choose an export format: csv, tsv, jsonl, parquet or xlsx")
	}
	values := -1
	if request.Pivot != nil {
		if values = len(request.PivotOptions.Values); values == 0 {
			values = len(request.Pivot.Measures)
		}
	}
	if err := model.ValidateExportRules(request.ConditionalFormats, values); err != nil {
		return spec, exportFormat{}, refuse(http.StatusBadRequest, err.Error())
	}
	request.ConditionalFormats = exportRules(*request, spec.Columns)
	if err := validateExportEdits(*request, format); err != nil {
		return spec, exportFormat{}, refuse(http.StatusBadRequest, err.Error())
	}
	return spec, format, nil
}

// checkReportRequest validates a report sheet to be scheduled. Its figures are
// worked out at each run, so only its shape and formulas are checked here.
func checkReportRequest(request *exportRequest, refuse func(int, string) func(http.ResponseWriter)) (model.QuerySpec, exportFormat, func(http.ResponseWriter)) {
	none := model.QuerySpec{}
	if request.Format != "xlsx" && request.Format != "csv" {
		return none, exportFormat{}, refuse(http.StatusBadRequest, "a report sheet is sent as Excel (.xlsx) or CSV")
	}
	if request.Pivot != nil {
		return none, exportFormat{}, refuse(http.StatusBadRequest, "a report sheet and a pivot are scheduled separately")
	}
	if _, err := planReport(request.Report, true); err != nil {
		return none, exportFormat{}, refuse(http.StatusBadRequest, sentenceOfCell(err))
	}
	// Nothing else of an export applies to it.
	*request = exportRequest{Format: request.Format, FileName: request.FileName, Report: request.Report}
	return none, exportFormats[request.Format], nil
}

// handleReportCheck says, as the schedule form opens, whether a report sheet
// can be scheduled: the same check the schedule itself makes. It reads nothing
// from Snowflake and keeps nothing.
func (app application) handleReportCheck(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Report *sheetReport `json:"report"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, scheduleRequestMaxBytes)).Decode(&request); err != nil || request.Report == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "a report check requires a sheet"})
		return
	}
	answer := map[string]string{}
	if _, err := planReport(request.Report, true); err != nil {
		answer["refused"] = sentenceOfCell(err)
	}
	writeJSON(w, http.StatusOK, answer)
}

// sentenceOfCell is a report's refusal as it is shown, beginning with a capital.
func sentenceOfCell(err error) string {
	message := err.Error()
	if rest, cell := strings.CutPrefix(message, "cell "); cell {
		message = "Cell " + rest
	}
	return message
}

// errAllRestricted refuses a file with no column left to write. An empty list
// of columns means every column, the restricted ones too, so it is never sent.
var errAllRestricted = errors.New("nothing would be left to send, as every column of this view is restricted; choose a view with other columns, or delete the schedule")

// withoutRestricted is a view's query without the columns its file says are
// left out, whatever the request lists: the browser may name one that only a
// calculated column reads. Those are still worked out; they need no column of
// their own. Every file of rows (a download, a large export, a scheduled run)
// goes through it.
func withoutRestricted(spec model.QuerySpec, restricted []string) (model.QuerySpec, error) {
	left := map[string]bool{}
	for _, key := range restricted {
		if key = strings.TrimSpace(key); key != "" {
			left[key] = true
		}
	}
	if len(left) == 0 {
		return spec, nil
	}
	kept := make([]string, 0, len(spec.Columns))
	for _, key := range spec.Columns {
		if !left[strings.TrimSpace(key)] {
			kept = append(kept, key)
		}
	}
	if len(kept) == 0 {
		return spec, errAllRestricted
	}
	spec.Columns = kept
	return spec, nil
}

func (app application) handleCreateExport(w http.ResponseWriter, r *http.Request) {
	var request exportRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, exportRequestMaxBytes))
	if err := decoder.Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "an export requires a valid JSON definition"})
		return
	}
	if request.Report != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "a report sheet is scheduled, not downloaded here"})
		return
	}
	spec, format, problem := app.checkExportRequest(r, &request)
	if problem != nil {
		problem(w)
		return
	}
	fileName := exportFileName(request.FileName, format)
	if request.Staged {
		app.startStagedExport(w, r, request, spec, format, fileName)
		return
	}
	ticket := model.ExportTicket{
		Owner: principalFrom(r.Context()).ID, Connection: connectionFrom(r.Context()), AsOf: asOfText(r.Context()), Spec: spec,
		Pivot: request.Pivot, MeasureNames: request.MeasureNames, PivotOptions: request.PivotOptions, Edits: request.Edits, NotesLeftOut: leftOutCount(request.NotesLeftOut), RestrictedLeftOut: leftOutCount(request.RestrictedLeftOut), RestrictedColumns: restrictedKeys(request.RestrictedColumns), RestrictedCompared: restrictedKeys(request.RestrictedCompared), TakenOut: request.TakenOut, TypedLeftOut: leftOutCount(request.TypedLeftOut), HiddenColumns: restrictedKeys(request.HiddenColumns), ComparedLeftOut: request.ComparedLeftOut.Clean(), FileName: fileName,
		Sheet: truncateRunes(strings.TrimSpace(request.Sheet), maximumScheduleNameSize), Rules: request.ConditionalFormats,
	}
	ticket.Format = format.Name
	asked := exportEvent(model.AuditExportAsk, ticket)
	if !app.auditFirst(w, r, asked) {
		return
	}
	id, expires, err := app.exports.create(r.Context(), ticket, format)
	if err != nil {
		app.auditNotDone(r, asked)
		message := err.Error()
		if !errors.Is(err, errExportCapacity) {
			app.logger.Error("store export ticket", "error", err)
			message = exportsUnavailable
		}
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": message})
		return
	}
	version := app.versionText()
	ticket.RowLimit = app.exports.limitFor(format)
	// The record shown now names fields as the file will: Net sales, not net_sales.
	if provider, err := app.providerFor(r.Context()); err == nil {
		ticket = app.withRecordContext(r.Context(), provider, ticket)
	}
	ticket.Format = format.Name
	var record []exportRecordLine
	lines := exportRecordLines(ticket, principalFrom(r.Context()).ID, version, format, time.Now())
	if ticket.Pivot != nil && ticket.PivotOptions.WholePeriods && len(model.PivotSpans(*ticket.Pivot)) > 0 {
		// The file says which; they are worked out as it is written.
		lines = append(lines, [2]string{"Partial periods", "left out: the whole periods are worked out when the file is written"})
	}
	if ticket.Format != "xlsx" {
		lines = append(lines, sheetLookOf(ticket, nil).lines(ticket.Format)...)
	}
	for _, line := range lines {
		record = append(record, exportRecordLine{Item: line[0], Value: line[1]})
	}
	writeJSON(w, http.StatusCreated, exportResponse{ID: id, RowLimit: app.exports.limitFor(format), Expires: expires, FileName: fileName, Format: format.Name, Record: record})
}

type countingWriter struct {
	http.ResponseWriter
	bytes int64
}

func (writer *countingWriter) Write(data []byte) (int, error) {
	n, err := writer.ResponseWriter.Write(data)
	writer.bytes += int64(n)
	return n, err
}

func (app application) handleExportDownload(w http.ResponseWriter, r *http.Request) {
	who := principalFrom(r.Context())
	ticket, format, ok, err := app.exports.take(r.Context(), r.PathValue("id"), who.ID)
	if err != nil {
		app.logger.Error("read export ticket", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": exportsUnavailable})
		return
	}
	if !ok {
		writeJSON(w, http.StatusGone, map[string]string{"error": "this export link has expired; start the export again"})
		return
	}
	release, ok := app.exports.acquire(who.ID)
	if !ok {
		writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "an export is already running; wait for it to finish"})
		return
	}
	defer release()
	// A download link carries no connection header; the ticket remembers it.
	requestCtx := r.Context()
	if ticket.Connection != "" {
		requestCtx = withConnection(requestCtx, ticket.Connection)
	}
	if ticket.AsOf != "" {
		if at, err := time.Parse(time.RFC3339, ticket.AsOf); err == nil {
			requestCtx = model.WithAsOf(requestCtx, at)
		}
	}
	provider, err := app.providerFor(requestCtx)
	if errors.Is(err, errNoSuchConnection) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": errNoSuchConnection.Error() + "; add it again and start the export again"})
		return
	}
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	ctx, cancel := context.WithTimeout(requestCtx, app.exports.timeout)
	defer cancel()
	started := time.Now()
	ticket = app.withRecordContext(ctx, provider, ticket)
	ticket.DataEnd = app.rowsDataEnd(ctx, provider, ticket)
	if wantsPartialColumn(format.Name) {
		ticket.TextPartial = &model.WholePeriods{}
	}
	stream, notes, err := app.openExportStream(ctx, provider, ticket, format.Name)
	if errors.Is(err, errExportUnsupported) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
		return
	}
	if err != nil {
		app.writeProviderError(w, "open export", err)
		return
	}
	defer stream.Close()

	format = withPartialColumn(format, ticket, stream, notes)
	// The file carries a record of where it came from, where its type has room for one.
	version := app.versionText()
	look := sheetLookOf(ticket, stream)
	recordLines := append(append(exportRecordLines(ticket, who.ID, version, format, started), notes...), look.lines(format.Name)...)
	record := func(rows int64) [][2]string {
		return finishRecord(ticket, recordLines, stream, rows, ticket.Compute, started)
	}
	open := format.Open
	if format.Name == "xlsx" {
		edits, sheet := ticket.Edits, ticket.Sheet
		open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
			return newXLSXSinkWithRecord(w, sheet, columns, edits, true)
		}
	}
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		sink, err := open(w, columns)
		if recorded, ok := sink.(recordedSink); ok && err == nil {
			recorded.setRecord(record)
		}
		return sink, err
	}
	format = withLook(format, look)
	w.Header().Set("Content-Type", format.ContentType)
	w.Header().Set("Content-Disposition", `attachment; filename="`+ticket.FileName+`"`)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	out := &countingWriter{ResponseWriter: w}
	rows, truncated, streamErr := writeExport(ctx, out, stream, format, func() {
		extendWriteDeadline(w)
	})
	outcome := "complete"
	switch {
	case streamErr != nil:
		outcome = "failed"
	case truncated:
		outcome = "truncated"
	}
	app.logger.Info("export", "person", who.ID, "source", ticket.Spec.Source, "connection", ticket.Connection, "pivot", ticket.Pivot != nil, "format", format.Name, "rows", rows, "bytes", out.bytes,
		"outcome", outcome, "queryId", stream.QueryID(), "duration", time.Since(started))
	finished := exportEvent(model.AuditExportFinish, ticket)
	finished.Person, finished.Outcome, finished.Rows, finished.QueryID = who.ID, outcome, &rows, stream.QueryID()
	app.audit.later(finished)
	if streamErr != nil {
		app.logger.Error("export stopped", "person", who.ID, "error", streamErr)
		// Headers are already sent, so end the connection abnormally: the browser
		// then reports a failed download rather than saving a file that looks whole.
		panic(http.ErrAbortHandler)
	}
}

func extendWriteDeadline(w http.ResponseWriter) {
	_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(exportWriteDeadline))
}

// writeExport streams every row in the chosen format. It returns how many data
// rows were written.
func writeExport(ctx context.Context, w io.Writer, stream model.ExportStream, format exportFormat, extend func()) (rows int64, truncated bool, err error) {
	flusher, _ := w.(http.Flusher)
	chart := exportChartOf(stream)
	laid, _ := stream.(*model.SliceExportStream)
	stream = withMoneyRounded(stream)
	columns := stream.Columns()
	sink, err := format.Open(w, columns)
	if err != nil {
		return 0, false, err
	}
	// A workbook draws the chart its rows carry; other files have none.
	if charted, ok := sink.(interface{ setChart(*model.ExportChart) }); ok && chart != nil {
		charted.setChart(chart)
	}
	if fitted, ok := sink.(interface{ measureAhead([][]any) }); ok && laid != nil {
		fitted.measureAhead(laid.Rows)
	}
	flush := func() error {
		if err := sink.Flush(); err != nil {
			return err
		}
		if flusher != nil {
			flusher.Flush()
		}
		extend()
		return ctx.Err()
	}
	if err := flush(); err != nil {
		return 0, false, err
	}
	for {
		row, ok, err := stream.Next()
		if err != nil {
			return rows, false, err
		}
		if !ok {
			break
		}
		if len(row) != len(columns) {
			return rows, false, errors.New("an exported row did not match its columns")
		}
		if err := sink.WriteRow(row); err != nil {
			return rows, false, err
		}
		rows++
		if rows%exportFlushEveryRows == 0 {
			if err := flush(); err != nil {
				return rows, false, err
			}
		}
	}
	if err := sink.Finish(); err != nil {
		return rows, false, err
	}
	if err := flush(); err != nil {
		return rows, false, err
	}
	return rows, stream.Truncated(), nil
}

// csvValue is the text of one cell. Nothing is rounded: numbers keep every
// digit the warehouse returned.
func csvValue(value any) string {
	switch typed := value.(type) {
	case nil:
		return ""
	case string:
		return typed
	case bool:
		return strconv.FormatBool(typed)
	case int:
		return strconv.Itoa(typed)
	case int64:
		return strconv.FormatInt(typed, 10)
	case float64:
		return strconv.FormatFloat(fifteenDigits(typed), 'f', -1, 64)
	case float32:
		return strconv.FormatFloat(float64(typed), 'f', -1, 32)
	case time.Time:
		return typed.Format(time.RFC3339Nano)
	case []byte:
		return string(typed)
	default:
		return fmt.Sprint(typed)
	}
}

// neutralizeCSV stops a spreadsheet program from treating text as a formula. A
// text cell that begins with =, +, -, @, tab or carriage return gets a leading
// apostrophe. Numeric and date columns are left alone, because a negative number
// must stay a number.
func neutralizeCSV(text, columnType string) string {
	if columnType != "text" && columnType != "status" && columnType != "" {
		return text
	}
	if text != "" && strings.ContainsRune("=+-@\t\r", rune(text[0])) {
		return "'" + text
	}
	return text
}

// leftOutCount keeps a count the browser reports in a sensible range.
func leftOutCount(count int) int { return max(0, min(count, 1_000_000)) }

// maximumRestrictedNamed bounds the restricted columns a record names.
const maximumRestrictedNamed = 100

// restrictedKeys are the restricted columns' keys a request names, bounded
// and without repeats or blanks. They are only named in the record, never
// read: a key that is not a field of the source is left unnamed there.
func restrictedKeys(keys []string) []string {
	seen := map[string]bool{}
	var out []string
	for _, key := range keys {
		key = strings.TrimSpace(key)
		if key == "" || len(key) > 255 || seen[key] || len(out) == maximumRestrictedNamed {
			continue
		}
		seen[key] = true
		out = append(out, key)
	}
	return out
}
