package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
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
	maxExportRowLimit     = 50_000_000
	defaultExportTimeout  = 15 * time.Minute
	exportTicketTTL       = 2 * time.Minute
	exportMaxTickets      = 256
	exportMaxActive       = 4
	exportFlushEveryRows  = 500
	exportWriteDeadline   = 2 * time.Minute
	exportFileNameMaxSize = 60
)

// ExportColumn describes one column of an export.
type ExportColumn struct {
	Header string
	Type   string
}

// ExportStream yields the rows of one export, one at a time.
type ExportStream interface {
	Columns() []ExportColumn
	// Next returns the next row, or ok=false when there are no more.
	Next() (row []any, ok bool, err error)
	// Truncated reports whether more rows matched than the limit allowed.
	// Valid once Next has returned ok=false.
	Truncated() bool
	QueryID() string
	Close() error
}

// RowExporter is implemented by providers that can stream a filtered result.
type RowExporter interface {
	// ValidateExport rejects a definition that could not be exported, without
	// running the export.
	ValidateExport(context.Context, QuerySpec) error
	OpenExport(ctx context.Context, spec QuerySpec, limit int64) (ExportStream, error)
}

type exportRequest struct {
	QuerySpec
	FileName string `json:"fileName"`
	Format   string `json:"format"`
}

type exportTicket struct {
	owner    string
	spec     QuerySpec
	fileName string
	format   exportFormat
	rowLimit int64
	expires  time.Time
}

// exportStore holds pending download tickets and the running-export gate. It is
// a process-local development adapter, like the query-session store.
type exportStore struct {
	mu      sync.Mutex
	tickets map[string]exportTicket
	active  map[string]int
	running int
	now     func() time.Time
	// rowLimit and timeout bound every export.
	rowLimit int64
	timeout  time.Duration
}

func newExportStore() *exportStore {
	store := &exportStore{tickets: make(map[string]exportTicket), active: make(map[string]int), now: time.Now,
		rowLimit: defaultExportRowLimit, timeout: defaultExportTimeout}
	if value, err := strconv.ParseInt(os.Getenv("GRIDLINE_EXPORT_MAX_ROWS"), 10, 64); err == nil && value > 0 {
		store.rowLimit = min(value, maxExportRowLimit)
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

func (store *exportStore) create(owner string, spec QuerySpec, fileName string, format exportFormat) (string, time.Time, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	now := store.now()
	for id, ticket := range store.tickets {
		if !ticket.expires.After(now) {
			delete(store.tickets, id)
		}
	}
	if len(store.tickets) >= exportMaxTickets {
		return "", time.Time{}, errExportCapacity
	}
	raw := make([]byte, 24)
	if _, err := rand.Read(raw); err != nil {
		return "", time.Time{}, err
	}
	id := hex.EncodeToString(raw)
	expires := now.Add(exportTicketTTL)
	store.tickets[id] = exportTicket{owner: owner, spec: spec, fileName: fileName, format: format, rowLimit: store.limitFor(format), expires: expires}
	return id, expires, nil
}

// take returns and removes a ticket. It works once, only for the person it was
// issued to, and only before it expires; every other case looks the same.
func (store *exportStore) take(id, owner string) (exportTicket, bool) {
	store.mu.Lock()
	defer store.mu.Unlock()
	ticket, ok := store.tickets[id]
	if !ok || ticket.owner != owner {
		return exportTicket{}, false
	}
	delete(store.tickets, id)
	if !ticket.expires.After(store.now()) {
		return exportTicket{}, false
	}
	return ticket, true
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

type exportResponse struct {
	ID       string    `json:"id"`
	RowLimit int64     `json:"rowLimit"`
	Expires  time.Time `json:"expiresAt"`
	FileName string    `json:"fileName"`
	Format   string    `json:"format"`
}

func (app application) handleCreateExport(w http.ResponseWriter, r *http.Request) {
	var request exportRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024))
	if err := decoder.Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "an export requires a valid JSON definition"})
		return
	}
	spec := request.QuerySpec
	spec.Cursor = ""
	// The page limit does not apply to an export; validate everything else as the grid does.
	spec.Limit = 250
	if err := validateQuerySpec(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	exporter, ok := provider.(RowExporter)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "export is not enabled for this data provider"})
		return
	}
	if err := exporter.ValidateExport(r.Context(), spec); err != nil {
		app.writeProviderError(w, "validate export", err)
		return
	}
	if request.Format == "" {
		request.Format = "csv"
	}
	format, ok := exportFormats[request.Format]
	if !ok {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "choose an export format: csv, tsv, jsonl, parquet or xlsx"})
		return
	}
	fileName := exportFileName(request.FileName, format)
	id, expires, err := app.exports.create(principalFrom(r.Context()).ID, spec, fileName, format)
	if err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, exportResponse{ID: id, RowLimit: app.exports.limitFor(format), Expires: expires, FileName: fileName, Format: format.Name})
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
	ticket, ok := app.exports.take(r.PathValue("id"), who.ID)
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
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	exporter, ok := provider.(RowExporter)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "export is not enabled for this data provider"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), app.exports.timeout)
	defer cancel()
	started := time.Now()
	stream, err := exporter.OpenExport(ctx, ticket.spec, ticket.rowLimit)
	if err != nil {
		app.writeProviderError(w, "open export", err)
		return
	}
	defer stream.Close()

	w.Header().Set("Content-Type", ticket.format.ContentType)
	w.Header().Set("Content-Disposition", `attachment; filename="`+ticket.fileName+`"`)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	out := &countingWriter{ResponseWriter: w}
	rows, truncated, streamErr := writeExport(ctx, out, stream, ticket.format, func() {
		extendWriteDeadline(w)
	})
	outcome := "complete"
	switch {
	case streamErr != nil:
		outcome = "failed"
	case truncated:
		outcome = "truncated"
	}
	app.logger.Info("export", "person", who.ID, "source", ticket.spec.Source, "format", ticket.format.Name, "rows", rows, "bytes", out.bytes,
		"outcome", outcome, "queryId", stream.QueryID(), "duration", time.Since(started))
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
func writeExport(ctx context.Context, w http.ResponseWriter, stream ExportStream, format exportFormat, extend func()) (rows int64, truncated bool, err error) {
	flusher, _ := w.(http.Flusher)
	columns := stream.Columns()
	sink, err := format.Open(w, columns)
	if err != nil {
		return 0, false, err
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
		return strconv.FormatFloat(typed, 'f', -1, 64)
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
