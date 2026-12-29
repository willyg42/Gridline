package server

import (
	"bufio"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// The shared audit log of a hosted deployment (docs/hosted-schedules-and-audit.md).
//
// An action that shows data to someone, or lets it out, is written to the log
// before it is done, and refused when that fails (first). How it ended, and
// actions that only hold data back (pausing a schedule, restricting a column,
// ending a share), are never held up by the log: one that cannot be written
// goes to the operator's log in full and is tried again until it is (later).

const (
	auditWriteWait  = 10 * time.Second
	auditRetryEvery = 30 * time.Second
	auditMaxWaiting = 1000
	auditPageSize   = 50
	auditMaxPage    = 200
	auditMaxText    = 500
	auditUnwritable = "The shared audit log cannot be written right now, so this was not done. Try again shortly, or tell whoever runs Gridline here."
	auditNotKept    = "this server keeps no shared audit log"
)

var errAuditUnwritable = errors.New("the shared audit log cannot be written")

type auditLog struct {
	repository model.AuditRepository
	// reviewers may read everybody's events; anyone else only their own.
	reviewers []string
	logger    *slog.Logger
	now       func() time.Time

	mu      sync.Mutex
	waiting []model.AuditEvent
	// failing is since when events could not be written, for reviewers.
	failing time.Time
	last    time.Time

	stop    chan struct{}
	started sync.Once
	closed  sync.Once
}

func newAuditLog(repository model.AuditRepository, reviewers []string) *auditLog {
	return &auditLog{repository: repository, reviewers: reviewers, logger: slog.Default(), now: time.Now, stop: make(chan struct{})}
}

// ParseReviewers reads GRIDLINE_AUDIT_REVIEWERS: Snowflake user names with
// commas between them, compared as Snowflake compares them. A name without
// quotes is in capitals; one in double quotes is kept as written.
func ParseReviewers(text string) ([]string, error) {
	var names []string
	for _, part := range strings.Split(text, ",") {
		name := strings.TrimSpace(part)
		if name == "" {
			continue
		}
		if strings.HasPrefix(name, `"`) != strings.HasSuffix(name, `"`) || name == `"` {
			return nil, fmt.Errorf("GRIDLINE_AUDIT_REVIEWERS: %s has a quote without its pair", name)
		}
		if strings.HasPrefix(name, `"`) {
			name = name[1 : len(name)-1]
		} else {
			name = strings.ToUpper(name)
		}
		if name != "" && !slices.Contains(names, name) {
			names = append(names, name)
		}
	}
	return names, nil
}

func (log *auditLog) reviews(person string) bool { return slices.Contains(log.reviewers, person) }

// stamp is the time now, always after the last one given: a clock may read the
// same twice, and the log is listed in the order things were done.
func (log *auditLog) stamp() time.Time {
	log.mu.Lock()
	defer log.mu.Unlock()
	at := log.now().UTC().Truncate(time.Microsecond)
	if !at.After(log.last) {
		at = log.last.Add(time.Microsecond)
	}
	log.last = at
	return at
}

// clean gives an event its time and ID, and bounds what it holds.
func (log *auditLog) clean(event model.AuditEvent) (model.AuditEvent, error) {
	id, err := newOpaqueID()
	if err != nil {
		return event, err
	}
	event.ID, event.At = id, log.stamp()
	event.Subject = cleanHistoryText(event.Subject, 200)
	event.Source = cleanHistoryText(event.Source, auditMaxText)
	event.Detail = cleanHistoryText(event.Detail, auditMaxText)
	event.Outcome = cleanHistoryText(event.Outcome, auditMaxText)
	event.QueryID = cleanHistoryText(event.QueryID, auditMaxText)
	event.Columns = cleanHistoryKeys(event.Columns)
	event.People = slices.Clone(event.People[:min(len(event.People), max(maximumMailRecipients, model.MaxWorkbookShares))])
	return event, nil
}

func (log *auditLog) append(ctx context.Context, event model.AuditEvent) error {
	ctx, cancel := context.WithTimeout(ctx, auditWriteWait)
	defer cancel()
	err := log.repository.Append(ctx, event)
	log.mu.Lock()
	defer log.mu.Unlock()
	switch {
	case err != nil && log.failing.IsZero():
		log.failing = log.now()
	case err == nil && len(log.waiting) == 0:
		log.failing = time.Time{}
	}
	return err
}

// first writes an event before what it tells of is done. On an error that must
// not be done. Without a log it always succeeds.
func (log *auditLog) first(ctx context.Context, event model.AuditEvent) error {
	if log == nil {
		return nil
	}
	event, err := log.clean(event)
	if err == nil {
		err = log.append(ctx, event)
	}
	if err != nil {
		log.logger.Error("audit log cannot be written; the action was refused", "action", event.Action, "person", event.Person, "error", err)
		return errAuditUnwritable
	}
	return nil
}

// later writes an event of something done, or that is done whatever the log
// answers. When it cannot be written it is in the operator's log, whole, and
// tried again.
func (log *auditLog) later(event model.AuditEvent) {
	if log == nil {
		return
	}
	event, err := log.clean(event)
	if err == nil {
		err = log.append(context.Background(), event)
	}
	if err == nil {
		return
	}
	whole, _ := json.Marshal(event)
	log.logger.Error("audit event could not be written yet; it is kept for another try", "error", err, "event", string(whole))
	log.mu.Lock()
	defer log.mu.Unlock()
	if len(log.waiting) >= auditMaxWaiting {
		log.logger.Error("too many audit events wait to be written; the oldest is only in this log", "id", log.waiting[0].ID)
		log.waiting = log.waiting[1:]
	}
	log.waiting = append(log.waiting, event)
}

// retry writes what waits, oldest first, until one fails.
func (log *auditLog) retry() {
	for {
		log.mu.Lock()
		if len(log.waiting) == 0 {
			log.mu.Unlock()
			return
		}
		event := log.waiting[0]
		log.mu.Unlock()
		if err := log.append(context.Background(), event); err != nil {
			return
		}
		log.mu.Lock()
		// More may have come, or the oldest been dropped, meanwhile.
		log.waiting = slices.DeleteFunc(log.waiting, func(each model.AuditEvent) bool { return each.ID == event.ID })
		if len(log.waiting) == 0 {
			log.failing = time.Time{}
			log.logger.Info("the audit log is written again; no events wait")
		}
		log.mu.Unlock()
	}
}

func (log *auditLog) startRetrying(every time.Duration) {
	log.started.Do(func() {
		go func() {
			ticker := time.NewTicker(every)
			defer ticker.Stop()
			for {
				select {
				case <-log.stop:
					return
				case <-ticker.C:
					log.retry()
				}
			}
		}()
	})
}

// Close stops the retries after a last one.
func (log *auditLog) Close() {
	log.closed.Do(func() {
		close(log.stop)
		log.retry()
	})
}

// trouble tells a reviewer that events are not being written, or "".
func (log *auditLog) trouble() string {
	log.mu.Lock()
	defer log.mu.Unlock()
	if log.failing.IsZero() {
		return ""
	}
	text := "The log could not be written at " + log.failing.UTC().Format("2006-01-02 15:04 UTC") + "."
	if waiting := len(log.waiting); waiting > 0 {
		text += fmt.Sprintf(" Events waiting to be written: %d.", waiting)
	}
	return text
}

// auditFirst writes an event of the person asking before the action, or
// answers that it was not done.
func (app application) auditFirst(w http.ResponseWriter, r *http.Request, event model.AuditEvent) bool {
	if app.audit == nil {
		return true
	}
	event.Person = principalFrom(r.Context()).ID
	if err := app.audit.first(r.Context(), event); err != nil {
		writeAuditUnwritable(w)
		return false
	}
	return true
}

func writeAuditUnwritable(w http.ResponseWriter) {
	writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": auditUnwritable, "code": "audit-log"})
}

// auditNotDone follows an event whose action then failed, so the log does not
// say something happened that did not.
func (app application) auditNotDone(r *http.Request, event model.AuditEvent) {
	event.Person = principalFrom(r.Context()).ID
	event.Detail = "Did not happen: " + event.Action + " failed after it was logged"
	event.Action, event.Outcome = model.AuditNotDone, "failed"
	app.audit.later(event)
}

// ---- What events say of an export -------------------------------------------

// exportEvent describes an export: its table, the columns the file has, and,
// by name only, those it is filtered by and the restricted ones it uses.
func exportEvent(action string, ticket model.ExportTicket) model.AuditEvent {
	source, columns, what := ticket.Spec.Source, ticket.Spec.Columns, "rows"
	filters := ticket.Spec.Filters
	if pivot := ticket.Pivot; pivot != nil {
		source, what = pivot.Source, "a pivot"
		columns = slices.Concat(pivot.Rows, pivot.Columns)
		for _, measure := range pivot.Measures {
			columns = append(columns, measure.Column)
		}
		filters = slices.Concat(pivot.Filters, pivot.PivotFilters)
	}
	format := ticket.Format
	if format != "" {
		format = " as " + format
	}
	detail := []string{"File of " + what + format}
	switch {
	case len(columns) == 0:
		detail = append(detail, "every column")
	case len(columns) > maximumRunColumns:
		detail = append(detail, fmt.Sprintf("%d columns, the first %d listed", len(columns), maximumRunColumns))
	}
	var filtered, restricted []string
	for _, filter := range filters {
		filtered = appendNew(filtered, []string{filter.Column})
	}
	if len(filtered) > 0 {
		detail = append(detail, "filtered by "+strings.Join(filtered, ", "))
	}
	for _, use := range restrictedUseOf(withoutRestrictedValues(ticket)).Uses {
		restricted = appendNew(restricted, []string{use.Column})
	}
	if len(restricted) > 0 {
		detail = append(detail, "uses restricted "+strings.Join(restricted, ", "))
	}
	if ticket.AsOf != "" {
		detail = append(detail, "as of "+ticket.AsOf)
	}
	return model.AuditEvent{Action: action, Subject: ticket.FileName, Source: source, Columns: appendNew(nil, columns), Detail: strings.Join(detail, "; ")}
}

// ---- HTTP ---------------------------------------------------------------------

type auditPage struct {
	Events []model.AuditEvent `json:"events"`
	// Next continues the list; empty at its end.
	Next string `json:"next,omitempty"`
	// Reviewer says the events are everybody's, not only the person's own.
	Reviewer bool     `json:"reviewer"`
	Who      string   `json:"who"`
	Actions  []string `json:"actions"`
	Trouble  string   `json:"trouble,omitempty"`
}

// handleAudit lists the audit log, newest first: a reviewer everybody's
// events, anyone else their own, whatever they ask for.
func (app application) handleAudit(w http.ResponseWriter, r *http.Request) {
	if app.audit == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": auditNotKept})
		return
	}
	person := principalFrom(r.Context()).ID
	filter, err := auditFilterFrom(r)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	reviewer := app.audit.reviews(person)
	if !reviewer {
		filter.Only = person
	}
	limit := filter.Limit
	filter.Limit++
	events, err := app.audit.repository.List(r.Context(), filter)
	if err != nil {
		app.logger.Error("read the audit log", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the audit log cannot be read right now; try again shortly"})
		return
	}
	page := auditPage{Events: events, Reviewer: reviewer, Who: person, Actions: model.AuditActions}
	if len(events) > limit {
		page.Events = events[:limit]
		last := page.Events[limit-1]
		page.Next = base64.RawURLEncoding.EncodeToString([]byte(last.At.UTC().Format(time.RFC3339Nano) + " " + last.ID))
	}
	if page.Events == nil {
		page.Events = []model.AuditEvent{}
	}
	if reviewer {
		page.Trouble = app.audit.trouble()
	}
	writeJSON(w, http.StatusOK, page)
}

func auditFilterFrom(r *http.Request) (model.AuditFilter, error) {
	query := r.URL.Query()
	filter := model.AuditFilter{Person: strings.TrimSpace(query.Get("person")), Source: strings.TrimSpace(query.Get("source")), Action: query.Get("action"), Limit: auditPageSize}
	if len(filter.Person) > auditMaxText || len(filter.Source) > auditMaxText {
		return filter, errors.New("the filter is too long")
	}
	if filter.Action != "" && !slices.Contains(model.AuditActions, filter.Action) {
		return filter, errors.New("choose one of the listed actions")
	}
	for name, into := range map[string]*time.Time{"from": &filter.From, "to": &filter.To} {
		if text := query.Get(name); text != "" {
			at, err := time.Parse(time.RFC3339, text)
			if err != nil {
				return filter, errors.New("the dates are not valid")
			}
			*into = at
		}
	}
	if text := query.Get("limit"); text != "" {
		limit, err := strconv.Atoi(text)
		if err != nil || limit < 1 || limit > auditMaxPage {
			return filter, fmt.Errorf("a page has 1 to %d events", auditMaxPage)
		}
		filter.Limit = limit
	}
	if text := query.Get("before"); text != "" {
		raw, _ := base64.RawURLEncoding.DecodeString(text)
		at, id, _ := strings.Cut(string(raw), " ")
		before, err := time.Parse(time.RFC3339Nano, at)
		if err != nil || !validOpaqueID(id) {
			return filter, errors.New("the page is not valid; list the log again")
		}
		filter.BeforeAt, filter.BeforeID = before, id
	}
	return filter, nil
}

// handleAuditRestriction records a column restricted in a workbook, or its
// restriction about to be lifted. Restricting holds data back, so it is only
// recorded; lifting is refused when it cannot be. The browser asks before it
// lifts one.
func (app application) handleAuditRestriction(w http.ResponseWriter, r *http.Request) {
	if app.audit == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": auditNotKept})
		return
	}
	var request struct {
		Lift    bool     `json:"lift"`
		Source  string   `json:"source"`
		Columns []string `json:"columns"`
		// How is "undo" or "redo" when it is a step taken back or done again.
		How string `json:"how"`
		// Workbook is the ID of the workbook it is done in, when that is one
		// saved on the server: its name is read there, not taken from the browser.
		Workbook string `json:"workbook"`
	}
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, mailRequestMaxBytes)).Decode(&request)
	columns := cleanHistoryKeys(request.Columns)
	if err != nil || strings.TrimSpace(request.Source) == "" || len(columns) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name the table and the columns"})
		return
	}
	event := app.restrictionEvent(r, request.Workbook)
	event.Action, event.Source, event.Columns = model.AuditRestrict, request.Source, columns
	if request.How == "undo" || request.How == "redo" {
		event.Detail = strings.TrimPrefix(event.Detail+". By "+request.How, ". ")
	}
	if request.Lift {
		event.Action = model.AuditLift
		if !app.auditFirst(w, r, event) {
			return
		}
	} else {
		event.Person = principalFrom(r.Context()).ID
		app.audit.later(event)
	}
	w.WriteHeader(http.StatusNoContent)
}

// ---- A file, or memory --------------------------------------------------------

// auditFileKept is how many events the file adapter keeps for listing.
const auditFileKept = 20000

// fileAuditRepository keeps the log in a file with one event a line, or in
// memory when path is "". It is for tests and for showing a hosted deployment
// on demo data; a real one names a Snowflake table.
type fileAuditRepository struct {
	mu     sync.Mutex
	path   string
	events []model.AuditEvent
}

func newFileAuditRepository(path string) (*fileAuditRepository, error) {
	repository := &fileAuditRepository{path: path}
	if path == "" {
		return repository, nil
	}
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return repository, nil
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()
	scanner := bufio.NewScanner(file)
	scanner.Buffer(make([]byte, 64<<10), 1<<20)
	for scanner.Scan() {
		var event model.AuditEvent
		// A line cut short by a crash is passed over; the others stand.
		if json.Unmarshal(scanner.Bytes(), &event) == nil && event.ID != "" {
			repository.keep(event)
		}
	}
	return repository, scanner.Err()
}

func (repository *fileAuditRepository) keep(event model.AuditEvent) {
	repository.events = append(repository.events, event)
	if len(repository.events) > auditFileKept {
		repository.events = repository.events[len(repository.events)-auditFileKept:]
	}
}

func (repository *fileAuditRepository) Append(_ context.Context, event model.AuditEvent) error {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	if slices.ContainsFunc(repository.events, func(each model.AuditEvent) bool { return each.ID == event.ID }) {
		return nil
	}
	if repository.path != "" {
		line, err := json.Marshal(event)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(repository.path), 0o700); err != nil {
			return err
		}
		file, err := os.OpenFile(repository.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
		if err != nil {
			return err
		}
		_, err = file.Write(append(line, '\n'))
		if err = errors.Join(err, file.Close()); err != nil {
			return err
		}
	}
	repository.keep(event)
	return nil
}

func (repository *fileAuditRepository) List(_ context.Context, filter model.AuditFilter) ([]model.AuditEvent, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	var out []model.AuditEvent
	for _, event := range repository.events {
		if filter.Matches(event) {
			out = append(out, event)
		}
	}
	slices.SortFunc(out, func(a, b model.AuditEvent) int {
		if order := b.At.Compare(a.At); order != 0 {
			return order
		}
		return strings.Compare(b.ID, a.ID)
	})
	return out[:min(len(out), filter.Limit)], nil
}
