package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"sync"
	"time"
)

// The spend ledger keeps one person's estimated warehouse use on the server, so
// the day's figure, each workbook's running figure and the daily alert follow
// the person across browsers and the desktop window. Credits are an estimate
// (query time x the warehouse size's hourly rate) worked out by the browser; the
// ledger only adds them up. It never limits or stops a query.
//
// This is a replaceable adapter: one JSON file for the people who use this
// process. A deployment with several instances would need a shared store behind
// the same spendLedger methods.

const (
	spendMaxPeople        = 1000
	spendMaxWorkbooks     = 50
	spendMaxQueryCredits  = 10000.0
	spendMaxWorkbookKey   = 64
	spendRequestMaxBytes  = 64 << 10
	spendNotAvailableText = "spending is not tracked on this server"
)

var spendDayPattern = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)

type workbookTally struct {
	Credits float64 `json:"credits"`
	Queries int     `json:"queries"`
	Since   string  `json:"since"`
	Last    string  `json:"last"`
}

type spendRecord struct {
	Day     string  `json:"day"`
	Credits float64 `json:"credits"`
	Queries int     `json:"queries"`
	Warned  bool    `json:"warned"`
	Limit   float64 `json:"limit,omitempty"`
	// Cap, when set, refuses the queries that reach the warehouse once the
	// day's estimate has reached it.
	Cap       float64                  `json:"cap,omitempty"`
	Workbooks map[string]workbookTally `json:"workbooks,omitempty"`
}

// spendView is what the browser sees.
type spendView struct {
	Day       string                   `json:"day"`
	Credits   float64                  `json:"credits"`
	Queries   int                      `json:"queries"`
	Warned    bool                     `json:"warned"`
	Limit     *float64                 `json:"limit"`
	Cap       *float64                 `json:"cap"`
	Workbooks map[string]workbookTally `json:"workbooks"`
	// Alert is true once, on the query that takes the day's estimate past the
	// person's alert figure.
	Alert bool `json:"alert,omitempty"`
}

type spendLedger struct {
	mu     sync.Mutex
	path   string // empty keeps the ledger in memory only
	people map[string]*spendRecord
	logger *slog.Logger
	now    func() time.Time
}

// newSpendLedger opens the ledger file; a missing file starts empty and an
// unreadable one is reported and replaced by an empty ledger on the next save.
func newSpendLedger(path string, logger *slog.Logger) *spendLedger {
	if logger == nil {
		logger = slog.Default()
	}
	ledger := &spendLedger{path: path, people: map[string]*spendRecord{}, logger: logger, now: time.Now}
	if path == "" {
		return ledger
	}
	data, err := os.ReadFile(path)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			logger.Warn("the spend ledger could not be read; starting empty", "error", err)
		}
		return ledger
	}
	var saved map[string]*spendRecord
	if err := json.Unmarshal(data, &saved); err != nil {
		logger.Warn("the spend ledger is unreadable; starting empty", "error", err)
		return ledger
	}
	for person, record := range saved {
		if record != nil {
			ledger.people[person] = cleanSpendRecord(*record)
		}
	}
	return ledger
}

func finiteCredits(value, most float64) float64 {
	if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 {
		return 0
	}
	return math.Min(value, most)
}

// cleanSpendRecord keeps a record inside its bounds, whatever was read or sent.
func cleanSpendRecord(record spendRecord) *spendRecord {
	if !spendDayPattern.MatchString(record.Day) {
		record.Day = ""
	}
	record.Credits = finiteCredits(record.Credits, 1e9)
	record.Limit = finiteCredits(record.Limit, 1e9)
	record.Cap = finiteCredits(record.Cap, 1e9)
	if record.Queries < 0 {
		record.Queries = 0
	}
	tallies := map[string]workbookTally{}
	for key, tally := range record.Workbooks {
		if key == "" || len(key) > spendMaxWorkbookKey {
			continue
		}
		tally.Credits = finiteCredits(tally.Credits, 1e9)
		if tally.Queries < 0 {
			tally.Queries = 0
		}
		tallies[key] = tally
	}
	record.Workbooks = trimTallies(tallies)
	return &record
}

// trimTallies drops the least recently used workbooks beyond the limit.
func trimTallies(tallies map[string]workbookTally) map[string]workbookTally {
	if len(tallies) <= spendMaxWorkbooks {
		return tallies
	}
	keys := make([]string, 0, len(tallies))
	for key := range tallies {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(a, b int) bool { return tallies[keys[a]].Last < tallies[keys[b]].Last })
	for _, key := range keys[:len(keys)-spendMaxWorkbooks] {
		delete(tallies, key)
	}
	return tallies
}

func (ledger *spendLedger) save() {
	if ledger.path == "" {
		return
	}
	data, err := json.Marshal(ledger.people)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(ledger.path), 0o700)
	}
	if err == nil {
		temp := ledger.path + ".tmp"
		if err = os.WriteFile(temp, data, 0o600); err == nil {
			err = os.Rename(temp, ledger.path)
		}
	}
	if err != nil {
		ledger.logger.Warn("the spend ledger could not be saved", "error", err)
	}
}

func (ledger *spendLedger) record(person string, create bool) *spendRecord {
	record := ledger.people[person]
	if record == nil && create && len(ledger.people) < spendMaxPeople {
		record = &spendRecord{Workbooks: map[string]workbookTally{}}
		ledger.people[person] = record
	}
	return record
}

// view reports the record for the day the browser names: another day's tally
// is not today's, so it reads as empty.
func (record *spendRecord) view(day string) spendView {
	view := spendView{Day: day, Workbooks: map[string]workbookTally{}}
	if record == nil {
		return view
	}
	if record.Day == day {
		view.Credits, view.Queries, view.Warned = record.Credits, record.Queries, record.Warned
	}
	if record.Limit > 0 {
		limit := record.Limit
		view.Limit = &limit
	}
	if record.Cap > 0 {
		cap := record.Cap
		view.Cap = &cap
	}
	for key, tally := range record.Workbooks {
		view.Workbooks[key] = tally
	}
	return view
}

func (ledger *spendLedger) Get(person, day string) spendView {
	ledger.mu.Lock()
	defer ledger.mu.Unlock()
	return ledger.record(person, false).view(day)
}

// Add counts one warehouse query. credits is zero when the warehouse's rate is
// not known: the query is counted but adds no estimate.
func (ledger *spendLedger) Add(person, day, workbook string, credits float64) spendView {
	ledger.mu.Lock()
	defer ledger.mu.Unlock()
	record := ledger.record(person, true)
	if record == nil {
		return spendView{Day: day, Workbooks: map[string]workbookTally{}}
	}
	credits = finiteCredits(credits, spendMaxQueryCredits)
	now := ledger.now().UTC().Format(time.RFC3339)
	alert := false
	switch {
	case record.Day != "" && day < record.Day:
		// A browser whose clock is behind does not roll the day back.
		return record.view(day)
	case record.Day != day:
		record.Day, record.Credits, record.Queries, record.Warned = day, 0, 0, false
	}
	record.Credits += credits
	record.Queries++
	if record.Limit > 0 && !record.Warned && record.Credits >= record.Limit {
		record.Warned, alert = true, true
	}
	if workbook != "" && len(workbook) <= spendMaxWorkbookKey {
		tally, known := record.Workbooks[workbook]
		if !known {
			tally.Since = now
		}
		tally.Credits += credits
		tally.Queries++
		tally.Last = now
		record.Workbooks[workbook] = tally
		record.Workbooks = trimTallies(record.Workbooks)
	}
	ledger.save()
	view := record.view(day)
	view.Alert = alert
	return view
}

// SetLimit saves the alert figure; zero turns the alert off.
func (ledger *spendLedger) SetLimit(person, day string, limit float64) spendView {
	ledger.mu.Lock()
	defer ledger.mu.Unlock()
	record := ledger.record(person, true)
	if record == nil {
		return spendView{Day: day, Workbooks: map[string]workbookTally{}}
	}
	record.Limit = finiteCredits(limit, 1e9)
	ledger.save()
	return record.view(day)
}

// SetCap saves the figure at which queries stop for the day; zero removes it.
func (ledger *spendLedger) SetCap(person, day string, cap float64) spendView {
	ledger.mu.Lock()
	defer ledger.mu.Unlock()
	record := ledger.record(person, true)
	if record == nil {
		return spendView{Day: day, Workbooks: map[string]workbookTally{}}
	}
	record.Cap = finiteCredits(cap, 1e9)
	ledger.save()
	return record.view(day)
}

// Capped says whether the person's estimate for today has reached their cap.
// A tally from another day never caps.
func (ledger *spendLedger) Capped(person, day string) (float64, bool) {
	ledger.mu.Lock()
	defer ledger.mu.Unlock()
	record := ledger.people[person]
	if record == nil || record.Cap <= 0 || record.Day != day {
		return 0, false
	}
	return record.Cap, record.Credits >= record.Cap
}

// Import takes a browser's own tallies the first time the server has none for
// the person, so what was counted before the ledger moved here is kept. It is
// ignored once the server has a record.
func (ledger *spendLedger) Import(person, day string, imported spendRecord) spendView {
	ledger.mu.Lock()
	defer ledger.mu.Unlock()
	if existing := ledger.record(person, false); existing != nil {
		return existing.view(day)
	}
	record := ledger.record(person, true)
	if record == nil {
		return spendView{Day: day, Workbooks: map[string]workbookTally{}}
	}
	*record = *cleanSpendRecord(imported)
	if record.Day != day {
		record.Day, record.Credits, record.Queries, record.Warned = "", 0, 0, false
	}
	ledger.save()
	return record.view(day)
}

// ---- HTTP ---------------------------------------------------------------

func (app application) spendOr404(w http.ResponseWriter) *spendLedger {
	if app.spend == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": spendNotAvailableText})
	}
	return app.spend
}

func spendDay(w http.ResponseWriter, day string) bool {
	if !spendDayPattern.MatchString(day) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name the day as YYYY-MM-DD"})
		return false
	}
	return true
}

func decodeSpend(w http.ResponseWriter, r *http.Request, into any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, spendRequestMaxBytes)).Decode(into); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "the request could not be read"})
		return false
	}
	return true
}

func (app application) handleGetSpend(w http.ResponseWriter, r *http.Request) {
	ledger := app.spendOr404(w)
	if ledger == nil || !spendDay(w, r.URL.Query().Get("day")) {
		return
	}
	writeJSON(w, http.StatusOK, ledger.Get(principalFrom(r.Context()).ID, r.URL.Query().Get("day")))
}

func (app application) handleAddSpend(w http.ResponseWriter, r *http.Request) {
	ledger := app.spendOr404(w)
	if ledger == nil {
		return
	}
	var request struct {
		Day      string  `json:"day"`
		Workbook string  `json:"workbook"`
		Credits  float64 `json:"credits"`
	}
	if !decodeSpend(w, r, &request) || !spendDay(w, request.Day) {
		return
	}
	writeJSON(w, http.StatusOK, ledger.Add(principalFrom(r.Context()).ID, request.Day, request.Workbook, request.Credits))
}

func (app application) handleSpendLimit(w http.ResponseWriter, r *http.Request) {
	ledger := app.spendOr404(w)
	if ledger == nil {
		return
	}
	var request struct {
		Day   string   `json:"day"`
		Limit *float64 `json:"limit"`
	}
	if !decodeSpend(w, r, &request) || !spendDay(w, request.Day) {
		return
	}
	limit := 0.0
	if request.Limit != nil {
		limit = *request.Limit
		if math.IsNaN(limit) || math.IsInf(limit, 0) || limit <= 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "the alert figure must be a number of credits above 0"})
			return
		}
	}
	writeJSON(w, http.StatusOK, ledger.SetLimit(principalFrom(r.Context()).ID, request.Day, limit))
}

func (app application) handleSpendCap(w http.ResponseWriter, r *http.Request) {
	ledger := app.spendOr404(w)
	if ledger == nil {
		return
	}
	var request struct {
		Day string   `json:"day"`
		Cap *float64 `json:"cap"`
	}
	if !decodeSpend(w, r, &request) || !spendDay(w, request.Day) {
		return
	}
	cap := 0.0
	if request.Cap != nil {
		cap = *request.Cap
		if math.IsNaN(cap) || math.IsInf(cap, 0) || cap <= 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "the cap must be a number of credits above 0"})
			return
		}
	}
	writeJSON(w, http.StatusOK, ledger.SetCap(principalFrom(r.Context()).ID, request.Day, cap))
}

// spendGated are the requests that reach the warehouse for rows, counts,
// statistics, pivots or exports. The catalog, the connection and the ledger
// itself are never held back, so a person can always raise the cap.
var spendGated = regexp.MustCompile(`^/api/v1/(query-sessions|count|counts|matching-count|distinct-values|column-statistics|pivot|shown-figure|exports|source-changes|row-diff)(/|$)`)

// spendCapRefusal is the message for a request held back by the cap, or "".
func (app application) spendCapRefusal(r *http.Request) string {
	if app.spend == nil || r.Method == http.MethodDelete || !spendGated.MatchString(r.URL.Path) {
		return ""
	}
	cap, capped := app.spend.Capped(principalFrom(r.Context()).ID, app.spend.now().Format("2006-01-02"))
	if !capped {
		return ""
	}
	return fmt.Sprintf("Today's estimated warehouse use has reached your cap of %s credits, so this was not run. Raise or remove the cap in File › Daily credit alert… to continue.", strconv.FormatFloat(cap, 'f', -1, 64))
}

func (app application) handleImportSpend(w http.ResponseWriter, r *http.Request) {
	ledger := app.spendOr404(w)
	if ledger == nil {
		return
	}
	var request struct {
		spendRecord
		Today string `json:"today"`
	}
	if !decodeSpend(w, r, &request) || !spendDay(w, request.Today) {
		return
	}
	writeJSON(w, http.StatusOK, ledger.Import(principalFrom(r.Context()).ID, request.Today, request.spendRecord))
}
