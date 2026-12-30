package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"runtime/debug"
	"slices"
	"strconv"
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
	// maximumScheduleRuns is how many runs a schedule keeps in its run log.
	maximumScheduleRuns     = 10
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
	// Sheet names Request's sheet in an Excel pack, such as "Region pivot".
	Sheet string `json:"sheet,omitempty"`
	scheduleOrigin
	// Sheets are more exports written into the same Excel file, one sheet
	// each after Request's, making a pack such as the Monday sales pack.
	Sheets []scheduleSheet `json:"sheets,omitempty"`
	// EmailTo are the people each run's file is emailed to, if any.
	EmailTo []string `json:"emailTo,omitempty"`
	// OnlyWithRows emails a run's file only when it has data rows: an
	// exceptions report sends nothing on a clean week. The file is written
	// either way. When the export's dates hold no data at all, it is emailed
	// with a warning instead: late data is not a clean week.
	OnlyWithRows bool `json:"onlyWithRows,omitempty"`
	// Intro is a line of the schedule's own that opens each message ("DCs
	// below forecast last week: please comment by Wednesday"), plain text.
	Intro string `json:"intro,omitempty"`
	// Connection is the connection the schedule runs on, such as
	// "ACCOUNT as USER", or "demo data".
	Connection string `json:"connection"`
	// Every is "day", "weekday" (Monday to Friday), "week" or "month"; Weekday
	// is the day of a weekly schedule (0 is Sunday), and MonthDay the day of a
	// monthly one, 1 to 31 or lastDayOfMonth. At is the local time, "07:30".
	Every    string `json:"every"`
	Weekday  int    `json:"weekday"`
	MonthDay int    `json:"monthDay,omitempty"`
	At       string `json:"at"`
	// Zone is the time zone At is told in, on a hosted deployment; empty on a
	// local run, where it is the computer's.
	Zone string `json:"zone,omitempty"`
	// Paused stops its runs until it is resumed.
	Paused bool `json:"paused,omitempty"`
	// PausedBy is the reviewer of the audit log who paused it, on a hosted
	// deployment; empty when its owner did.
	PausedBy string `json:"pausedBy,omitempty"`
	// PauseReason is what the reviewer wrote for its owner, plain text; empty
	// when they gave no reason.
	PauseReason string    `json:"pauseReason,omitempty"`
	Created     time.Time `json:"created"`
	// Retimed is when its day or time was last changed: it is next due at the
	// new time after that, not at one already past.
	Retimed time.Time `json:"retimed,omitzero"`
	// CreatedBy is who made the schedule: the verified person in a deployment
	// with one identity per person, else the Snowflake user signed in, or
	// empty on demo data.
	CreatedBy string `json:"createdBy,omitempty"`
	// The last run: when, how it went, the file written and its rows.
	LastRun     time.Time `json:"lastRun,omitzero"`
	LastOutcome string    `json:"lastOutcome,omitempty"`
	LastFile    string    `json:"lastFile,omitempty"`
	// LastEmailed says whom the last run's file was emailed to, or why not.
	LastEmailed string `json:"lastEmailed,omitempty"`
	LastRows    int64  `json:"lastRows,omitempty"`
	// LastQueryID is the warehouse query the last run read, to find it in
	// the warehouse's history.
	LastQueryID string `json:"lastQueryId,omitempty"`
	// Runs are the latest runs, newest first, at most maximumScheduleRuns,
	// so Query history can list scheduled reads beside the session's own.
	Runs []scheduleRunRecord `json:"runs,omitempty"`
	// Waiting says why a due run has not happened yet, such as the connection
	// not being open; Checked is when that was last looked at.
	Waiting string    `json:"waiting,omitempty"`
	Checked time.Time `json:"checked,omitzero"`
	// NoticeTo is where a hosted deployment tells the owner that it waits, or
	// will; Notice says what it last told them and NoticeAt when. Seen is when
	// the owner last came and Warned when they were told they had not.
	NoticeTo string    `json:"noticeTo,omitempty"`
	Notice   string    `json:"notice,omitempty"`
	NoticeAt time.Time `json:"noticeAt,omitzero"`
	Seen     time.Time `json:"seen,omitzero"`
	Warned   time.Time `json:"warned,omitzero"`
	// AccessUntil is when a hosted deployment stops reading as the owner if
	// they do not come again. It is worked out when listed; it is not stored.
	AccessUntil time.Time `json:"accessUntil,omitzero"`
	// Next is worked out when the schedule is listed; it is not stored.
	Next time.Time `json:"next,omitzero"`
	// Restricted says, for each part that uses a restricted column, which and
	// how. It is worked out when the schedule is listed; it is not stored.
	Restricted []scheduleRestricted `json:"restricted,omitempty"`
	// AutoName says that the name is the one suggested, which nobody typed: it
	// follows what the schedule sends.
	AutoName bool `json:"autoName,omitempty"`
	// omitted names the sheets a restriction holds back, for a run (sending).
	omitted []string
}

// scheduleSheet is one more sheet of a scheduled Excel pack: its name and
// the export it holds.
type scheduleSheet struct {
	Name    string        `json:"name"`
	Request exportRequest `json:"request"`
	scheduleOrigin
}

// scheduleOrigin is where an export was scheduled from, as the browser
// names it: its worksheet and a fingerprint of the view or pivot as it was
// then. Both are opaque here. With them the browser can say that the sheet
// has changed since, so runs still send the older version, and offer to
// update it. A schedule made before they were kept has neither.
type scheduleOrigin struct {
	Origin      string `json:"origin,omitempty"`
	Fingerprint string `json:"fingerprint,omitempty"`
	// View is the saved view it was made from, when one was showing.
	View *scheduleView `json:"view,omitempty"`
	// LeftOut is what a restriction took out of it since.
	LeftOut *scheduleLeftOut `json:"leftOut,omitempty"`
}

var originToken = regexp.MustCompile(`^[A-Za-z0-9_:.-]{1,128}$`)

// cleanOrigin keeps an origin only if both parts are short plain tokens.
func cleanOrigin(origin scheduleOrigin) scheduleOrigin {
	if !originToken.MatchString(origin.Origin) || !originToken.MatchString(origin.Fingerprint) {
		return scheduleOrigin{}
	}
	return scheduleOrigin{Origin: origin.Origin, Fingerprint: origin.Fingerprint, View: cleanView(origin.View)}
}

// automaticTabName matches a worksheet tab the app named on its own
// (Worksheet 2, Pivot, Pivot (3)), which says nothing to a file's reader.
var automaticTabName = regexp.MustCompile(`(?i)^(worksheet|sheet|pivot)( ?\d+| \(\d+\))?$`)

// sheetNames are the names of a schedule's data sheets, in order, made safe
// and unique. In a pack each is its own sheet's name, as the schedule's card
// lists them. A file of one sheet whose tab kept the name the app gave it says
// the schedule's instead: "Weekly revenue by region", not "Pivot (2)". So does
// a schedule saved before its sheet's name was kept.
func (schedule exportSchedule) sheetNames() []string {
	first := strings.TrimSpace(schedule.Sheet)
	if first == "" || (len(schedule.Sheets) == 0 && automaticTabName.MatchString(first)) {
		first = firstNonEmpty(schedule.Name, first)
	}
	names := []string{first}
	for _, sheet := range schedule.Sheets {
		names = append(names, sheet.Name)
	}
	return xlsxSheetNames(names)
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
	schedule.Name = model.PlainName(schedule.Name)
	if schedule.Name == "" {
		return errors.New("name the scheduled export")
	}
	if utf8.RuneCountInString(schedule.Name) > maximumScheduleNameSize {
		return fmt.Errorf("a scheduled export's name may be at most %d characters", maximumScheduleNameSize)
	}
	if !slices.Contains([]string{"day", "weekday", "week", "month"}, schedule.Every) {
		return errors.New("choose every day, every weekday, every week or every month")
	}
	if schedule.Every == "week" && (schedule.Weekday < 0 || schedule.Weekday > 6) {
		return errors.New("choose the day of the week")
	}
	if schedule.Every == "month" && schedule.MonthDay != lastDayOfMonth && (schedule.MonthDay < 1 || schedule.MonthDay > 31) {
		return errors.New("choose the day of the month, 1 to 31 or the last day")
	}
	if schedule.Every != "week" {
		schedule.Weekday = 0
	}
	if schedule.Every != "month" {
		schedule.MonthDay = 0
	}
	if _, _, ok := scheduleTime(schedule.At); !ok {
		return errors.New("give the time as hours and minutes, such as 07:30")
	}
	return nil
}

// lastDayOfMonth is a monthly schedule's MonthDay for the month's last day.
const lastDayOfMonth = -1

// runsOn says whether a schedule runs on a day. A monthly schedule on a day
// the month lacks, such as the 31st, runs on its last day, as a calendar's
// monthly reminder does.
func runsOn(schedule exportSchedule, day time.Time) bool {
	switch schedule.Every {
	case "weekday":
		return day.Weekday() >= time.Monday && day.Weekday() <= time.Friday
	case "week":
		return day.Weekday() == time.Weekday(schedule.Weekday)
	case "month":
		last := time.Date(day.Year(), day.Month()+1, 0, 0, 0, 0, 0, day.Location()).Day()
		want := schedule.MonthDay
		if want == lastDayOfMonth || want > last {
			want = last
		}
		return day.Day() == want
	default:
		return true
	}
}

// nextRun is the first time after `after` that the schedule is due (none while
// it is paused, or a restriction holds all of it back), in the
// location of `after`. A daylight-saving change that skips the time runs it at
// the hour the clock jumps to, as time.Date normalizes it.
func nextRun(schedule exportSchedule, after time.Time) time.Time {
	hour, minute, ok := scheduleTime(schedule.At)
	if !ok || schedule.Paused || schedule.heldBack() {
		return time.Time{}
	}
	if zone := schedule.zone(); zone != nil {
		after = after.In(zone)
	}
	day := after
	// A month and a day: the longest wait, from just after a run on the 31st.
	for range 33 {
		candidate := time.Date(day.Year(), day.Month(), day.Day(), hour, minute, 0, 0, after.Location())
		if candidate.After(after) && runsOn(schedule, candidate) {
			return candidate
		}
		day = day.AddDate(0, 0, 1)
	}
	return time.Time{}
}

// timedFrom is the moment a schedule's next run is counted from: the latest
// of its making, its last run and the last change of its time.
func timedFrom(schedule exportSchedule) time.Time {
	from := schedule.Created
	for _, moment := range []time.Time{schedule.LastRun, schedule.Retimed} {
		if moment.After(from) {
			from = moment
		}
	}
	return from
}

// dueSince is when a schedule last became due on or before now, if it has not
// run since: a run missed while Gridline was closed happens once when it next
// runs, as a calendar reminder does, not once for each missed day.
func dueSince(schedule exportSchedule, now time.Time) (time.Time, bool) {
	next := nextRun(schedule, timedFrom(schedule).In(now.Location()))
	if next.IsZero() || next.After(now) {
		return time.Time{}, false
	}
	return next, true
}

// scheduleStore keeps the schedules in a file beside the saved connections,
// or in memory when path is "". It is a process-local adapter: a shared
// deployment would keep schedules in its own repository.
// endedSchedule is a deleted schedule's runs, kept so Query history still
// lists the reads it made and the files it wrote. At most
// maximumEndedSchedules are kept, the latest deleted first.
type endedSchedule struct {
	Name       string              `json:"name"`
	Request    exportRequest       `json:"request"`
	Connection string              `json:"connection,omitempty"`
	Deleted    time.Time           `json:"deleted"`
	Runs       []scheduleRunRecord `json:"runs"`
}

const maximumEndedSchedules = 20

type scheduleStore struct {
	mu        sync.Mutex
	path      string
	folder    string
	schedules []exportSchedule
	ended     []endedSchedule
	logger    *slog.Logger
	running   map[string]bool
	stop      chan struct{}
	stopped   sync.Once
	now       func() time.Time
	// persist, when set, saves the schedules in place of the file: a hosted
	// deployment's table (schedule_hosted.go).
	persist func([]exportSchedule) error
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
	if data, err := os.ReadFile(store.endedPath()); err == nil {
		if err := json.Unmarshal(data, &store.ended); err != nil {
			logger.Warn("deleted schedules' runs could not be read; starting with none", "error", err)
			store.ended = nil
		}
		// An earlier version kept their whole requests, filter values included.
		for index := range store.ended {
			store.ended[index].Request = endedRequest(store.ended[index].Request)
		}
		if len(store.ended) > 0 {
			if err := store.saveEndedLocked(); err != nil {
				logger.Warn("deleted schedules' runs could not be saved", "error", err)
			}
		}
	}
	return store
}

// endedRequest is what is kept of a deleted schedule's export: the table it
// read. Its filters, whose values may be a restricted column's, are not.
func endedRequest(request exportRequest) exportRequest {
	if request.Report != nil {
		report := &sheetReport{Sheet: request.Report.Sheet}
		for _, table := range request.Report.Tables {
			report.Tables = append(report.Tables, reportTable{Sheet: table.Sheet, Source: table.Source})
		}
		return exportRequest{Format: request.Format, Report: report}
	}
	if request.Pivot != nil {
		return exportRequest{Format: request.Format, Pivot: &model.PivotSpec{Source: request.Pivot.Source}}
	}
	return exportRequest{Format: request.Format, QuerySpec: model.QuerySpec{Source: request.Source}}
}

// endedPath is the file beside the schedules that keeps deleted schedules'
// runs.
func (store *scheduleStore) endedPath() string {
	return filepath.Join(filepath.Dir(store.path), "schedule-history.json")
}

// endedRuns are deleted schedules' runs, the latest deleted first.
func (store *scheduleStore) endedRuns() []endedSchedule {
	store.mu.Lock()
	defer store.mu.Unlock()
	return slices.Clone(store.ended)
}

// saveLocked writes the schedules, replacing the file only once the new one
// is whole.
func (store *scheduleStore) saveLocked() error {
	if store.persist != nil {
		return store.persist(store.schedules)
	}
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
			schedule.Next = nextRun(schedule, timedFrom(schedule).In(now.Location()))
		}
		schedule.Restricted = restrictedParts(schedule)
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
	// Its runs stay in Query history; a schedule that never ran leaves none.
	if len(removed.Runs) > 0 {
		store.ended = append([]endedSchedule{{Name: removed.Name, Request: endedRequest(removed.Request), Connection: removed.Connection, Deleted: store.now(), Runs: removed.Runs}}, store.ended...)
		if len(store.ended) > maximumEndedSchedules {
			store.ended = store.ended[:maximumEndedSchedules]
		}
		if err := store.saveEndedLocked(); err != nil {
			store.logger.Warn("deleted schedule's runs could not be kept", "error", err)
		}
	}
	return true, nil
}

func (store *scheduleStore) saveEndedLocked() error {
	if store.path == "" {
		return nil
	}
	data, err := json.MarshalIndent(store.ended, "", "  ")
	if err != nil {
		return err
	}
	temp := store.endedPath() + ".tmp"
	if err := os.WriteFile(temp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(temp, store.endedPath())
}

var (
	errScheduleGone    = errors.New("that scheduled export no longer exists")
	errNotAPack        = errors.New("only an Excel (.xlsx) scheduled export can hold more sheets; schedule this view on its own, or as Excel")
	errPackFull        = fmt.Errorf("a scheduled Excel file can hold at most %d sheets", maximumPackSheets)
	errNoSuchPackSheet = errors.New("that sheet is no longer in the scheduled export")
)

// addSheet adds a sheet to an Excel schedule, making it a pack.
func (store *scheduleStore) addSheet(id string, sheet scheduleSheet) (exportSchedule, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	index := slices.IndexFunc(store.schedules, func(schedule exportSchedule) bool { return schedule.ID == id })
	if index < 0 {
		return exportSchedule{}, errScheduleGone
	}
	schedule := &store.schedules[index]
	if schedule.Request.Format != "xlsx" {
		return exportSchedule{}, errNotAPack
	}
	if len(schedule.Sheets)+1 >= maximumPackSheets {
		return exportSchedule{}, errPackFull
	}
	sheet.Name = model.PlainName(sheet.Name)
	schedule.Sheets = append(schedule.Sheets, sheet)
	if err := store.saveLocked(); err != nil {
		schedule.Sheets = schedule.Sheets[:len(schedule.Sheets)-1]
		return exportSchedule{}, err
	}
	return *schedule, nil
}

// removeSheet takes an added sheet out of a pack; the first sheet is the
// schedule itself, removed by deleting the schedule.
func (store *scheduleStore) removeSheet(id string, sheet int) (exportSchedule, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	index := slices.IndexFunc(store.schedules, func(schedule exportSchedule) bool { return schedule.ID == id })
	if index < 0 {
		return exportSchedule{}, errScheduleGone
	}
	schedule := &store.schedules[index]
	if sheet < 0 || sheet >= len(schedule.Sheets) {
		return exportSchedule{}, errNoSuchPackSheet
	}
	removed := schedule.Sheets[sheet]
	schedule.Sheets = slices.Delete(schedule.Sheets, sheet, sheet+1)
	if err := store.saveLocked(); err != nil {
		schedule.Sheets = slices.Insert(schedule.Sheets, sheet, removed)
		return exportSchedule{}, err
	}
	return *schedule, nil
}

// replaceRequest changes the export of one part (schedule_parts.go); where the
// part came from stays.
func (store *scheduleStore) replaceRequest(id string, change scheduleChange) (exportSchedule, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	index := slices.IndexFunc(store.schedules, func(schedule exportSchedule) bool { return schedule.ID == id })
	if index < 0 {
		return exportSchedule{}, errScheduleGone
	}
	schedule := &store.schedules[index]
	before := *schedule
	schedule.Sheets = slices.Clone(schedule.Sheets)
	if change.Sheet == nil {
		schedule.Request, schedule.scheduleOrigin = changedPart(schedule.Request, schedule.scheduleOrigin, change)
		// A name nobody typed says what is sent now.
		named := *schedule
		if named.Name = change.Name; schedule.AutoName && change.LeftOut == nil && change.PutBack == nil && validateSchedule(&named) == nil {
			schedule.Name = named.Name
		}
	} else {
		if *change.Sheet < 0 || *change.Sheet >= len(schedule.Sheets) {
			return exportSchedule{}, errNoSuchPackSheet
		}
		sheet := &schedule.Sheets[*change.Sheet]
		sheet.Request, sheet.scheduleOrigin = changedPart(sheet.Request, sheet.scheduleOrigin, change)
	}
	if err := store.saveLocked(); err != nil {
		*schedule = before
		return exportSchedule{}, err
	}
	return *schedule, nil
}

// retime changes a schedule's name and when it runs; what it exports, whom it
// emails and its runs stay.
func (store *scheduleStore) retime(id string, wanted exportSchedule, noticeTo *string) (exportSchedule, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	index := slices.IndexFunc(store.schedules, func(schedule exportSchedule) bool { return schedule.ID == id })
	if index < 0 {
		return exportSchedule{}, errScheduleGone
	}
	schedule := &store.schedules[index]
	before := *schedule
	schedule.Name, schedule.AutoName = wanted.Name, schedule.AutoName && wanted.AutoName
	if noticeTo != nil {
		schedule.NoticeTo = *noticeTo
	}
	if schedule.Every != wanted.Every || schedule.Weekday != wanted.Weekday || schedule.MonthDay != wanted.MonthDay || schedule.At != wanted.At {
		schedule.Every, schedule.Weekday, schedule.MonthDay, schedule.At = wanted.Every, wanted.Weekday, wanted.MonthDay, wanted.At
		// A run that was waiting was due at the old time.
		schedule.Retimed, schedule.Waiting = store.now(), ""
	}
	if err := store.saveLocked(); err != nil {
		*schedule = before
		return exportSchedule{}, err
	}
	return *schedule, nil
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

// busy says whether a run is under way.
func (store *scheduleStore) busy() bool {
	store.mu.Lock()
	defer store.mu.Unlock()
	return len(store.running) > 0
}

// finish records how a run went and ends it.
// scheduleRun is how a run of a schedule ended.
type scheduleRun struct {
	Outcome string
	File    string
	Rows    int64
	QueryID string
	Emailed string
	// RecordFile says where the file came from, beside a file of a type that
	// cannot hold its own record.
	RecordFile string
	// RunNow says someone pressed Run now, rather than the schedule's time
	// coming round.
	RunNow bool
	// Columns names the fields the file was written with, as the grid names
	// them, so a run's log shows what each run sent.
	Columns []string
	// FilteredBy names the columns a file of one sheet was filtered by, and
	// Sheets says what each sheet of a pack held.
	FilteredBy []string
	Sheets     []scheduleRunSheet
	// Kept says which rows a pivot's Top N or value filter kept.
	Kept string
	// RowEnds are where the data of the sheets of rows ends.
	RowEnds []model.DataEnd
	// Headlines are the laid-out pivots written, whose grand totals and
	// latest period go in the message's text; not kept in the run log.
	Headlines []sheetHeadline
	// Report is a report sheet's run, worked out; not kept in the run log.
	Report *reportResult
	// Restricted says, sheet by sheet, which restricted columns the file uses
	// and which it left out, for the message; not kept in the run log.
	Restricted []sheetRestricted
	// Omitted names the sheets a restriction held back, for the message.
	Omitted []string
	// Dates says, of a run without rows, whether its dates hold any data, and
	// of one that leaves partial periods out, whether none is loaded in full.
	Dates emptyDates
}

// scheduleRunSheet is one sheet of a pack in a run's log: its columns, and
// those it was filtered by, named as the grid names them.
type scheduleRunSheet struct {
	Name       string   `json:"name"`
	Columns    []string `json:"columns,omitempty"`
	FilteredBy []string `json:"filteredBy,omitempty"`
	Kept       string   `json:"kept,omitempty"`
}

// scheduleRunRecord is one run in a schedule's run log.
type scheduleRunRecord struct {
	At         time.Time `json:"at"`
	DurationMs int64     `json:"durationMs"`
	Outcome    string    `json:"outcome"`
	File       string    `json:"file,omitempty"`
	Rows       int64     `json:"rows"`
	QueryID    string    `json:"queryId,omitempty"`
	Emailed    string    `json:"emailed,omitempty"`
	RunNow     bool      `json:"runNow,omitempty"`
	Columns    []string  `json:"columns,omitempty"`
	FilteredBy []string  `json:"filteredBy,omitempty"`
	// Kept says which rows a pivot's Top N or value filter kept.
	Kept string `json:"kept,omitempty"`
	// Sheets are a pack's, whose Columns above are those of them all.
	Sheets []scheduleRunSheet `json:"sheets,omitempty"`
}

func (store *scheduleStore) finish(id string, at time.Time, duration time.Duration, run scheduleRun) {
	store.update(id, func(schedule *exportSchedule) {
		// The rows a run is listed with are its data rows, as its email counts
		// them: a pivot's total lines are not rows of data.
		rows := dataRowsOf(run)
		schedule.LastRun, schedule.LastOutcome, schedule.LastFile, schedule.LastRows, schedule.LastQueryID, schedule.LastEmailed = at, run.Outcome, run.File, rows, run.QueryID, run.Emailed
		record := scheduleRunRecord{At: at, DurationMs: max(duration.Milliseconds(), 0), Outcome: run.Outcome, File: run.File, Rows: rows, QueryID: run.QueryID, Emailed: run.Emailed, RunNow: run.RunNow, Columns: run.Columns, FilteredBy: run.FilteredBy, Kept: run.Kept, Sheets: run.Sheets}
		schedule.Runs = append([]scheduleRunRecord{record}, schedule.Runs[:min(len(schedule.Runs), maximumScheduleRuns-1)]...)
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

// Close stops the runner and waits for a run under way to be written down, so
// that nothing writes to the folder after it returns.
func (store *scheduleStore) Close() {
	store.stopped.Do(func() { close(store.stop) })
	for deadline := time.Now().Add(scheduleCloseWait); store.busy() && time.Now().Before(deadline); {
		time.Sleep(10 * time.Millisecond)
	}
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
				app.runSchedule(schedule, false)
			}
			select {
			case <-store.stop:
				return
			case <-ticker.C:
			}
		}
	}()
}

// placing keeps two runs that finish at once from choosing the same free name.
var placing sync.Mutex

// placeRunFile moves a finished run's file to its name in the folder, and
// returns the name it got. A run in the same minute as another (the 07:00 run
// and a Run now) would have the same name and replace that file, so it takes
// the next free one, as a file manager does: "Pack 2026-12-28 0700 (2).xlsx".
func placeRunFile(folder, temp, name string) (string, error) {
	placing.Lock()
	defer placing.Unlock()
	extension := filepath.Ext(name)
	base := strings.TrimSuffix(name, extension)
	for n := 1; n <= 1000; n++ {
		candidate := name
		if n > 1 {
			candidate = fmt.Sprintf("%s (%d)%s", base, n, extension)
		}
		target := filepath.Join(folder, candidate)
		if _, err := os.Lstat(target); err == nil {
			continue
		} else if !errors.Is(err, fs.ErrNotExist) {
			return name, err
		}
		return candidate, os.Rename(temp, target)
	}
	return name, fmt.Errorf("no free name for %s", name)
}

// scheduleFileName is the file a run writes: the schedule's name and the
// local date and time it ran, so each run keeps its own file.
func scheduleFileName(name string, format exportFormat, at time.Time) string {
	base := strings.TrimSuffix(exportFileName(name, format), format.Extension)
	return base + " " + at.Format("2006-01-02 1504") + format.Extension
}

// runSchedule writes one scheduled export to the folder and records the
// outcome. It is the export download's path with a file in place of the
// browser: the same provider, limits, record and formats. runNow says it was
// started from Run now, not by its time.
func (app application) runSchedule(schedule exportSchedule, runNow bool) {
	store := app.schedules
	if schedule.heldBack() || !store.begin(schedule.ID) {
		return
	}
	schedule = schedule.sending()
	started := store.now()
	if current := app.scheduleConnection(); current != schedule.Connection {
		store.wait(schedule.ID, started, "Waiting for Gridline to connect to "+schedule.Connection+app.unattended.whyWaiting(schedule.Connection))
		return
	}
	var run scheduleRun
	if !app.survives(schedule.ID, func() { run = app.writeScheduledExport(schedule, started, runNow) }) {
		run = scheduleRun{Outcome: "Failed: Gridline hit a problem while writing it; File › Download support bundle has the details"}
	}
	run.Omitted = schedule.omitted
	run.Outcome, run.RunNow = app.hostedWords(run.Outcome), runNow
	if !app.survives(schedule.ID, func() {
		emails := run.File != "" && len(schedule.EmailTo) > 0
		if emails && dataRowsOf(run) == 0 {
			partly, cut := run.Dates.Partly, run.Dates.Cut
			run.Dates = app.emptyRunDates(schedule, run, started)
			run.Dates.Partly, run.Dates.Cut = partly, cut
		}
		switch {
		case run.File == "" && len(schedule.EmailTo) > 0:
			run.Emailed = app.emailFailedRun(schedule, run, started)
		case !emails:
		case schedule.OnlyWithRows && dataRowsOf(run) == 0 && run.Dates.warning() == "":
			run.Emailed = "Not emailed: no rows this time, as asked"
		default:
			run.Emailed = app.emailScheduledFile(schedule, run, started)
		}
	}) {
		run.Emailed = "Not known: Gridline hit a problem while emailing, so the email may not have arrived"
	}
	run.Emailed = app.hostedWords(run.Emailed)
	store.finish(schedule.ID, started, store.now().Sub(started), run)
	app.logger.Info("scheduled export", "schedule", schedule.ID, "source", scheduleSource(schedule), "outcome", run.Outcome, "rows", run.Rows, "queryId", run.QueryID, "duration", time.Since(started))
}

// survives does one part of a background run, and says whether it got through:
// a fault in it fails that run, not the program. The log has where it was, and
// never the value panicked with, which could hold data or a secret.
func (app application) survives(id string, work func()) (finished bool) {
	defer func() {
		if fault := recover(); fault != nil {
			app.logger.Error("scheduled run panicked", "schedule", id, "panic", faultText(fault), "stack", string(debug.Stack()))
		}
	}()
	work()
	return true
}

// faultText is what may be logged of a panic: a runtime error's own words,
// which name types and indexes, else only the kind of value.
func faultText(fault any) string {
	if err, ok := fault.(runtime.Error); ok {
		return err.Error()
	}
	return fmt.Sprintf("%T", fault)
}

// dataRowsOf is how many data rows a run's file holds: a pivot's innermost
// lines, not its totals, and a table's rows; a pack's, sheet by sheet.
func dataRowsOf(run scheduleRun) int64 {
	if len(run.Headlines) == 0 {
		return run.Rows
	}
	var rows int64
	for _, headline := range run.Headlines {
		rows += headlineDataRows(run, headline)
	}
	return rows
}

// headlineDataRows is how many data rows one sheet of a run wrote. A
// laid-out pivot counts its data lines, without its totals. Rows read
// straight into a file (the demo hands them over as a slice too) have no
// total lines, and are counted as written.
func headlineDataRows(run scheduleRun, headline sheetHeadline) int64 {
	switch {
	case headline.laid != nil && (headline.laid.DataRows > 0 || totalLines(headline.laid) > 0):
		return headline.laid.DataRows
	case len(run.Headlines) == 1:
		return run.Rows
	default:
		return headline.rows
	}
}

// scheduleConnection names the main connection that is open: the demo, or a
// Snowflake account and user. A schedule runs only on the one it was made on.
// scheduleOwner is who a new schedule is recorded as made by.
func (app application) scheduleOwner(r *http.Request) string {
	if who := principalFrom(r.Context()); who.ID != localPrincipalID {
		return who.ID
	}
	if app.connections == nil {
		return ""
	}
	if info := app.connections.Info(); info.State == "connected" {
		return info.User
	}
	return ""
}

func (app application) scheduleConnection() string {
	if app.runAs != "" {
		return app.runAs
	}
	if app.connections == nil {
		return ""
	}
	info := app.connections.Info()
	if info.State != "connected" {
		return "demo data"
	}
	return connectionName(info.Account, info.User)
}

func scheduleSource(schedule exportSchedule) string {
	return requestSource(schedule.Request)
}

func requestSource(request exportRequest) string {
	if request.Report != nil {
		// A report reads several tables; this is its first.
		sources := request.Report.sources()
		if len(sources) == 0 {
			return ""
		}
		return sources[0]
	}
	if request.Pivot != nil {
		return request.Pivot.Source
	}
	return request.Source
}

// sourcesText names every table an export reads, for its message: a pivot's
// own, and the one it is compared with.
func sourcesText(request exportRequest) string {
	if request.Report != nil {
		return strings.Join(request.Report.sources(), ", ")
	}
	source := requestSource(request)
	if request.Pivot != nil && request.PivotOptions.Compare != nil {
		return source + " compared with " + request.PivotOptions.Compare.Source
	}
	return source
}

// writeScheduledExport runs the export into a temporary file in the folder and
// gives it its name once it is whole, so a half-written file is never left
// looking complete. It returns a short outcome for the list.
// scheduleRunner names who wrote a schedule's file, for its record: the
// schedule at its time, or someone pressing Run now.
func (app application) scheduleRunner(schedule exportSchedule, runNow bool) string {
	how := "scheduled export: " + schedule.Name
	if runNow {
		how = "Run now of scheduled export: " + schedule.Name
	}
	// A hosted one runs as the person who made it, whoever's server it is.
	if person := principalFrom(app.runContext()).ID; app.hosted != nil && person != "" {
		return person + " (" + how + ")"
	}
	return how
}

func (app application) writeScheduledExport(schedule exportSchedule, started time.Time, runNow bool) scheduleRun {
	if len(schedule.Sheets) > 0 {
		return app.writeScheduledPack(schedule, started, runNow)
	}
	if schedule.Request.Report != nil {
		return app.writeScheduledReport(schedule, started, runNow)
	}
	format, ok := exportFormats[schedule.Request.Format]
	if !ok {
		return scheduleRun{Outcome: "Failed: the file type is no longer offered"}
	}
	ctx := app.runContext()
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
	spec, err := scheduledSpec(schedule.Request)
	if err != nil {
		return scheduleRun{Outcome: "Failed: " + err.Error()}
	}
	ticket := model.ExportTicket{Spec: spec, Pivot: schedule.Request.Pivot, MeasureNames: schedule.Request.MeasureNames, PivotOptions: schedule.Request.PivotOptions, RowLimit: app.exports.limitFor(format), Format: format.Name,
		NotesLeftOut: leftOutCount(schedule.Request.NotesLeftOut), TypedLeftOut: leftOutCount(schedule.Request.TypedLeftOut), HiddenColumns: restrictedKeys(schedule.Request.HiddenColumns), RestrictedLeftOut: leftOutCount(schedule.Request.RestrictedLeftOut), RestrictedColumns: restrictedKeys(schedule.Request.RestrictedColumns), RestrictedCompared: restrictedKeys(schedule.Request.RestrictedCompared), TakenOut: schedule.Request.TakenOut, ComparedLeftOut: schedule.Request.ComparedLeftOut.Clean(), Rules: exportRules(schedule.Request, spec.Columns)}
	ticket.NoWhole = &model.WholePeriods{}
	ticket = app.withRecordContext(ctx, provider, ticket)
	ticket.DataEnd = app.rowsDataEnd(ctx, provider, ticket)
	if wantsPartialColumn(format.Name) {
		ticket.TextPartial = &model.WholePeriods{}
	}
	stream, notes, err := app.openExportStream(ctx, provider, ticket, format.Name)
	if err != nil {
		app.logger.Error("scheduled export could not start", "schedule", schedule.ID, "error", err)
		if problem := warehouseProblem(err); problem != "" {
			return scheduleRun{Outcome: "Failed: " + problem}
		}
		return scheduleRun{Outcome: "Failed: the export could not start; File › Download support bundle has the details"}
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
	format = withPartialColumn(format, ticket, stream, notes)
	version := app.versionText()
	look := sheetLookOf(ticket, stream)
	recordLines := append(append(append(exportRecordLines(ticket, app.scheduleRunner(schedule, runNow), version, format, started), omittedLines(schedule.omitted)...), notes...), look.lines(format.Name)...)
	told := app.toldOfPivot(ctx, provider, ticket, stream)
	if told != stream {
		// What an Excel file's record says of the data is said of this one too.
		recordLines = append(recordLines, dataAgeLines(told, started)...)
		if text := periodGapsOf(told); text != "" {
			recordLines = append(recordLines, [2]string{periodGapsItem, strings.TrimPrefix(text, "no rows ")})
		}
	}
	open := format.Open
	if format.Name == "xlsx" {
		open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
			return newXLSXSinkWithRecord(w, schedule.sheetNames()[0], columns, nil, true)
		}
	}
	holdsRecord := false
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		sink, err := open(w, columns)
		if recorded, ok := sink.(recordedSink); ok && err == nil {
			holdsRecord = true
			recorded.setRecord(func(rows int64) [][2]string {
				return finishRecord(ticket, recordLines, stream, rows, ticket.Compute, started)
			})
		}
		return sink, err
	}
	rows, truncated, err := writeExport(ctx, temp, stream, withLook(format, look), func() {})
	closeErr := temp.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		app.logger.Error("scheduled export stopped", "schedule", schedule.ID, "error", err)
		return scheduleRun{Outcome: "Failed: the export stopped part way; File › Download support bundle has the details", Rows: rows, QueryID: stream.QueryID()}
	}
	if name, err = placeRunFile(app.schedules.folder, temp.Name(), name); err != nil {
		app.logger.Error("scheduled export rename", "error", err)
		return scheduleRun{Outcome: "Failed: the file could not be named", Rows: rows, QueryID: stream.QueryID()}
	}
	keep = true
	recordFile := ""
	if !holdsRecord {
		recordFile = app.writeRunRecord(name, finishRecord(ticket, recordLines, stream, rows, ticket.Compute, started))
	}
	headlines := []sheetHeadline{{filtered: narrowedLines(ticket, notes, told), look: look}}
	if laid, ok := stream.(*model.SliceExportStream); ok {
		headlines[0].laid = laid
		look.colourKept(laid)
	} else if laid, ok := told.(*model.SliceExportStream); ok {
		headlines[0].told = laid
	}
	var rowEnds []model.DataEnd
	if ticket.Pivot == nil && ticket.DataEnd != nil {
		rowEnds = []model.DataEnd{*ticket.DataEnd}
	}
	restricted := []sheetRestricted{sheetRestrictedOf(ticket, "")}
	restricted[0].StillOut = stillOut(schedule.LeftOut, ticket)
	partly, cut := partlyLoaded(ticket, started)
	if truncated {
		// The rows written, not the configured limit: a provider may stop
		// sooner (the demo writes at most a few thousand).
		return scheduleRun{Outcome: fmt.Sprintf("Written, cut short at the row limit (%s rows)", groupDigits(rows)) + partlyOutcome(partly, cut), File: name, RecordFile: recordFile, Rows: rows, QueryID: stream.QueryID(), Dates: emptyDates{Partly: partly, Cut: cut}, RowEnds: rowEnds, Headlines: headlines, Columns: sentColumns(ticket), FilteredBy: filterColumns(ticket), Kept: rowsKeptText(ticket, stream), Restricted: restricted}
	}
	return scheduleRun{Outcome: "Written" + partlyOutcome(partly, cut), File: name, RecordFile: recordFile, Rows: rows, QueryID: stream.QueryID(), Dates: emptyDates{Partly: partly, Cut: cut}, RowEnds: rowEnds, Headlines: headlines, Columns: sentColumns(ticket), FilteredBy: filterColumns(ticket), Kept: rowsKeptText(ticket, stream), Restricted: restricted}
}

// toldOfPivot is what a run says of its pivot's data: how old it is, which
// months have no rows, and its headline figures. A file of one line per cell
// (CSV) does not work these out, so the pivot is laid out as an Excel file
// has it, only to be read; the file's own stream stands where that cannot be.
func (app application) toldOfPivot(ctx context.Context, provider any, ticket model.ExportTicket, stream model.ExportStream) model.ExportStream {
	if _, laid := stream.(*model.SliceExportStream); laid || ticket.Pivot == nil {
		return stream
	}
	ticket.Format, ticket.NoWhole = "xlsx", &model.WholePeriods{}
	ticket.RowLimit = app.exports.limitFor(exportFormats["xlsx"])
	other, _, err := app.openExportStream(ctx, provider, ticket, "xlsx")
	if err != nil {
		app.logger.Warn("scheduled export says nothing of its data's age", "error", err)
		return stream
	}
	if _, laid := other.(*model.SliceExportStream); !laid {
		_ = other.Close()
		return stream
	}
	return other
}

// writeRunRecord writes a run's record as a text file beside its file, and
// returns its name; "" when it could not be, which leaves the run's file good.
func (app application) writeRunRecord(fileName string, lines [][2]string) string {
	temp, err := os.CreateTemp(app.schedules.folder, ".gridline-*.txt")
	if err == nil {
		_, err = temp.WriteString(recordNote(fileName, lines))
		err = errors.Join(err, temp.Close())
	}
	name := ""
	if err == nil {
		name, err = placeRunFile(app.schedules.folder, temp.Name(), recordFileName(fileName))
	}
	if err != nil {
		app.logger.Error("scheduled export record", "error", err)
		if temp != nil {
			_ = os.Remove(temp.Name())
		}
		return ""
	}
	return name
}

// writeScheduledPack writes an Excel pack: each export streamed into its own
// sheet in turn, on one connection, then a Provenance sheet describing every
// sheet. Like a one-sheet run it is written to a temporary file and named only
// once whole, and a sheet that fails fails the run.
func (app application) writeScheduledPack(schedule exportSchedule, started time.Time, runNow bool) scheduleRun {
	ctx := app.runContext()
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
	if err := os.MkdirAll(app.schedules.folder, 0o700); err != nil {
		app.logger.Error("scheduled export folder", "error", err)
		return scheduleRun{Outcome: "Failed: the export folder could not be made"}
	}
	format := exportFormats["xlsx"]
	temp, err := os.CreateTemp(app.schedules.folder, ".gridline-*"+format.Extension)
	if err != nil {
		app.logger.Error("scheduled export file", "error", err)
		return scheduleRun{Outcome: "Failed: the file could not be written"}
	}
	keep := false
	defer func() {
		if !keep {
			_ = temp.Close()
			_ = os.Remove(temp.Name())
		}
	}()
	names := schedule.sheetNames()
	pack, err := newXLSXPack(temp, names)
	if err != nil {
		app.logger.Error("scheduled pack file", "error", err)
		return scheduleRun{Outcome: "Failed: the file could not be written"}
	}
	version := app.versionText()
	requests := []exportRequest{schedule.Request}
	for _, sheet := range schedule.Sheets {
		requests = append(requests, sheet.Request)
	}
	record := append(exportHeaderLines(app.scheduleRunner(schedule, runNow), version, format, started), omittedLines(schedule.omitted)...)
	var total int64
	var queries, short, columns, partly, cut []string
	var restricted []sheetRestricted
	var headlines []sheetHeadline
	var sheets []scheduleRunSheet
	var rowEnds []model.DataEnd
	for index, request := range requests {
		// Timed from before its queries: a laid-out pivot reads all it needs
		// while opening.
		sheetStarted := time.Now()
		spec, err := scheduledSpec(request)
		if err != nil {
			return scheduleRun{Outcome: fmt.Sprintf("Failed: sheet %s: %s", names[index], err), Rows: total}
		}
		ticket := model.ExportTicket{Spec: spec, Pivot: request.Pivot, MeasureNames: request.MeasureNames, PivotOptions: request.PivotOptions, RowLimit: app.exports.limitFor(format), Format: "xlsx",
			NotesLeftOut: leftOutCount(request.NotesLeftOut), TypedLeftOut: leftOutCount(request.TypedLeftOut), HiddenColumns: restrictedKeys(request.HiddenColumns), RestrictedLeftOut: leftOutCount(request.RestrictedLeftOut), RestrictedColumns: restrictedKeys(request.RestrictedColumns), RestrictedCompared: restrictedKeys(request.RestrictedCompared), TakenOut: request.TakenOut, ComparedLeftOut: request.ComparedLeftOut.Clean(), Rules: exportRules(request, spec.Columns)}
		ticket.NoWhole = &model.WholePeriods{}
		ticket = app.withRecordContext(ctx, provider, ticket)
		ticket.DataEnd = app.rowsDataEnd(ctx, provider, ticket)
		stream, notes, err := app.openExportStream(ctx, provider, ticket, "xlsx")
		if err != nil {
			app.logger.Error("scheduled pack sheet could not start", "schedule", schedule.ID, "sheet", index+1, "error", err)
			if problem := warehouseProblem(err); problem != "" {
				return scheduleRun{Outcome: fmt.Sprintf("Failed: sheet %s: %s", names[index], problem), Rows: total}
			}
			return scheduleRun{Outcome: fmt.Sprintf("Failed: sheet %s could not start; File › Download support bundle has the details", names[index]), Rows: total}
		}
		look := sheetLookOf(ticket, stream)
		rows, truncated, err := writeExport(ctx, io.Discard, stream, withLook(pack.format(), look), func() {})
		total += rows
		if id := stream.QueryID(); id != "" {
			queries = append(queries, id)
		}
		laid, _ := stream.(*model.SliceExportStream)
		look.colourKept(laid)
		if ticket.Pivot == nil && ticket.DataEnd != nil {
			rowEnds = append(rowEnds, *ticket.DataEnd)
		}
		columns = appendNew(columns, sentColumns(ticket))
		sheets = append(sheets, scheduleRunSheet{Name: names[index], Columns: sentColumns(ticket), FilteredBy: filterColumns(ticket), Kept: rowsKeptText(ticket, stream)})
		restricted = append(restricted, sheetRestrictedOf(ticket, names[index]))
		if parts := scheduleParts(schedule); index < len(parts) {
			restricted[index].StillOut = stillOut(parts[index].leftOut, ticket)
		}
		late, narrowed := partlyLoaded(ticket, started)
		partly, cut = appendNew(partly, late), appendNew(cut, narrowed)
		headlines = append(headlines, sheetHeadline{sheet: names[index], laid: laid, filtered: narrowedLines(ticket, notes, stream), rows: rows, source: sourcesText(request), look: look})
		record = append(record, [2]string{"Sheet", names[index]})
		record = append(record, finishRecord(ticket, append(append(exportSourceLines(ticket), notes...), look.lines("xlsx")...), stream, rows, ticket.Compute, sheetStarted)...)
		stream.Close()
		if err != nil {
			app.logger.Error("scheduled pack stopped", "schedule", schedule.ID, "sheet", index+1, "error", err)
			return scheduleRun{Outcome: fmt.Sprintf("Failed: sheet %s stopped part way; File › Download support bundle has the details", names[index]), Rows: total, QueryID: strings.Join(queries, ", ")}
		}
		if truncated {
			short = append(short, names[index])
		}
	}
	err = pack.finish(record)
	if closeErr := temp.Close(); err == nil {
		err = closeErr
	}
	run := scheduleRun{RowEnds: rowEnds, Rows: total, QueryID: strings.Join(queries, ", "), Dates: emptyDates{Partly: partly, Cut: cut}, Headlines: headlines, Columns: columns, Sheets: sheets, Restricted: restricted}
	if err != nil {
		app.logger.Error("scheduled pack could not be finished", "schedule", schedule.ID, "error", err)
		run.Outcome = "Failed: the file could not be written"
		return run
	}
	name := scheduleFileName(schedule.Name, format, started)
	if name, err = placeRunFile(app.schedules.folder, temp.Name(), name); err != nil {
		app.logger.Error("scheduled export rename", "error", err)
		run.Outcome = "Failed: the file could not be named"
		return run
	}
	keep = true
	run.File = name
	run.Outcome = fmt.Sprintf("Written, %d sheets", len(requests))
	if len(short) > 0 {
		run.Outcome += fmt.Sprintf("; %s cut short at the row limit", strings.Join(short, ", "))
	}
	run.Outcome += partlyOutcome(partly, cut)
	return run
}

type scheduleRequest struct {
	Name     string        `json:"name"`
	Every    string        `json:"every"`
	Weekday  int           `json:"weekday"`
	MonthDay int           `json:"monthDay"`
	At       string        `json:"at"`
	Export   exportRequest `json:"export"`
	// Sheet names the export's sheet should the schedule become a pack.
	Sheet string `json:"sheet"`
	// EmailTo are the people each run's file is emailed to.
	EmailTo      []string `json:"emailTo"`
	OnlyWithRows bool     `json:"onlyWithRows"`
	Intro        string   `json:"intro"`
	// Zone is the browser's time zone, such as "America/Chicago".
	Zone string `json:"zone"`
	// NoticeTo is where to tell the owner of a hosted schedule that it waits.
	NoticeTo string `json:"noticeTo"`
	// AutoName says the name is the one suggested.
	AutoName bool `json:"autoName"`
	// SeenPaused are the schedules a reviewer paused, by ID, that the person
	// was told this one repeats and goes on (asksAboutPaused).
	SeenPaused []string `json:"seenPaused"`
	scheduleOrigin
}

// scheduleSheetRequest adds a sheet to a scheduled Excel file.
type scheduleSheetRequest struct {
	Sheet  string        `json:"sheet"`
	Export exportRequest `json:"export"`
	// SeenPaused is as in scheduleRequest.
	SeenPaused []string `json:"seenPaused"`
	scheduleOrigin
}

// scheduleUpdateRequest puts what a sheet shows now in place of what was
// scheduled from it: the schedule itself when Sheet is nil, else that added
// sheet. The name, times and recipients stay.
type scheduleUpdateRequest struct {
	Sheet       *int          `json:"sheet"`
	Export      exportRequest `json:"export"`
	Fingerprint string        `json:"fingerprint"`
	// View is the saved view it shows, if any.
	View *scheduleView `json:"view"`
	// LeftOut is the column a restriction takes out with it, and Whole that the
	// whole sheet is held back; PutBack is one that comes back.
	LeftOut *leftOutColumn `json:"leftOut"`
	Whole   bool           `json:"whole"`
	PutBack *leftOutColumn `json:"putBack"`
	// Name is the name suggested for what it sends now, taken only while the
	// schedule has a suggested one.
	Name string `json:"name"`
}

type scheduleList struct {
	Schedules []exportSchedule `json:"schedules"`
	// Ended are deleted schedules' runs, for Query history.
	Ended  []endedSchedule `json:"ended"`
	Folder string          `json:"folder"`
	// Hosted says the server runs them and keeps no files, and Owner whose
	// they are and as whom they read.
	Hosted bool   `json:"hosted,omitempty"`
	Owner  string `json:"owner,omitempty"`
}

const schedulesOff = "scheduled exports run on your own computer, or where whoever runs Gridline has turned them on and each person signs in as themselves"

func (app application) schedulesUnavailable(w http.ResponseWriter) bool {
	if app.schedules == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": schedulesOff})
		return true
	}
	return false
}

func (app application) handleListSchedules(w http.ResponseWriter, r *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	list := scheduleList{Schedules: app.schedules.list(), Ended: app.schedules.endedRuns(), Folder: app.schedules.folder}
	if app.hosted != nil {
		list.Hosted, list.Owner = true, principalFrom(r.Context()).ID
		now := app.hosted.now()
		for index := range list.Schedules {
			schedule := &list.Schedules[index]
			if schedule.runs() {
				// This request is a visit.
				schedule.AccessUntil = now.Add(accessKeptFor)
			}
			schedule.NoticeTo = noticeAddress(*schedule, list.Owner)
			if now.Sub(schedule.NoticeAt) > accessKeptFor {
				schedule.Notice, schedule.NoticeAt = "", time.Time{}
			}
		}
	}
	writeJSON(w, http.StatusOK, list)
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
	export, ok := app.scheduledExport(w, r, request.Export)
	if !ok {
		return
	}
	// The stored request's file name is cleaned too, though runs name their
	// files for the schedule, so the saved schedules read as typed.
	export.FileName = model.PlainName(export.FileName)
	schedule := exportSchedule{Name: request.Name, Sheet: truncateRunes(model.PlainName(request.Sheet), maximumScheduleNameSize), Every: request.Every, Weekday: request.Weekday, MonthDay: request.MonthDay, At: request.At, Request: export, Connection: app.scheduleConnection(), CreatedBy: app.scheduleOwner(r), AutoName: request.AutoName, scheduleOrigin: cleanOrigin(request.scheduleOrigin)}
	if err := validateSchedule(&schedule); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	recipients, err := cleanRecipients(request.EmailTo)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if err := app.checkRecipients(recipients); err != nil {
		app.auditRefusal(r, schedule, recipients)
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if schedule.Zone, err = app.scheduleZone(request.Zone); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if app.hosted != nil {
		if schedule.NoticeTo, err = app.cleanNoticeAddress(request.NoticeTo); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
	}
	if len(recipients) > 0 && app.mail == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "email runs only when Gridline runs on your computer"})
		return
	}
	intro, err := cleanIntro(request.Intro)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	schedule.EmailTo = recipients
	// A report's figures are sent whatever they are: there are no rows to lack.
	schedule.OnlyWithRows = request.OnlyWithRows && len(recipients) > 0 && export.Report == nil
	if len(recipients) > 0 {
		schedule.Intro = intro
	}
	if app.asksAboutPaused(w, exportSchedule{}, schedule, request.SeenPaused) {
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

// scheduledExport checks an export to be run by a schedule, writing the
// problem when there is one. A schedule writes the rows as they are when it
// runs: no typed cells, no pinned time, and the file is written here, not
// staged in Snowflake.
func (app application) scheduledExport(w http.ResponseWriter, r *http.Request, export exportRequest) (exportRequest, bool) {
	export.Edits, export.Staged = nil, false
	spec, format, problem := app.checkExportRequest(r, &export)
	if problem != nil {
		problem(w)
		return exportRequest{}, false
	}
	export.QuerySpec = spec
	export.Format = format.Name
	export.RestrictedChosen = stillChosen(export)
	return export, true
}

// handleAddScheduleSheet adds the view or pivot showing to a scheduled Excel
// file as one more sheet.
func (app application) handleAddScheduleSheet(w http.ResponseWriter, r *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	var request scheduleSheetRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, scheduleRequestMaxBytes)).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "a sheet requires a valid JSON definition"})
		return
	}
	if connectionFrom(r.Context()) != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "scheduled exports run on the workbook's main connection; open the table there to schedule it"})
		return
	}
	request.Export.Format = "xlsx"
	if schedule, found := app.schedules.get(r.PathValue("id")); request.Export.Report != nil || found && schedule.Request.Report != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "a report sheet is scheduled on its own, without other sheets"})
		return
	}
	export, ok := app.scheduledExport(w, r, request.Export)
	if !ok {
		return
	}
	name := truncateRunes(strings.TrimSpace(request.Sheet), maximumScheduleNameSize)
	if name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name the sheet"})
		return
	}
	if schedule, found := app.schedules.get(r.PathValue("id")); found && schedule.Connection != app.scheduleConnection() {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "this scheduled export runs on " + schedule.Connection + "; connect there to add to it"})
		return
	}
	if schedule, found := app.schedules.get(r.PathValue("id")); found {
		after := schedule
		after.Sheets = append(slices.Clone(schedule.Sheets), scheduleSheet{Name: name, Request: export})
		if app.asksAboutPaused(w, schedule, after, request.SeenPaused) {
			return
		}
	}
	saved, err := app.schedules.addSheet(r.PathValue("id"), scheduleSheet{Name: name, Request: export, scheduleOrigin: cleanOrigin(request.scheduleOrigin)})
	app.writeScheduleChange(w, saved, err)
}

// handleUpdateSchedule puts the view or pivot a sheet shows now in place of
// the one scheduled from it, keeping the schedule's file type.
func (app application) handleUpdateSchedule(w http.ResponseWriter, r *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	var request scheduleUpdateRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, scheduleRequestMaxBytes)).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "an update requires a valid JSON definition"})
		return
	}
	if connectionFrom(r.Context()) != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "scheduled exports run on the workbook's main connection; open the table there to update it"})
		return
	}
	schedule, found := app.schedules.get(r.PathValue("id"))
	if !found {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": errScheduleGone.Error()})
		return
	}
	if schedule.Connection != app.scheduleConnection() {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "this scheduled export runs on " + schedule.Connection + "; connect there to update it"})
		return
	}
	for _, column := range []*leftOutColumn{request.LeftOut, request.PutBack} {
		if column != nil && (column.Source == "" || column.Column == "" || len(column.Source) > 1024 || len(column.Column) > 255) {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name the table and the restricted column"})
			return
		}
	}
	request.Export.Format = schedule.Request.Format
	if (request.Export.Report != nil) != (schedule.Request.Report != nil) && !request.Whole && request.Sheet == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "a report sheet's schedule takes a report sheet, and a view's takes a view"})
		return
	}
	export := exportRequest{}
	// A part held back keeps the export it has.
	if !request.Whole || (request.LeftOut == nil && request.PutBack == nil) {
		checked, ok := app.scheduledExport(w, r, request.Export)
		if !ok {
			return
		}
		export = checked
	}
	export.FileName = model.PlainName(export.FileName)
	fingerprint := request.Fingerprint
	if !originToken.MatchString(fingerprint) {
		fingerprint = ""
	}
	saved, err := app.schedules.replaceRequest(schedule.ID, scheduleChange{Sheet: request.Sheet, Export: export, Fingerprint: fingerprint, View: cleanView(request.View), LeftOut: request.LeftOut, Whole: request.Whole, PutBack: request.PutBack, Name: request.Name})
	app.writeScheduleChange(w, saved, err)
}

// handleRetimeSchedule changes a schedule's name, day and time, checked as a
// new schedule's are.
func (app application) handleRetimeSchedule(w http.ResponseWriter, r *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	var request struct {
		Name     string `json:"name"`
		Every    string `json:"every"`
		Weekday  int    `json:"weekday"`
		MonthDay int    `json:"monthDay"`
		At       string `json:"at"`
		AutoName bool   `json:"autoName"`
		// NoticeTo, left out, stays as it is.
		NoticeTo *string `json:"noticeTo"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, mailRequestMaxBytes)).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "give the schedule's name, day and time"})
		return
	}
	wanted := exportSchedule{Name: request.Name, Every: request.Every, Weekday: request.Weekday, MonthDay: request.MonthDay, At: request.At, AutoName: request.AutoName}
	if err := validateSchedule(&wanted); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if app.hosted == nil {
		request.NoticeTo = nil
	} else if request.NoticeTo != nil {
		to, err := app.cleanNoticeAddress(*request.NoticeTo)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		request.NoticeTo = &to
	}
	saved, err := app.schedules.retime(r.PathValue("id"), wanted, request.NoticeTo)
	app.writeScheduleChange(w, saved, err)
}

// handleRemoveScheduleSheet takes an added sheet out of a scheduled pack.
func (app application) handleRemoveScheduleSheet(w http.ResponseWriter, r *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	sheet, err := strconv.Atoi(r.PathValue("sheet"))
	if err != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": errNoSuchPackSheet.Error()})
		return
	}
	saved, err := app.schedules.removeSheet(r.PathValue("id"), sheet)
	app.writeScheduleChange(w, saved, err)
}

func (app application) writeScheduleChange(w http.ResponseWriter, saved exportSchedule, err error) {
	switch {
	case errors.Is(err, errScheduleGone), errors.Is(err, errNoSuchPackSheet):
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
	case errors.Is(err, errNotAPack), errors.Is(err, errPackFull):
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
	case err != nil:
		app.logger.Error("change scheduled export", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the scheduled export could not be saved"})
	default:
		saved.Next = nextRun(saved, timedFrom(saved))
		writeJSON(w, http.StatusOK, saved)
	}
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
	if schedule.heldBack() {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "this scheduled export is paused: a restriction left nothing to send"})
		return
	}
	if schedule.PausedBy != "" {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "This scheduled export was paused by " + schedule.PausedBy + ", who reviews the audit log" + pauseReasonText(schedule) + "; talk to them, then resume it to run it"})
		return
	}
	if app.hosted != nil {
		app.hosted.runNow(w, r, schedule)
		return
	}
	go app.runSchedule(schedule, true)
	w.WriteHeader(http.StatusAccepted)
}

// handleOpenScheduleFolder shows the folder scheduled exports are written to.
// It names no path, so the request cannot open anything else.
func (app application) handleOpenScheduleFolder(w http.ResponseWriter, _ *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	if app.hosted != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "the server keeps no files; they are emailed"})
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

// groupDigits writes a count with thousands separators: 1,000,000.
func groupDigits(count int64) string {
	text := strconv.FormatInt(count, 10)
	negative := strings.HasPrefix(text, "-")
	text = strings.TrimPrefix(text, "-")
	var grouped strings.Builder
	for index, digit := range text {
		if index > 0 && (len(text)-index)%3 == 0 {
			grouped.WriteByte(',')
		}
		grouped.WriteRune(digit)
	}
	if negative {
		return "-" + grouped.String()
	}
	return grouped.String()
}

// maximumRunColumns is how many fields a run's log names.
const maximumRunColumns = 100

// scheduledSpec is what a run reads for a view: without its restricted
// columns, for a schedule saved before the server checked them. A pivot
// carries its own fields.
func scheduledSpec(request exportRequest) (model.QuerySpec, error) {
	if request.Pivot != nil {
		return request.QuerySpec, nil
	}
	return withoutRestricted(request.QuerySpec, request.leavesOut())
}

// sentColumns names the fields a file is written with, as the grid names
// them: a pivot's row and column fields and the columns its values read, or
// the columns of the rows.
func sentColumns(ticket model.ExportTicket) []string {
	var keys []string
	if pivot := ticket.Pivot; pivot != nil {
		keys = append(append(keys, pivot.Rows...), pivot.Columns...)
		// The value columns as the file heads them, when it names them: a
		// compared table's (Target sales) and a value shown against it (Var %)
		// are in the file too, and are not columns of this source.
		if named := valueColumnNames(ticket.PivotOptions.Values); len(named) > 0 {
			return appendNew(nil, append(fieldNames(ticket.Labels, keys), named...))
		}
		for _, measure := range pivot.Measures {
			if measure.Column != "" {
				keys = append(keys, measure.Column)
			}
		}
	} else {
		keys = ticket.Spec.Columns
	}
	return appendNew(nil, fieldNames(ticket.Labels, keys))
}

// valueColumnNames are the headers of the value columns a pivot's file writes,
// or none when a column is not named (the file then heads it by its summary).
func valueColumnNames(values []model.PivotExportValue) []string {
	names := make([]string, 0, len(values))
	for _, value := range values {
		if strings.TrimSpace(value.Name) == "" {
			return nil
		}
		names = append(names, strings.TrimSpace(value.Name))
	}
	return names
}

// appendNew adds the names not in list yet, up to maximumRunColumns.
func appendNew(list, names []string) []string {
	for _, name := range names {
		if len(list) >= maximumRunColumns {
			break
		}
		if name != "" && !slices.Contains(list, name) {
			list = append(list, name)
		}
	}
	return list
}
