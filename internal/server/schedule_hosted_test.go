package server

import (
	"context"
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
	"sync/atomic"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
	"github.com/willyg42/gridline/internal/snowflake"
)

// keptDemo is a person's kept access to the demo data, which a test can end.
type keptDemo struct {
	demo.Provider
	person string
	source *keepingCallers
}

func (kept *keptDemo) Check(context.Context) error {
	kept.source.mu.Lock()
	defer kept.source.mu.Unlock()
	return kept.source.ended
}

func (kept *keptDemo) Close() error {
	kept.source.mu.Lock()
	defer kept.source.mu.Unlock()
	kept.source.closed++
	return nil
}

// keepingCallers stands in for Snowflake's caller's rights.
type keepingCallers struct {
	demoCallers
	mu     sync.Mutex
	opened []string
	closed int
	ended  error
	refuse error
}

func (source *keepingCallers) HoldProvider(_ context.Context, person, _ string) (model.TableProvider, error) {
	source.mu.Lock()
	defer source.mu.Unlock()
	if source.refuse != nil {
		return nil, source.refuse
	}
	source.opened = append(source.opened, person)
	return &keptDemo{person: person, source: source}, nil
}

type testClock struct {
	mu sync.Mutex
	at time.Time
}

func (clock *testClock) now() time.Time {
	clock.mu.Lock()
	defer clock.mu.Unlock()
	return clock.at
}

func (clock *testClock) add(d time.Duration) {
	clock.mu.Lock()
	defer clock.mu.Unlock()
	clock.at = clock.at.Add(d)
}

type sentMail struct {
	to   []string
	body string
}

// hostedWorld is what instances of one deployment share.
type hostedWorld struct {
	clock     *testClock
	schedules *fileScheduleRepository
	audit     *failingAudit
	mu        sync.Mutex
	sent      []sentMail
	// sending, when set, is called as a message leaves.
	sending func() error
}

type hostedInstance struct {
	handler http.Handler
	hosted  *hostedSchedules
	source  *keepingCallers
	audit   *auditLog
}

func newHostedWorld() *hostedWorld {
	schedules, _ := newFileScheduleRepository("")
	events, _ := newFileAuditRepository("")
	return &hostedWorld{clock: &testClock{at: time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)}, schedules: schedules, audit: &failingAudit{fileAuditRepository: events}}
}

func (world *hostedWorld) messages() []sentMail {
	world.mu.Lock()
	defer world.mu.Unlock()
	return slices.Clone(world.sent)
}

func (world *hostedWorld) instance(t *testing.T) *hostedInstance {
	t.Helper()
	source := &keepingCallers{}
	app := identityApp()
	app.people = newPersonProviders(func(context.Context, Principal) (model.TableProvider, error) { return demo.Provider{}, nil })
	app.callers = newCallerIdentity(source, app.logger)
	app.exports = newExportStore()
	app.audit = newAuditLog(world.audit, []string{"carla"})
	app.audit.now = world.clock.now
	config, err := MailFromEnvironment(func(name string) string {
		return map[string]string{"GRIDLINE_MAIL_HOST": "smtp.example.com", "GRIDLINE_MAIL_FROM": "reports@example.com", "GRIDLINE_MAIL_PASSWORD": "mail-secret", "GRIDLINE_MAIL_ALLOWED_DOMAINS": "example.com"}[name]
	})
	if err != nil {
		t.Fatal(err)
	}
	WithOperatorMail(config)(&app)
	app.mail.send = func(_ context.Context, _ mailSettings, password string, to []string, message []byte) error {
		if password != "mail-secret" {
			t.Errorf("password = %q", password)
		}
		if world.sending != nil {
			if err := world.sending(); err != nil {
				return err
			}
		}
		world.mu.Lock()
		defer world.mu.Unlock()
		world.sent = append(world.sent, sentMail{to: to, body: string(message)})
		return nil
	}
	hosted := newHostedSchedules(world.schedules, "demo data")
	hosted.now = world.clock.now
	hosted.open = func(ctx context.Context, person string) (model.TableProvider, error) {
		return source.HoldProvider(ctx, person, "")
	}
	app.hosted = hosted
	hosted.attach(app)
	t.Cleanup(app.people.Close)
	t.Cleanup(app.audit.Close)
	t.Cleanup(hosted.Close)
	return &hostedInstance{handler: app.routes(), hosted: hosted, source: source, audit: app.audit}
}

// settle waits for what runs in the background.
func (instance *hostedInstance) settle() { instance.hosted.work.Wait() }

func (instance *hostedInstance) list(t *testing.T, person string) scheduleList {
	t.Helper()
	response := do(instance.handler, person, http.MethodGet, "/api/v1/export-schedules", "")
	var list scheduleList
	if err := json.Unmarshal(response.Body.Bytes(), &list); err != nil || response.Code != http.StatusOK {
		t.Fatalf("list: %d %s", response.Code, response.Body.String())
	}
	instance.settle()
	return list
}

const smallExport = `{"format":"csv","pivot":{"source":"` + demoSource + `","rows":["region"],"columns":[],"measures":[{"function":"count"}],"limit":50}}`

func hostedBody(more string) string {
	return `{"name":"Morning","every":"day","at":"07:30","zone":"America/Chicago","emailTo":["jo@example.com"],"export":` + smallExport + more + `}`
}

func (instance *hostedInstance) create(t *testing.T, person string) exportSchedule {
	t.Helper()
	response := do(instance.handler, person, http.MethodPost, "/api/v1/export-schedules", hostedBody(""))
	var schedule exportSchedule
	if err := json.Unmarshal(response.Body.Bytes(), &schedule); err != nil || response.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", response.Code, response.Body.String())
	}
	instance.settle()
	return schedule
}

// at0730 is just after the schedule's time in Chicago, 13:30 UTC in winter.
const untilDue = 91 * time.Minute

func TestAHostedScheduleRunsAsItsOwnerInItsZone(t *testing.T) {
	// A temp folder of its own: other test runs leave theirs in the shared one.
	for _, name := range []string{"TMPDIR", "TMP", "TEMP"} {
		t.Setenv(name, t.TempDir())
	}
	world := newHostedWorld()
	one := world.instance(t)
	schedule := one.create(t, "ana")
	if want := time.Date(2026, 12, 28, 13, 30, 0, 0, time.UTC); !schedule.Next.Equal(want) || schedule.Connection != "demo data as ana" || schedule.CreatedBy != "ana" {
		t.Fatalf("schedule = %+v", schedule)
	}
	if !slices.Equal(one.source.opened, []string{"ana"}) {
		t.Fatalf("access kept for %v", one.source.opened)
	}
	one.hosted.tick()
	one.settle()
	if len(world.messages()) != 0 {
		t.Fatal("it ran before its time")
	}
	world.clock.add(untilDue)
	one.hosted.tick()
	one.settle()
	messages := world.messages()
	if len(messages) != 1 || !slices.Equal(messages[0].to, []string{"jo@example.com"}) || !strings.Contains(messages[0].body, "07:31") {
		t.Fatalf("messages = %+v", messages)
	}
	one.hosted.tick()
	one.settle()
	list := one.list(t, "ana")
	got := list.Schedules[0]
	if len(world.messages()) != 1 || !strings.HasPrefix(got.LastOutcome, "Written") || got.LastEmailed != "Emailed to jo@example.com" || len(got.Runs) != 1 || !list.Hosted || list.Owner != "ana" {
		t.Fatalf("after the run: %+v", got)
	}
	left, _ := filepath.Glob(filepath.Join(os.TempDir(), "gridline-run-*"))
	if len(left) != 0 {
		t.Fatalf("files are left on the server: %v", left)
	}
	events := readAudit(t, one.handler, "ana", "").Events
	if got := actionsOf(events); !slices.Equal(got, []string{model.AuditScheduleRun, model.AuditScheduleSend, model.AuditScheduleCreate}) {
		t.Fatalf("events = %v", got)
	}
	if run := events[0]; run.Rows == nil || *run.Rows == 0 || !slices.Equal(run.People, []string{"jo@example.com"}) || run.Source != demoSource {
		t.Fatalf("run = %+v", run)
	}
}

func TestSchedulesAreTheirOwnersAlone(t *testing.T) {
	world := newHostedWorld()
	one, two := world.instance(t), world.instance(t)
	schedule := one.create(t, "ana")
	if list := two.list(t, "ben"); len(list.Schedules) != 0 {
		t.Fatalf("ben sees %+v", list.Schedules)
	}
	for _, each := range []struct{ method, path, body string }{
		{http.MethodDelete, "", ""}, {http.MethodPost, "/run", ""}, {http.MethodPut, "/paused", `{"paused":true}`}, {http.MethodPut, "/email", `{"to":["ben@example.com"]}`},
	} {
		if response := do(two.handler, "ben", each.method, "/api/v1/export-schedules/"+schedule.ID+each.path, each.body); response.Code != http.StatusNotFound {
			t.Fatalf("%s %s: %d %s", each.method, each.path, response.Code, response.Body.String())
		}
	}
	if list := two.list(t, "ana"); len(list.Schedules) != 1 {
		t.Fatal("ana's other window does not have her schedule")
	}
}

func TestTwoInstancesSendOnce(t *testing.T) {
	world := newHostedWorld()
	one, two := world.instance(t), world.instance(t)
	one.create(t, "ana")
	two.list(t, "ana")
	world.clock.add(untilDue)
	var both sync.WaitGroup
	for _, instance := range []*hostedInstance{one, two} {
		both.Add(1)
		go func() { defer both.Done(); instance.hosted.tick(); instance.settle() }()
	}
	both.Wait()
	one.hosted.tick()
	two.hosted.tick()
	one.settle()
	two.settle()
	if sent := len(world.messages()); sent != 1 {
		t.Fatalf("sent %d times", sent)
	}
}

func TestARunCutOffWhileSendingIsNotSentAgain(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	schedule := one.create(t, "ana")
	world.clock.add(untilDue)
	// Another instance claimed it, began to send and died.
	now := world.clock.now()
	stored, _, _ := world.schedules.Get(t.Context(), schedule.ID)
	if ok, _ := world.schedules.Claim(t.Context(), schedule.ID, stored.Revision, "dead", now.Add(scheduleLease), now); !ok {
		t.Fatal("claim")
	}
	if ok, _ := world.schedules.BeginSend(t.Context(), schedule.ID, stored.Revision, "dead", now); !ok {
		t.Fatal("begin")
	}
	one.hosted.tick()
	one.settle()
	if got := one.list(t, "ana").Schedules[0]; got.LastOutcome != "" {
		t.Fatalf("a claimed run was taken: %+v", got)
	}
	world.clock.add(scheduleLease + time.Second)
	one.hosted.tick()
	one.settle()
	got := one.list(t, "ana").Schedules[0]
	if len(world.messages()) != 0 || !strings.Contains(got.LastEmailed, "may have arrived") {
		t.Fatalf("sent %d, %+v", len(world.messages()), got)
	}
	world.clock.add(24 * time.Hour)
	one.hosted.tick()
	one.settle()
	if len(world.messages()) != 1 {
		t.Fatal("the next day's run should go on")
	}
}

func TestAfterARestartAScheduleWaitsForItsOwner(t *testing.T) {
	world := newHostedWorld()
	world.instance(t).create(t, "ana")
	again := world.instance(t)
	world.clock.add(untilDue + scheduleWaitGrace)
	again.hosted.tick()
	again.settle()
	again.hosted.sweep()
	again.hosted.sweep()
	stored, _ := world.schedules.ListOwned(t.Context(), "ana")
	if len(world.messages()) != 0 || !strings.Contains(string(stored[0].Definition), "Waiting for ana to open Gridline") {
		t.Fatalf("stored = %s", stored[0].Definition)
	}
	waits := 0
	for _, event := range readAudit(t, again.handler, "carla", "").Events {
		if strings.Contains(event.Outcome, "Waiting for ana") {
			waits++
		}
	}
	if waits != 1 {
		t.Fatalf("logged %d times", waits)
	}
	// She opens it: the missed run happens once, and says it waits no more.
	again.list(t, "ana")
	again.hosted.tick()
	again.settle()
	if got := again.list(t, "ana").Schedules[0]; len(world.messages()) != 1 || got.Waiting != "" {
		t.Fatalf("sent %d, %+v", len(world.messages()), got)
	}
}

func TestLostAccessStopsARunAndNeverFallsBack(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	one.create(t, "ana")
	world.clock.add(untilDue)
	one.source.mu.Lock()
	one.source.ended, one.source.refuse = snowflake.ErrHoldEnded, errors.New("no")
	one.source.mu.Unlock()
	one.hosted.tick()
	one.settle()
	if got := one.list(t, "ana").Schedules[0]; len(world.messages()) != 0 || !strings.Contains(got.Waiting, "Waiting for ana") {
		t.Fatalf("sent %d, %+v", len(world.messages()), got)
	}
	if one.source.closed != 1 {
		t.Fatalf("ended connections closed %d times", one.source.closed)
	}
}

func TestAccessIsGivenUpWithTheLastActiveSchedule(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	schedule := one.create(t, "ana")
	path := "/api/v1/export-schedules/" + schedule.ID + "/paused"
	if response := do(one.handler, "ana", http.MethodPut, path, `{"paused":true}`); response.Code != http.StatusOK || strings.Contains(response.Body.String(), `"next"`) {
		t.Fatalf("pause: %d %s", response.Code, response.Body.String())
	}
	one.settle()
	if one.source.closed != 1 {
		t.Fatalf("closed = %d", one.source.closed)
	}
	world.clock.add(untilDue)
	if response := do(one.handler, "ana", http.MethodPut, path, `{"paused":false}`); response.Code != http.StatusOK {
		t.Fatalf("resume: %d", response.Code)
	}
	one.settle()
	one.hosted.tick()
	one.settle()
	if len(one.source.opened) != 2 || len(world.messages()) != 0 {
		t.Fatalf("opened %v, sent %d: a time passed while paused is not made up for", one.source.opened, len(world.messages()))
	}
	// Nobody comes for longer than access is kept.
	world.clock.add(accessKeptFor + time.Hour)
	one.hosted.tick()
	one.settle()
	if one.source.closed != 2 || len(world.messages()) != 0 {
		t.Fatalf("closed = %d, sent %d", one.source.closed, len(world.messages()))
	}
}

func TestAChangeWhileARunIsWrittenIsNotSent(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	schedule := one.create(t, "ana")
	world.clock.add(untilDue)
	// Its recipients change between the claim and the sending.
	world.audit.fileAuditRepository.mu.Lock()
	one.hosted.tick()
	for {
		if stored, _, _ := world.schedules.Get(t.Context(), schedule.ID); stored.Holder != "" {
			stored.Definition = []byte(strings.Replace(string(stored.Definition), "jo@example.com", "li@example.com", 1))
			if ok, _ := world.schedules.Save(t.Context(), stored); !ok {
				t.Error("save")
			}
			break
		}
		time.Sleep(time.Millisecond)
	}
	world.audit.fileAuditRepository.mu.Unlock()
	one.settle()
	got := one.list(t, "ana").Schedules[0]
	if len(world.messages()) != 0 || !strings.Contains(got.LastEmailed, "changed") || got.EmailTo[0] != "li@example.com" {
		t.Fatalf("sent %d, %+v", len(world.messages()), got)
	}
}

func TestNothingIsSentOrChangedWithoutTheAuditLog(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	schedule := one.create(t, "ana")
	world.audit.broken = true
	path := "/api/v1/export-schedules/" + schedule.ID
	for _, each := range []struct{ method, path, body string }{
		{http.MethodPost, "/api/v1/export-schedules", hostedBody("")}, {http.MethodDelete, path, ""}, {http.MethodPut, path + "/email", `{"to":["li@example.com"]}`},
	} {
		if response := do(one.handler, "ana", each.method, each.path, each.body); response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), "audit log") {
			t.Fatalf("%s %s: %d %s", each.method, each.path, response.Code, response.Body.String())
		}
	}
	one.settle()
	world.clock.add(untilDue)
	one.hosted.tick()
	one.settle()
	if got := one.list(t, "ana").Schedules; len(got) != 1 || len(world.messages()) != 0 || !strings.Contains(got[0].LastEmailed, "audit log") {
		t.Fatalf("sent %d, %+v", len(world.messages()), got)
	}
	// Pausing holds data back: it is never held up.
	if response := do(one.handler, "ana", http.MethodPut, path+"/paused", `{"paused":true}`); response.Code != http.StatusOK {
		t.Fatalf("pause: %d %s", response.Code, response.Body.String())
	}
}

// slowList holds back the first list read until it is let go, as a slow
// table does.
type slowList struct {
	model.ScheduleRepository
	begun        atomic.Bool
	reading, let chan struct{}
}

func (slow *slowList) ListOwned(ctx context.Context, person string) ([]model.StoredSchedule, error) {
	found, err := slow.ScheduleRepository.ListOwned(ctx, person)
	if slow.begun.CompareAndSwap(false, true) {
		close(slow.reading)
		<-slow.let
	}
	return found, err
}

func TestAScheduleMadeWhileTheListIsReadIsKeptAndRuns(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	slow := &slowList{ScheduleRepository: world.schedules, reading: make(chan struct{}), let: make(chan struct{})}
	one.hosted.repository = slow
	// The first request's look reads the list; the schedule is made before it
	// is done, and nobody comes again.
	one.hosted.visited("ana")
	<-slow.reading
	if response := do(one.handler, "ana", http.MethodPost, "/api/v1/export-schedules", hostedBody("")); response.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", response.Code, response.Body.String())
	}
	close(slow.let)
	one.settle()
	world.clock.add(untilDue)
	one.hosted.tick()
	one.settle()
	if len(world.messages()) != 1 {
		t.Fatalf("sent %d: a schedule made while the list was read did not run", len(world.messages()))
	}
}

func TestHostedRecipientsAreBounded(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	for to, want := range map[string]string{`[]`: "at least one person", `["x@elsewhere.test"]`: "domains allowed are example.com"} {
		body := strings.Replace(hostedBody(""), `["jo@example.com"]`, to, 1)
		if response := do(one.handler, "ana", http.MethodPost, "/api/v1/export-schedules", body); response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), want) {
			t.Fatalf("%s: %d %s", to, response.Code, response.Body.String())
		}
	}
	view := do(one.handler, "ana", http.MethodGet, "/api/v1/mail-server", "")
	if text := view.Body.String(); view.Code != http.StatusOK || strings.Contains(text, "secret") || strings.Contains(text, "smtp.example.com") || !strings.Contains(text, `"managed":true`) {
		t.Fatalf("view: %s", text)
	}
	for method, path := range map[string]string{http.MethodPut: "", http.MethodDelete: "", http.MethodPost: "/test"} {
		if response := do(one.handler, "ana", method, "/api/v1/mail-server"+path, `{}`); response.Code != http.StatusForbidden {
			t.Fatalf("%s: %d", method, response.Code)
		}
	}
	if response := do(one.handler, "ana", http.MethodPost, "/api/v1/export-schedules/open-folder", ""); response.Code != http.StatusNotFound {
		t.Fatalf("open folder: %d", response.Code)
	}
}

func TestDeletedHostedSchedulesKeepTheirRuns(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	schedule := one.create(t, "ana")
	world.clock.add(untilDue)
	one.hosted.tick()
	one.settle()
	if response := do(one.handler, "ana", http.MethodDelete, "/api/v1/export-schedules/"+schedule.ID, ""); response.Code != http.StatusNoContent {
		t.Fatalf("delete: %d %s", response.Code, response.Body.String())
	}
	list := one.list(t, "ana")
	if len(list.Schedules) != 0 || len(list.Ended) != 1 || list.Ended[0].Name != "Morning" {
		t.Fatalf("list = %+v", list)
	}
	world.clock.add(endedSchedulesKept + time.Hour)
	one.hosted.sweep()
	if stored, _ := world.schedules.ListOwned(t.Context(), "ana"); len(stored) != 0 {
		t.Fatal("what is kept of a deleted schedule should go in the end")
	}
}

func TestHostedSchedulesNeedCallerIdentity(t *testing.T) {
	repository, _ := newFileScheduleRepository("")
	runtime := NewRuntime(demo.Provider{}, "snowflake", true, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), WithHostedSchedules(repository))
	defer runtime.Close()
	if runtime.app.hosted != nil {
		t.Fatal("schedules without the owner's identity would read as the service")
	}
}

func TestTheOperatorsMailServerIsReadFromTheEnvironment(t *testing.T) {
	file := filepath.Join(t.TempDir(), "password")
	if err := os.WriteFile(file, []byte("first\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	env := map[string]string{"HOST": "smtp.example.com", "FROM": "reports@example.com", "PASSWORD_FILE": file, "ALLOWED_DOMAINS": "@Example.com, corp.example.com"}
	read := func() (*MailConfig, error) {
		return MailFromEnvironment(func(name string) string { return env[strings.TrimPrefix(name, "GRIDLINE_MAIL_")] })
	}
	config, err := read()
	if err != nil || config.settings.Port != 587 || config.settings.Security != "starttls" || !slices.Equal(config.domains, []string{"example.com", "corp.example.com"}) {
		t.Fatalf("config = %+v, %v", config, err)
	}
	// A secret changed where it is mounted is used at once.
	_ = os.WriteFile(file, []byte("second"), 0o600)
	if password, err := config.operatorPassword(); err != nil || password != "second" {
		t.Fatalf("password = %q, %v", password, err)
	}
	for name, value := range map[string]string{"PORT": "smtp", "SECURITY": "none", "PASSWORD": "both", "PASSWORD_FILE": file + "x", "ALLOWED_DOMAINS": "a b", "FROM": "", "HOST": ""} {
		kept := env[name]
		env[name] = value
		if _, err := read(); err == nil {
			t.Errorf("GRIDLINE_MAIL_%s=%q was accepted", name, value)
		} else if strings.Contains(err.Error(), "both\"") {
			t.Errorf("the password is in the error: %v", err)
		}
		env[name] = kept
	}
	if config, err := MailFromEnvironment(func(string) string { return "" }); config != nil || err != nil {
		t.Fatalf("no mail server: %v %v", config, err)
	}
}

func TestPausingOnALocalRun(t *testing.T) {
	store := newScheduleStore("", t.TempDir(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	at := time.Date(2026, 12, 28, 6, 0, 0, 0, time.Local)
	store.now = func() time.Time { return at }
	saved, err := store.add(exportSchedule{Name: "A", Every: "day", At: "07:00"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.pause(saved.ID, true, ""); err != nil {
		t.Fatal(err)
	}
	at = at.Add(3 * time.Hour)
	if due := store.due(); len(due) != 0 || !store.list()[0].Next.IsZero() {
		t.Fatalf("due = %+v", due)
	}
	if _, err := store.pause(saved.ID, false, ""); err != nil {
		t.Fatal(err)
	}
	if next := store.list()[0].Next; len(store.due()) != 0 || next.Day() != 29 {
		t.Fatalf("next = %v", next)
	}
	if _, err := store.pause("gone", true, ""); !errors.Is(err, errScheduleGone) {
		t.Fatal(fmt.Sprint(err))
	}
}

func noticesTo(world *hostedWorld, to, subject string) (found []sentMail) {
	for _, message := range world.messages() {
		if slices.Contains(message.to, to) && strings.Contains(message.body, subject) {
			found = append(found, message)
		}
	}
	return found
}

func TestAWaitingRunIsToldToItsOwnerOnce(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	for _, name := range []string{"Morning", "Second"} {
		body := strings.Replace(hostedBody(`,"noticeTo":"ana@example.com"`), "Morning", name, 1)
		if response := do(one.handler, "ana", http.MethodPost, "/api/v1/export-schedules", body); response.Code != http.StatusCreated {
			t.Fatalf("create: %d %s", response.Code, response.Body.String())
		}
		one.settle()
	}
	// A restart: nobody here can read as ana.
	again := world.instance(t)
	world.clock.add(untilDue + scheduleWaitGrace)
	again.hosted.sweep()
	world.clock.add(24 * time.Hour)
	again.hosted.sweep()
	notices := noticesTo(world, "ana@example.com", "waiting for you")
	if len(notices) != 1 || len(world.messages()) != 1 || !strings.Contains(notices[0].body, "Morning") || !strings.Contains(notices[0].body, "Second") {
		t.Fatalf("messages = %+v", world.messages())
	}
	logged := 0
	for _, event := range readAudit(t, again.handler, "carla", "").Events {
		if event.Action == model.AuditScheduleSend && strings.Contains(event.Detail, "waits for its owner") && slices.Contains(event.People, "ana@example.com") {
			logged++
		}
	}
	stored, _ := world.schedules.ListOwned(t.Context(), "ana")
	if logged != 1 || !strings.Contains(string(stored[0].Definition), "Emailed ana@example.com on ") {
		t.Fatalf("logged %d, stored %s", logged, stored[0].Definition)
	}
}

func TestAnOwnerIsToldBeforeTheirAccessEnds(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	body := hostedBody(`,"noticeTo":"ana@example.com"`)
	if response := do(one.handler, "ana", http.MethodPost, "/api/v1/export-schedules", body); response.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", response.Code, response.Body.String())
	}
	one.settle()
	warnings := func() int { return len(noticesTo(world, "ana@example.com", "to keep your scheduled")) }
	world.clock.add(accessKeptFor - lapseWarning - time.Hour)
	one.hosted.sweep()
	if warnings() != 0 {
		t.Fatal("told too soon")
	}
	world.clock.add(2 * time.Hour)
	one.hosted.sweep()
	one.hosted.sweep()
	if warnings() != 1 {
		t.Fatalf("told %d times", warnings())
	}
	// She comes, and stays away again: she is told again.
	world.clock.add(time.Hour)
	one.list(t, "ana")
	if got := one.list(t, "ana").Schedules[0]; !got.AccessUntil.Equal(world.clock.now().Add(accessKeptFor)) || !strings.Contains(got.Notice, "Emailed ana@example.com") {
		t.Fatalf("listed %+v", got)
	}
	world.clock.add(accessKeptFor - lapseWarning + time.Hour)
	one.hosted.sweep()
	if warnings() != 2 {
		t.Fatalf("told %d times after a second absence", warnings())
	}
}

func TestAVisitToAnotherInstanceIsNotAnAbsence(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	body := hostedBody(`,"noticeTo":"ana@example.com"`)
	do(one.handler, "ana", http.MethodPost, "/api/v1/export-schedules", body)
	one.settle()
	two := world.instance(t)
	world.clock.add(accessKeptFor - lapseWarning - 48*time.Hour)
	two.list(t, "ana")
	two.hosted.sweep()
	world.clock.add(72 * time.Hour)
	one.hosted.sweep()
	if got := noticesTo(world, "ana@example.com", "to keep your scheduled"); len(got) != 0 {
		t.Fatalf("told although she came through the other: %+v", got)
	}
}

func TestANoticeWithNowhereToGoIsSaidOnTheSchedule(t *testing.T) {
	world := newHostedWorld()
	world.instance(t).create(t, "ana")
	if response := do(world.instance(t).handler, "ana", http.MethodPost, "/api/v1/export-schedules", hostedBody(`,"noticeTo":"ana@elsewhere.test"`)); response.Code != http.StatusBadRequest {
		t.Fatalf("an address outside the domains: %d %s", response.Code, response.Body.String())
	}
	again := world.instance(t)
	world.clock.add(untilDue + scheduleWaitGrace)
	again.hosted.sweep()
	stored, _ := world.schedules.ListOwned(t.Context(), "ana")
	if len(world.messages()) != 0 || !strings.Contains(string(stored[0].Definition), "no address is given") {
		t.Fatalf("sent %d, stored %s", len(world.messages()), stored[0].Definition)
	}
}
