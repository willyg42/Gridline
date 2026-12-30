package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// Scheduled exports of a hosted deployment, run by the server with nobody's
// computer on (docs/hosted-schedules-and-audit.md). They are kept in a table
// that instances share, each belonging to the person who made it, and written
// with the code a local run uses: a request gets a scheduleStore with that
// person's schedules alone, whose saving goes to the table. schedule_runner.go
// runs them, under the owner's own access (schedule_access.go).

const (
	// maximumHostedSchedules is how many a deployment keeps, beside
	// maximumSchedules for each person.
	maximumHostedSchedules = 1000
	// scheduleListKept is how old the list a page asks for every minute may
	// be: reading the table each time would keep its warehouse running.
	scheduleListKept   = 15 * time.Minute
	scheduleSaveTries  = 4
	scheduleLoadTries  = 10
	endedSchedulesKept = 90 * 24 * time.Hour

	schedulesUnreadable = "the scheduled exports cannot be read right now; try again shortly"
)

var errScheduleConflict = errors.New("the scheduled export was changed at the same time")

// hostedSchedule is a schedule with the row it came from.
type hostedSchedule struct {
	stored   model.StoredSchedule
	schedule exportSchedule
}

type hostedSchedules struct {
	repository model.ScheduleRepository
	open       func(ctx context.Context, person string) (model.TableProvider, error)
	// app is what runs are made from: its settings, never its connections.
	app    application
	logger *slog.Logger
	now    func() time.Time
	// place names the data a person's schedules read, for messages.
	place string

	lease time.Duration
	base  context.Context
	end   context.CancelFunc
	wake  chan struct{}
	work  sync.WaitGroup
	slots chan struct{}

	mu     sync.Mutex
	owners map[string]*scheduleOwner
	busy   map[string]bool
	closed bool
}

func newHostedSchedules(repository model.ScheduleRepository, place string) *hostedSchedules {
	base, end := context.WithCancel(context.Background())
	return &hostedSchedules{repository: repository, place: place, logger: slog.Default(), now: time.Now, lease: scheduleLease, base: base, end: end,
		wake: make(chan struct{}, 1), slots: make(chan struct{}, scheduleRunsAtOnce), owners: map[string]*scheduleOwner{}, busy: map[string]bool{}}
}

// attach gives it the application its runs are made from.
func (hosted *hostedSchedules) attach(app application) {
	hosted.app, hosted.logger = app, app.logger
	hosted.app.people, hosted.app.connections, hosted.app.callers = nil, nil, nil
}

func (hosted *hostedSchedules) runsAs(person string) string { return hosted.place + " as " + person }

func readSchedule(stored model.StoredSchedule) (hostedSchedule, error) {
	out := hostedSchedule{stored: stored}
	err := json.Unmarshal(stored.Definition, &out.schedule)
	out.schedule.ID = stored.ID
	return out, err
}

// load reads a person's schedules from the table. A list read while one of
// them was made or changed may be without it, so it is read again.
func (hosted *hostedSchedules) load(ctx context.Context, person string) error {
	for range scheduleLoadTries {
		if done, err := hosted.loadOnce(ctx, person); done || err != nil {
			return err
		}
	}
	return errors.New("a person's schedules kept changing while they were read")
}

func (hosted *hostedSchedules) loadOnce(ctx context.Context, person string) (done bool, err error) {
	hosted.mu.Lock()
	changes := hosted.ownerLocked(person).changes
	hosted.mu.Unlock()
	found, err := hosted.repository.ListOwned(ctx, person)
	if err != nil {
		return false, err
	}
	schedules := map[string]hostedSchedule{}
	var ended []endedSchedule
	for _, stored := range found {
		if stored.DeletedAt != nil {
			var each endedSchedule
			if json.Unmarshal(stored.Definition, &each) == nil && len(each.Runs) > 0 {
				ended = append(ended, each)
			}
			continue
		}
		each, err := readSchedule(stored)
		if err != nil {
			hosted.logger.Error("a stored schedule is damaged; it does not run", "schedule", stored.ID, "error", err)
			continue
		}
		schedules[stored.ID] = each
	}
	slices.SortFunc(ended, func(a, b endedSchedule) int { return b.Deleted.Compare(a.Deleted) })
	hosted.mu.Lock()
	defer hosted.mu.Unlock()
	owner := hosted.ownerLocked(person)
	if owner.changes != changes {
		return false, nil
	}
	owner.schedules, owner.ended, owner.loaded = schedules, ended[:min(len(ended), maximumEndedSchedules)], hosted.now()
	return true, nil
}

// keep puts a schedule just read or written in memory; gone takes it out.
func (hosted *hostedSchedules) keep(each hostedSchedule, gone bool) {
	hosted.mu.Lock()
	defer hosted.mu.Unlock()
	owner := hosted.ownerLocked(each.stored.Owner)
	owner.changes++
	if gone {
		delete(owner.schedules, each.stored.ID)
		return
	}
	owner.schedules[each.stored.ID] = each
}

// storeFor is a person's schedules as the handlers know them.
func (hosted *hostedSchedules) storeFor(person string) (*scheduleStore, map[string]hostedSchedule) {
	store := newScheduleStore("", "", hosted.logger)
	store.now = hosted.now
	hosted.mu.Lock()
	defer hosted.mu.Unlock()
	owner := hosted.ownerLocked(person)
	before := make(map[string]hostedSchedule, len(owner.schedules))
	for id, each := range owner.schedules {
		before[id] = each
		// A copy of its own: the handlers change the sheets in place.
		if own, err := readSchedule(each.stored); err == nil {
			store.schedules = append(store.schedules, own.schedule)
		}
	}
	slices.SortFunc(store.schedules, func(a, b exportSchedule) int {
		if order := a.Created.Compare(b.Created); order != 0 {
			return order
		}
		return strings.Compare(a.ID, b.ID)
	})
	store.ended = slices.Clone(owner.ended)
	return store, before
}

// hostedChange saves what one request changes.
type hostedChange struct {
	hosted *hostedSchedules
	ctx    context.Context
	person string
	before map[string]hostedSchedule
	// holdsBack says the request only restricts columns, which the audit log
	// never holds up.
	holdsBack bool
	// logged are the events written already, should the change be tried again.
	logged   map[string]model.AuditEvent
	saved    bool
	conflict bool
	unlogged bool
}

func (change *hostedChange) persist(schedules []exportSchedule) error {
	left := map[string]bool{}
	for _, schedule := range schedules {
		left[schedule.ID] = true
		schedule.Next, schedule.Restricted, schedule.AccessUntil = time.Time{}, nil, time.Time{}
		definition, err := json.Marshal(schedule)
		if err != nil {
			return err
		}
		before, known := change.before[schedule.ID]
		if known && bytes.Equal(definition, before.stored.Definition) {
			continue
		}
		now := change.hosted.now().UTC()
		stored := before.stored
		stored.Definition, stored.UpdatedAt = definition, now
		if !known {
			stored.ID, stored.Owner, stored.Revision, stored.CreatedAt = schedule.ID, change.person, 1, now
		}
		event, first := scheduleChangeEvent(before.schedule, schedule, known)
		event = linkPaused(event, before.schedule, schedule, schedules)
		if known && onlyMarksKept(before.schedule, schedule) {
			event.Action = ""
		}
		if err := change.write(event, first && !change.holdsBack, stored, schedule, known); err != nil {
			return err
		}
	}
	for id, before := range change.before {
		if left[id] {
			continue
		}
		now := change.hosted.now()
		ended := endedSchedule{Name: before.schedule.Name, Request: endedRequest(before.schedule.Request), Connection: before.schedule.Connection, Deleted: now, Runs: before.schedule.Runs}
		definition, err := json.Marshal(ended)
		if err != nil {
			return err
		}
		stored := before.stored
		at := now.UTC()
		stored.Definition, stored.UpdatedAt, stored.DeletedAt = definition, at, &at
		event := scheduleEvent(model.AuditScheduleDelete, before.schedule)
		event.Restricted = nil
		event = change.hosted.app.asRuled(event, before.schedule)
		if err := change.write(event, true, stored, before.schedule, true); err != nil {
			return err
		}
	}
	return nil
}

func (change *hostedChange) write(event model.AuditEvent, first bool, stored model.StoredSchedule, schedule exportSchedule, known bool) error {
	hosted, log := change.hosted, change.hosted.app.audit
	if event.Action != model.AuditScheduleDelete {
		event = hosted.app.asRuled(event, schedule)
	}
	event.Person = change.person
	key := event.Action + " " + stored.ID
	// Without an action there is nothing to tell (onlyMarksKept).
	if _, done := change.logged[key]; first && !done && event.Action != "" {
		if err := log.first(change.ctx, event); err != nil {
			change.unlogged = true
			return err
		}
		change.logged[key] = event
	}
	saved := true
	var err error
	if known {
		saved, err = hosted.repository.Save(change.ctx, stored)
		stored.Revision++
	} else {
		err = hosted.repository.Create(change.ctx, stored, maximumHostedSchedules)
	}
	switch {
	case errors.Is(err, model.ErrScheduleCapacity):
		change.notDone()
		return errTooManySchedules
	case err != nil:
		change.notDone()
		return err
	case !saved:
		change.conflict = true
		return errScheduleConflict
	}
	if !first && event.Action != "" {
		log.later(event)
	}
	change.saved = true
	change.before[stored.ID] = hostedSchedule{stored: stored, schedule: schedule}
	hosted.keep(change.before[stored.ID], stored.DeletedAt != nil)
	if stored.DeletedAt != nil {
		delete(change.before, stored.ID)
	}
	return nil
}

// notDone says of the events written before a change that failed that it did
// not happen.
func (change *hostedChange) notDone() {
	for _, event := range change.logged {
		event.Detail = "Did not happen: " + event.Action + " failed after it was logged"
		event.Action, event.Outcome = model.AuditNotDone, "failed"
		change.hosted.app.audit.later(event)
	}
	clear(change.logged)
}

// scheduleRoute answers a schedule request: as it is on a local run, and with
// the person's own schedules on a hosted deployment that keeps them.
func (app application) scheduleRoute(handle func(application, http.ResponseWriter, *http.Request)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if app.hosted == nil {
			handle(app, w, r)
			return
		}
		app.hosted.serve(app, handle, w, r)
	}
}

func (hosted *hostedSchedules) serve(app application, handle func(application, http.ResponseWriter, *http.Request), w http.ResponseWriter, r *http.Request) {
	person := principalFrom(r.Context()).ID
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, scheduleRequestMaxBytes))
	if err != nil {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "the scheduled export is too large"})
		return
	}
	change := &hostedChange{hosted: hosted, ctx: r.Context(), person: person, logged: map[string]model.AuditEvent{}, holdsBack: onlyRestricts(r, body)}
	app.runAs = hosted.runsAs(person)
	for range scheduleSaveTries {
		if !hosted.readLately(r, person) {
			if err := hosted.load(r.Context(), person); err != nil {
				hosted.logger.Error("read a person's schedules", "error", err)
				writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": schedulesUnreadable})
				return
			}
		}
		change.conflict = false
		app.schedules, change.before = hosted.storeFor(person)
		app.schedules.persist = change.persist
		r.Body = io.NopCloser(bytes.NewReader(body))
		reply := &heldReply{header: http.Header{}, status: http.StatusOK}
		handle(app, reply, r)
		if change.conflict {
			continue
		}
		if change.unlogged {
			writeAuditUnwritable(w)
			return
		}
		if change.saved {
			hosted.lookAgain(person)
		}
		reply.send(w)
		return
	}
	change.notDone()
	writeJSON(w, http.StatusConflict, map[string]string{"error": errScheduleConflict.Error() + "; look at it again before changing it"})
}

// readLately says a request may be answered from memory: the page's own look
// for failed runs every minute, which it marks.
func (hosted *hostedSchedules) readLately(r *http.Request, person string) bool {
	if r.Method != http.MethodGet || r.URL.Query().Get("notice") == "" {
		return false
	}
	hosted.mu.Lock()
	defer hosted.mu.Unlock()
	return hosted.now().Sub(hosted.ownerLocked(person).loaded) < scheduleListKept
}

func onlyRestricts(r *http.Request, body []byte) bool {
	var request struct {
		Lift []string `json:"lift"`
	}
	return strings.HasSuffix(r.URL.Path, "/restrictions") && json.Unmarshal(body, &request) == nil && len(request.Lift) == 0
}

// heldReply is an answer kept until it is known to stand.
type heldReply struct {
	header http.Header
	status int
	body   bytes.Buffer
}

func (reply *heldReply) Header() http.Header            { return reply.header }
func (reply *heldReply) WriteHeader(status int)         { reply.status = status }
func (reply *heldReply) Write(data []byte) (int, error) { return reply.body.Write(data) }
func (reply *heldReply) send(w http.ResponseWriter) {
	for name, values := range reply.header {
		w.Header()[name] = values
	}
	w.WriteHeader(reply.status)
	_, _ = w.Write(reply.body.Bytes())
}

// ---- What events say of a schedule ------------------------------------------

// scheduleEvent describes a schedule: its tables and columns, whom it emails
// and what it sends of restricted columns. A part held back sends nothing.
func scheduleEvent(action string, schedule exportSchedule) model.AuditEvent {
	event := model.AuditEvent{Action: action, Subject: schedule.Name, SubjectID: schedule.ID, People: bareAddresses(schedule.EmailTo)}
	if schedule.heldBack() {
		event.Source = sourcesText(schedule.Request)
		return event
	}
	schedule = schedule.sending()
	var sources []string
	parts := scheduleParts(schedule)
	for _, part := range parts {
		ticket := auditTicket(part.request)
		if part.request.Report != nil {
			// Only the columns its formulas read, not every column of the sheets.
			event.Columns = appendNew(event.Columns, auditColumns(ticket))
			sources = appendNew(sources, part.request.Report.sources())
			continue
		}
		event.Columns = appendNew(event.Columns, auditColumns(ticket))
		sources = appendNew(sources, []string{sourcesText(part.request)})
		for _, text := range auditRestricted(ticket, part.request.RestrictedChosen, part.request.RestrictedKept) {
			if len(parts) > 1 && part.name != "" {
				text = "in sheet " + part.name + ", " + text
			}
			event.Restricted = append(event.Restricted, text)
		}
	}
	event.Source = strings.Join(sources, ", ")
	return event
}

// scheduleExportText says what a schedule's file is, sheet by sheet.
func scheduleExportText(schedule exportSchedule) string {
	if schedule.heldBack() {
		return "Nothing is sent while a column is restricted"
	}
	parts := scheduleParts(schedule.sending())
	if len(parts) == 1 {
		if report := parts[0].request.Report; report != nil {
			return "File of a report sheet as " + parts[0].request.Format + ", its figures worked out from " + strings.Join(report.sources(), ", ") + " at each run"
		}
		return "File of " + auditExportText(auditTicket(parts[0].request))
	}
	texts := make([]string, len(parts))
	for index, part := range parts {
		texts[index] = firstNonEmpty(part.name, fmt.Sprintf("sheet %d", index+1)) + ": " + auditExportText(auditTicket(part.request))
	}
	return fmt.Sprintf("File of %d sheets. ", len(parts)) + strings.Join(texts, ". ")
}

// scheduleTiming is when a schedule runs, in words.
func scheduleTiming(schedule exportSchedule) string {
	every := "every " + schedule.Every
	switch {
	case schedule.Every == "week":
		every = "every " + time.Weekday(schedule.Weekday).String()
	case schedule.Every == "month" && schedule.MonthDay == lastDayOfMonth:
		every = "on the last day of each month"
	case schedule.Every == "month":
		every = fmt.Sprintf("on day %d of each month", schedule.MonthDay)
	}
	return strings.TrimSpace(every + " at " + schedule.At + " " + schedule.Zone)
}

// onlyMarksKept says that all that changed is what the exports kept for Put it
// back, or those held back, know of restrictions: nothing sent is different,
// and the change that took a column out is in the log already.
func onlyMarksKept(before, after exportSchedule) bool {
	if len(scheduleExportChanges(before, after)) > 0 {
		return false
	}
	bare := func(schedule exportSchedule) exportSchedule {
		without := func(request *exportRequest, origin *scheduleOrigin) {
			if origin.LeftOut == nil {
				return
			}
			left := *origin.LeftOut
			left.Request = exportRequest{}
			if left.Whole {
				*request = exportRequest{}
			}
			origin.LeftOut = &left
		}
		schedule.Next, schedule.Restricted = time.Time{}, nil
		without(&schedule.Request, &schedule.scheduleOrigin)
		schedule.Sheets = slices.Clone(schedule.Sheets)
		for index := range schedule.Sheets {
			without(&schedule.Sheets[index].Request, &schedule.Sheets[index].scheduleOrigin)
		}
		return schedule
	}
	return !sameJSON(before, after) && sameJSON(bare(before), bare(after))
}

// scheduleChangeEvent names a change of a schedule, and whether it may let
// data out and so must be logged before it is made.
func scheduleChangeEvent(before, after exportSchedule, known bool) (model.AuditEvent, bool) {
	if !known {
		event := scheduleEvent(model.AuditScheduleCreate, after)
		event.Detail = "Runs " + scheduleTiming(after) + ". " + scheduleExportText(after)
		return event, true
	}
	event := scheduleEvent(model.AuditScheduleChange, after)
	var changed []string
	if before.Name != after.Name {
		changed = append(changed, fromTo("name", before.Name, after.Name))
	}
	if was, now := scheduleTiming(before), scheduleTiming(after); was != now {
		changed = append(changed, fromTo("time", was, now))
	}
	was, now := bareAddresses(before.EmailTo), bareAddresses(after.EmailTo)
	if added := notIn(now, was); len(added) > 0 {
		changed = append(changed, "recipients added: "+strings.Join(added, ", "))
	}
	if removed := notIn(was, now); len(removed) > 0 {
		changed = append(changed, "recipients removed: "+strings.Join(removed, ", "))
	}
	if before.NoticeTo != after.NoticeTo {
		changed = append(changed, "where its owner is told it waits: "+firstNonEmpty(after.NoticeTo, "no address given"))
	}
	if before.Intro != after.Intro {
		changed = append(changed, "the message (its text is not recorded)")
	}
	if before.OnlyWithRows != after.OnlyWithRows {
		how := "now emailed with or without rows"
		if after.OnlyWithRows {
			how = "now emailed only when it has rows"
		}
		changed = append(changed, how)
	}
	changed = append(changed, scheduleExportChanges(before, after)...)
	if before.Paused != after.Paused {
		// Neither sends anything by itself, but what is held back, or let go
		// again, is what a search for restricted columns is after.
		event.Action = model.AuditScheduleResume
		if after.Paused {
			event.Action = model.AuditSchedulePause
			return event, len(changed) > 0
		}
		if before.PausedBy != "" {
			event.Detail = "Ended a reviewer's pause: " + before.PausedBy + ", who reviews the audit log, had paused it"
			if before.PauseReason != "" {
				event.Detail += ". Reason they gave: " + before.PauseReason
			}
		}
		return event, true
	}
	event.Detail = "Changed: " + strings.Join(changed, "; ")
	if len(changed) == 0 {
		event.Detail = "Saved again; nothing it sends changed"
	}
	return event, true
}
