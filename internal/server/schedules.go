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
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/willyg42/gridline/internal/model"
)

// Scheduled exports: an export of a view's rows or of a pivot, saved with a
// time of day, that this process writes to a folder on this computer while it
// runs, such as the Monday sales pack at 7:00. Local runs only: a hosted
// deployment would need delivery to people (mail, a shared stage) and its own
// authorization, which is planned separately. A schedule holds the structured
// export request, never SQL, and no credentials. It names the connection it
// was made on (the demo, or a Snowflake account and user) and runs only when
// that connection is open: until then it waits, saying so, and runs once it
// is, so a run missed while signed out is not lost.

const (
	maximumSchedules        = 20
	maximumScheduleNameSize = 80
	scheduleCheckEvery      = 30 * time.Second
	scheduleRequestMaxBytes = exportRequestMaxBytes
)

// exportSchedule is one saved, scheduled export.
type exportSchedule struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Request is the export as the Export dialog sends it: the query or pivot,
	// the file type and the value names.
	Request exportRequest `json:"request"`
	// Connection is the connection the schedule runs on, such as
	// "ACCOUNT as USER", or "demo data".
	Connection string `json:"connection"`
	// Every is "day", "weekday" (Monday to Friday) or "week"; Weekday is the
	// day of a weekly schedule (0 is Sunday). At is the local time, "07:30".
	Every   string    `json:"every"`
	Weekday int       `json:"weekday"`
	At      string    `json:"at"`
	Created time.Time `json:"created"`
	// The last run: when, how it went, the file written and its rows.
	LastRun     time.Time `json:"lastRun,omitzero"`
	LastOutcome string    `json:"lastOutcome,omitempty"`
	LastFile    string    `json:"lastFile,omitempty"`
	LastRows    int64     `json:"lastRows,omitempty"`
	// LastQueryID is the warehouse query the last run read, to find it in
	// the warehouse's history.
	LastQueryID string `json:"lastQueryId,omitempty"`
	// Waiting says why a due run has not happened yet, such as the connection
	// not being open; Checked is when that was last looked at.
	Waiting string    `json:"waiting,omitempty"`
	Checked time.Time `json:"checked,omitzero"`
	// Next is worked out when the schedule is listed; it is not stored.
	Next time.Time `json:"next,omitzero"`
}

// scheduleTime parses "HH:MM" on the 24-hour clock.
func scheduleTime(at string) (hour, minute int, ok bool) {
	parsed, err := time.Parse("15:04", at)
	if err != nil {
		return 0, 0, false
	}
	return parsed.Hour(), parsed.Minute(), true
}

// validateSchedule checks the timing and name of a schedule, as typed.
func validateSchedule(schedule *exportSchedule) error {
	schedule.Name = strings.TrimSpace(schedule.Name)
	if schedule.Name == "" {
		return errors.New("name the scheduled export")
	}
	if utf8.RuneCountInString(schedule.Name) > maximumScheduleNameSize {
		return fmt.Errorf("a scheduled export's name may be at most %d characters", maximumScheduleNameSize)
	}
	if !slices.Contains([]string{"day", "weekday", "week"}, schedule.Every) {
		return errors.New("choose every day, every weekday or every week")
	}
	if schedule.Every == "week" && (schedule.Weekday < 0 || schedule.Weekday > 6) {
		return errors.New("choose the day of the week")
	}
	if schedule.Every != "week" {
		schedule.Weekday = 0
	}
	if _, _, ok := scheduleTime(schedule.At); !ok {
		return errors.New("give the time as hours and minutes, such as 07:30")
	}
	return nil
}

// runsOn says whether a schedule runs on a day.
func runsOn(schedule exportSchedule, day time.Weekday) bool {
	switch schedule.Every {
	case "weekday":
		return day >= time.Monday && day <= time.Friday
	case "week":
		return day == time.Weekday(schedule.Weekday)
	default:
		return true
	}
}

// nextRun is the first time after `after` that the schedule is due, in the
// location of `after`. A daylight-saving change that skips the time runs it at
// the hour the clock jumps to, as time.Date normalizes it.
func nextRun(schedule exportSchedule, after time.Time) time.Time {
	hour, minute, ok := scheduleTime(schedule.At)
	if !ok {
		return time.Time{}
	}
	day := after
	for range 8 {
		candidate := time.Date(day.Year(), day.Month(), day.Day(), hour, minute, 0, 0, after.Location())
		if candidate.After(after) && runsOn(schedule, candidate.Weekday()) {
			return candidate
		}
		day = day.AddDate(0, 0, 1)
	}
	return time.Time{}
}

// dueSince is when a schedule last became due on or before now, if it has not
// run since: a run missed while Gridline was closed happens once when it next
// runs, as a calendar reminder does, not once for each missed day.
func dueSince(schedule exportSchedule, now time.Time) (time.Time, bool) {
	reference := schedule.Created
	if schedule.LastRun.After(reference) {
		reference = schedule.LastRun
	}
	next := nextRun(schedule, reference.In(now.Location()))
	if next.IsZero() || next.After(now) {
		return time.Time{}, false
	}
	return next, true
}

// scheduleStore keeps the schedules in a file beside the saved connections,
// or in memory when path is "". It is a process-local adapter: a shared
// deployment would keep schedules in its own repository.
type scheduleStore struct {
	mu        sync.Mutex
	path      string
	folder    string
	schedules []exportSchedule
	logger    *slog.Logger
	running   map[string]bool
	stop      chan struct{}
	stopped   sync.Once
	now       func() time.Time
}

func newScheduleStore(path, folder string, logger *slog.Logger) *scheduleStore {
	store := &scheduleStore{path: path, folder: folder, logger: logger, running: map[string]bool{}, stop: make(chan struct{}), now: time.Now}
	if path == "" {
		return store
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return store
	}
	if err != nil {
		logger.Warn("scheduled exports could not be read; starting with none", "error", err)
		return store
	}
	if err := json.Unmarshal(data, &store.schedules); err != nil {
		logger.Warn("scheduled exports file is damaged; starting with none", "error", err)
		store.schedules = nil
	}
	return store
}

// saveLocked writes the schedules, replacing the file only once the new one
// is whole.
func (store *scheduleStore) saveLocked() error {
	if store.path == "" {
		return nil
	}
	data, err := json.MarshalIndent(store.schedules, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(store.path), 0o700); err != nil {
		return err
	}
	temp := store.path + ".tmp"
	if err := os.WriteFile(temp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(temp, store.path)
}

func newScheduleID() string {
	var bytes [8]byte
	_, _ = rand.Read(bytes[:])
	return hex.EncodeToString(bytes[:])
}

// list is every schedule with its next run worked out.
func (store *scheduleStore) list() []exportSchedule {
	store.mu.Lock()
	defer store.mu.Unlock()
	now := store.now()
	out := make([]exportSchedule, len(store.schedules))
	for index, schedule := range store.schedules {
		if due, ok := dueSince(schedule, now); ok {
			schedule.Next = due
		} else {
			reference := schedule.Created
			if schedule.LastRun.After(reference) {
				reference = schedule.LastRun
			}
			schedule.Next = nextRun(schedule, reference.In(now.Location()))
		}
		out[index] = schedule
	}
	return out
}

var errTooManySchedules = fmt.Errorf("there can be at most %d scheduled exports; delete one first", maximumSchedules)

func (store *scheduleStore) add(schedule exportSchedule) (exportSchedule, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if len(store.schedules) >= maximumSchedules {
		return exportSchedule{}, errTooManySchedules
	}
	schedule.ID = newScheduleID()
	schedule.Created = store.now()
	store.schedules = append(store.schedules, schedule)
	if err := store.saveLocked(); err != nil {
		store.schedules = store.schedules[:len(store.schedules)-1]
		return exportSchedule{}, err
	}
	return schedule, nil
}

func (store *scheduleStore) remove(id string) (bool, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	index := slices.IndexFunc(store.schedules, func(schedule exportSchedule) bool { return schedule.ID == id })
	if index < 0 {
		return false, nil
	}
	removed := store.schedules[index]
	store.schedules = slices.Delete(store.schedules, index, index+1)
	if err := store.saveLocked(); err != nil {
		store.schedules = slices.Insert(store.schedules, index, removed)
		return false, err
	}
	return true, nil
}

func (store *scheduleStore) get(id string) (exportSchedule, bool) {
	store.mu.Lock()
	defer store.mu.Unlock()
	index := slices.IndexFunc(store.schedules, func(schedule exportSchedule) bool { return schedule.ID == id })
	if index < 0 {
		return exportSchedule{}, false
	}
	return store.schedules[index], true
}

// begin marks a schedule as running, or says it already is.
func (store *scheduleStore) begin(id string) bool {
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.running[id] {
		return false
	}
	store.running[id] = true
	return true
}

// finish records how a run went and ends it.
// scheduleRun is how a run of a schedule ended.
type scheduleRun struct {
	Outcome string
	File    string
	Rows    int64
	QueryID string
}

func (store *scheduleStore) finish(id string, at time.Time, run scheduleRun) {
	store.update(id, func(schedule *exportSchedule) {
		schedule.LastRun, schedule.LastOutcome, schedule.LastFile, schedule.LastRows, schedule.LastQueryID = at, run.Outcome, run.File, run.Rows, run.QueryID
		schedule.Waiting, schedule.Checked = "", at
	})
}

// wait ends a run that could not happen yet, leaving the schedule due. It is
// saved only when the reason changes, so a schedule waiting all day does not
// rewrite the file twice a minute.
func (store *scheduleStore) wait(id string, at time.Time, reason string) {
	store.mu.Lock()
	defer store.mu.Unlock()
	delete(store.running, id)
	index := slices.IndexFunc(store.schedules, func(schedule exportSchedule) bool { return schedule.ID == id })
	if index < 0 {
		return
	}
	schedule := &store.schedules[index]
	changed := schedule.Waiting != reason
	schedule.Waiting, schedule.Checked = reason, at
	if !changed {
		return
	}
	if err := store.saveLocked(); err != nil {
		store.logger.Error("save scheduled exports", "error", err)
	}
}

func (store *scheduleStore) update(id string, change func(*exportSchedule)) {
	store.mu.Lock()
	defer store.mu.Unlock()
	delete(store.running, id)
	index := slices.IndexFunc(store.schedules, func(schedule exportSchedule) bool { return schedule.ID == id })
	if index < 0 {
		return
	}
	change(&store.schedules[index])
	if err := store.saveLocked(); err != nil {
		store.logger.Error("save scheduled exports", "error", err)
	}
}

// due are the schedules due now that are not running.
func (store *scheduleStore) due() []exportSchedule {
	store.mu.Lock()
	defer store.mu.Unlock()
	now := store.now()
	var out []exportSchedule
	for _, schedule := range store.schedules {
		if _, ok := dueSince(schedule, now); ok && !store.running[schedule.ID] {
			out = append(out, schedule)
		}
	}
	return out
}

// Close stops the runner.
func (store *scheduleStore) Close() {
	store.stopped.Do(func() { close(store.stop) })
}

// startScheduler checks for due schedules every half minute and runs them one
// at a time, until the store is closed.
func (app application) startScheduler() {
	store := app.schedules
	go func() {
		ticker := time.NewTicker(scheduleCheckEvery)
		defer ticker.Stop()
		for {
			for _, schedule := range store.due() {
				select {
				case <-store.stop:
					return
				default:
				}
				app.runSchedule(schedule)
			}
			select {
			case <-store.stop:
				return
			case <-ticker.C:
			}
		}
	}()
}

// scheduleFileName is the file a run writes: the schedule's name and the
// local date and time it ran, so each run keeps its own file.
func scheduleFileName(name string, format exportFormat, at time.Time) string {
	base := strings.TrimSuffix(exportFileName(name, format), format.Extension)
	return base + " " + at.Format("2006-01-02 1504") + format.Extension
}

// runSchedule writes one scheduled export to the folder and records the
// outcome. It is the export download's path with a file in place of the
// browser: the same provider, limits, record and formats.
func (app application) runSchedule(schedule exportSchedule) {
	store := app.schedules
	if !store.begin(schedule.ID) {
		return
	}
	started := store.now()
	if current := app.scheduleConnection(); current != schedule.Connection {
		store.wait(schedule.ID, started, "Waiting for Gridline to connect to "+schedule.Connection)
		return
	}
	run := app.writeScheduledExport(schedule, started)
	store.finish(schedule.ID, started, run)
	app.logger.Info("scheduled export", "schedule", schedule.ID, "source", scheduleSource(schedule), "outcome", run.Outcome, "rows", run.Rows, "queryId", run.QueryID, "duration", time.Since(started))
}

// scheduleConnection names the main connection that is open: the demo, or a
// Snowflake account and user. A schedule runs only on the one it was made on.
func (app application) scheduleConnection() string {
	if app.connections == nil {
		return ""
	}
	info := app.connections.Info()
	if info.State != "connected" {
		return "demo data"
	}
	return info.Account + " as " + info.User
}

func scheduleSource(schedule exportSchedule) string {
	if schedule.Request.Pivot != nil {
		return schedule.Request.Pivot.Source
	}
	return schedule.Request.Source
}

// writeScheduledExport runs the export into a temporary file in the folder and
// gives it its name once it is whole, so a half-written file is never left
// looking complete. It returns a short outcome for the list.
func (app application) writeScheduledExport(schedule exportSchedule, started time.Time) scheduleRun {
	format, ok := exportFormats[schedule.Request.Format]
	if !ok {
		return scheduleRun{Outcome: "Failed: the file type is no longer offered"}
	}
	ctx := context.Background()
	provider, err := app.providerFor(ctx)
	if err != nil {
		return scheduleRun{Outcome: "Failed: no connection to Snowflake"}
	}
	release, ok := app.exports.acquire("schedule:" + schedule.ID)
	if !ok {
		return scheduleRun{Outcome: "Skipped: another export was running"}
	}
	defer release()
	ctx, cancel := context.WithTimeout(ctx, app.exports.timeout)
	defer cancel()
	ticket := model.ExportTicket{Spec: schedule.Request.QuerySpec, Pivot: schedule.Request.Pivot, MeasureNames: schedule.Request.MeasureNames, PivotOptions: schedule.Request.PivotOptions, RowLimit: app.exports.limitFor(format)}
	stream, notes, err := app.openTicketStream(ctx, provider, ticket)
	if errors.Is(err, errNoWholePeriod) {
		return scheduleRun{Outcome: "Failed: " + err.Error()}
	}
	if err != nil {
		app.logger.Error("scheduled export could not start", "schedule", schedule.ID, "error", err)
		return scheduleRun{Outcome: "Failed: the export could not start; see the run log"}
	}
	defer stream.Close()
	if err := os.MkdirAll(app.schedules.folder, 0o700); err != nil {
		app.logger.Error("scheduled export folder", "error", err)
		return scheduleRun{Outcome: "Failed: the export folder could not be made"}
	}
	name := scheduleFileName(schedule.Name, format, started)
	temp, err := os.CreateTemp(app.schedules.folder, ".gridline-*"+format.Extension)
	if err != nil {
		app.logger.Error("scheduled export file", "error", err)
		return scheduleRun{Outcome: "Failed: the file could not be written"}
	}
	keep := false
	defer func() {
		if !keep {
			_ = os.Remove(temp.Name())
		}
	}()
	version := ""
	if app.support != nil {
		version = app.support.version
	}
	recordLines := append(exportRecordLines(ticket, "scheduled export: "+schedule.Name, version, format, started), notes...)
	open := format.Open
	if format.Name == "xlsx" {
		open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
			return newXLSXSinkWithRecord(w, columns, nil, true)
		}
	}
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		sink, err := open(w, columns)
		if recorded, ok := sink.(recordedSink); ok && err == nil {
			recorded.setRecord(func(rows int64) [][2]string { return finishRecord(recordLines, stream, rows) })
		}
		return sink, err
	}
	rows, truncated, err := writeExport(ctx, temp, stream, format, func() {})
	closeErr := temp.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		app.logger.Error("scheduled export stopped", "schedule", schedule.ID, "error", err)
		return scheduleRun{Outcome: "Failed: the export stopped part way; see the run log", Rows: rows, QueryID: stream.QueryID()}
	}
	if err := os.Rename(temp.Name(), filepath.Join(app.schedules.folder, name)); err != nil {
		app.logger.Error("scheduled export rename", "error", err)
		return scheduleRun{Outcome: "Failed: the file could not be named", Rows: rows, QueryID: stream.QueryID()}
	}
	keep = true
	if truncated {
		return scheduleRun{Outcome: fmt.Sprintf("Written, cut short at the %d-row limit", ticket.RowLimit), File: name, Rows: rows, QueryID: stream.QueryID()}
	}
	return scheduleRun{Outcome: "Written", File: name, Rows: rows, QueryID: stream.QueryID()}
}

type scheduleRequest struct {
	Name    string        `json:"name"`
	Every   string        `json:"every"`
	Weekday int           `json:"weekday"`
	At      string        `json:"at"`
	Export  exportRequest `json:"export"`
}

type scheduleList struct {
	Schedules []exportSchedule `json:"schedules"`
	Folder    string           `json:"folder"`
}

func (app application) schedulesUnavailable(w http.ResponseWriter) bool {
	if app.schedules == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "scheduled exports run only when Gridline runs on your computer"})
		return true
	}
	return false
}

func (app application) handleListSchedules(w http.ResponseWriter, _ *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	writeJSON(w, http.StatusOK, scheduleList{Schedules: app.schedules.list(), Folder: app.schedules.folder})
}

func (app application) handleCreateSchedule(w http.ResponseWriter, r *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	var request scheduleRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, scheduleRequestMaxBytes)).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "a scheduled export requires a valid JSON definition"})
		return
	}
	if connectionFrom(r.Context()) != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "scheduled exports run on the workbook's main connection; open the table there to schedule it"})
		return
	}
	export := request.Export
	// A schedule writes the rows as they are when it runs: no typed cells, no
	// pinned time, and the file is written here, not staged in Snowflake.
	export.Edits, export.Staged = nil, false
	spec, format, problem := app.checkExportRequest(r, &export)
	if problem != nil {
		problem(w)
		return
	}
	export.QuerySpec = spec
	export.Format = format.Name
	schedule := exportSchedule{Name: request.Name, Every: request.Every, Weekday: request.Weekday, At: request.At, Request: export, Connection: app.scheduleConnection()}
	if err := validateSchedule(&schedule); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	saved, err := app.schedules.add(schedule)
	if errors.Is(err, errTooManySchedules) {
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		return
	}
	if err != nil {
		app.logger.Error("save scheduled export", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the scheduled export could not be saved"})
		return
	}
	saved.Next = nextRun(saved, saved.Created)
	writeJSON(w, http.StatusCreated, saved)
}

func (app application) handleDeleteSchedule(w http.ResponseWriter, r *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	removed, err := app.schedules.remove(r.PathValue("id"))
	if err != nil {
		app.logger.Error("delete scheduled export", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the scheduled export could not be deleted"})
		return
	}
	if !removed {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "that scheduled export no longer exists"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleRunSchedule runs a schedule now, in the background, as a scheduled
// run would; the list shows how it went.
func (app application) handleRunSchedule(w http.ResponseWriter, r *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	schedule, ok := app.schedules.get(r.PathValue("id"))
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "that scheduled export no longer exists"})
		return
	}
	go app.runSchedule(schedule)
	w.WriteHeader(http.StatusAccepted)
}

// handleOpenScheduleFolder shows the folder scheduled exports are written to.
// It names no path, so the request cannot open anything else.
func (app application) handleOpenScheduleFolder(w http.ResponseWriter, _ *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	if err := os.MkdirAll(app.schedules.folder, 0o700); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the export folder could not be made"})
		return
	}
	if err := openFolder(app.schedules.folder); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the folder could not be opened"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
