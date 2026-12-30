package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// Running a hosted deployment's schedules. Several instances may see the same
// one due. A run first claims it in the table for a few minutes, renewed while
// it works, and just before each email marks that it is sending, which only
// the run that still has the claim can do, once. A run found with that mark
// and its claim over ended while it sent: nobody can say whether the email
// arrived, so it is said to be unknown and is not sent again.

const (
	scheduleLease      = 5 * time.Minute
	scheduleRunsAtOnce = 3
	// scheduleWaitGrace is how late a run is before it is said to wait:
	// another instance may have the owner's access.
	scheduleWaitGrace   = 10 * time.Minute
	scheduleSweepEvery  = time.Hour
	scheduleStoreWait   = 30 * time.Second
	scheduleCloseWait   = 15 * time.Second
	scheduleFinishTries = 5
)

var errRunLost = errors.New("the schedule was changed, or taken over by another run, while this one was written; the next run sends it")

const runUnknown = "Not known: Gridline stopped while it was sending. The email may have arrived, and was not sent again"

// waitingFor is what a schedule says while nothing here can read as its owner.
func waitingFor(owner string) string {
	return "Waiting for " + owner + " to open Gridline once, so that it can read as them again"
}

func (hosted *hostedSchedules) start() {
	hosted.work.Add(1)
	go func() {
		defer hosted.work.Done()
		ticker := time.NewTicker(scheduleCheckEvery)
		defer ticker.Stop()
		sweep := time.NewTimer(scheduleWaitGrace)
		defer sweep.Stop()
		for {
			select {
			case <-hosted.base.Done():
				return
			case <-ticker.C:
				hosted.tick()
			case <-hosted.wake:
				hosted.tick()
			case <-sweep.C:
				hosted.sweep()
				sweep.Reset(scheduleSweepEvery)
			}
		}
	}()
}

func (hosted *hostedSchedules) wakeUp() {
	select {
	case hosted.wake <- struct{}{}:
	default:
	}
}

// Close ends the runs under way, giving them a moment to say so, and closes
// the kept connections.
func (hosted *hostedSchedules) Close() {
	hosted.mu.Lock()
	hosted.closed = true
	hosted.mu.Unlock()
	hosted.end()
	done := make(chan struct{})
	go func() { hosted.work.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(scheduleCloseWait):
		hosted.logger.Warn("scheduled runs did not end in time")
	}
	hosted.mu.Lock()
	var kept []*keptAccess
	for _, owner := range hosted.owners {
		kept = append(kept, owner.access)
		owner.access = nil
	}
	hosted.mu.Unlock()
	for _, access := range kept {
		hosted.retire(access)
	}
}

// tick starts what is due of the people whose access is here, and gives up
// the access of those who have not come for long.
func (hosted *hostedSchedules) tick() {
	now := hosted.now()
	type ending struct {
		person string
		access *keptAccess
	}
	var due []hostedSchedule
	var over []ending
	hosted.mu.Lock()
	for person, owner := range hosted.owners {
		if owner.access == nil {
			if len(owner.schedules) == 0 && now.Sub(owner.visited) > 24*time.Hour {
				delete(hosted.owners, person)
			}
			continue
		}
		if now.Sub(owner.visited) > accessKeptFor {
			over = append(over, ending{person, owner.access})
			continue
		}
		for id, each := range owner.schedules {
			if _, ok := dueSince(each.schedule, now); ok && !hosted.busy[id] {
				due = append(due, each)
			}
		}
	}
	hosted.mu.Unlock()
	for _, each := range over {
		hosted.logger.Warn("a person's schedules wait: they have not opened Gridline for long", "person", each.person)
		hosted.giveUp(each.person, each.access)
	}
	for _, each := range due {
		hosted.run(each.stored.ID, each.stored.Owner, false)
	}
}

// run runs a schedule in the background; false when it is running here
// already or there is no room, and the next look finds it still due.
func (hosted *hostedSchedules) run(id, owner string, runNow bool) bool {
	hosted.mu.Lock()
	defer hosted.mu.Unlock()
	if hosted.closed || hosted.busy[id] {
		return false
	}
	select {
	case hosted.slots <- struct{}{}:
	default:
		return false
	}
	hosted.busy[id] = true
	hosted.work.Add(1)
	go func() {
		defer func() {
			hosted.mu.Lock()
			delete(hosted.busy, id)
			hosted.mu.Unlock()
			<-hosted.slots
			hosted.work.Done()
		}()
		hosted.app.survives(id, func() { hosted.runOne(id, owner, runNow) })
	}()
	return true
}

func (hosted *hostedSchedules) runOne(id, person string, runNow bool) {
	access, done := hosted.use(person)
	defer done()
	if access == nil {
		return
	}
	log := hosted.logger.With("schedule", id)
	each, ok := hosted.read(id)
	if !ok {
		return
	}
	// What is stored now decides: it may have run, or changed, elsewhere.
	due, isDue := dueSince(each.schedule, hosted.now())
	if each.stored.Owner != person || each.schedule.heldBack() || !runNow && !isDue {
		return
	}
	if ended, err := access.check(hosted.base); err != nil {
		log.Warn("a person's kept connections do not answer", "person", person, "error", err)
		if ended || isDue && hosted.now().Sub(due) > scheduleWaitGrace {
			hosted.giveUp(person, access)
			if waiting, ok := hosted.wait(each); ok {
				hosted.tellWaiting(person, []hostedSchedule{waiting}, hosted.known(person))
			}
		}
		return
	}
	holder := newScheduleID()
	now := hosted.now()
	ctx, cancel := context.WithCancel(hosted.base)
	defer cancel()
	claimed, err := hosted.repository.Claim(ctx, id, each.stored.Revision, holder, now.Add(hosted.lease), now)
	if err != nil {
		log.Error("claim a scheduled run", "error", err)
		return
	}
	if !claimed {
		return
	}
	go hosted.renew(ctx, cancel, id, holder)
	if each.stored.SendingAt != nil {
		// Its turn counts as used from when it began to send: a time that has
		// come round since is still due.
		at := *each.stored.SendingAt
		interrupted := each.schedule
		interrupted.LastRun, interrupted.LastOutcome, interrupted.LastEmailed, interrupted.LastFile, interrupted.LastRows, interrupted.LastQueryID = at, "Stopped while it was sending", runUnknown, "", 0, ""
		interrupted.Runs = append([]scheduleRunRecord{{At: at, Outcome: interrupted.LastOutcome, Emailed: runUnknown}}, interrupted.Runs[:min(len(interrupted.Runs), maximumScheduleRuns-1)]...)
		interrupted.Waiting, interrupted.Checked = "", now
		hosted.finish(each, interrupted, holder)
		hosted.logRun(person, interrupted, nil, "", true)
		return
	}
	ran, sent, began := hosted.write(ctx, each, access.provider, holder, runNow)
	if hosted.base.Err() != nil && !began {
		// Ended by a shutdown before anything was sent: another instance, or
		// this one started again, does it whole.
		if err := hosted.repository.Release(context.Background(), id, holder); err != nil {
			log.Error("give back a scheduled run", "error", err)
		}
		return
	}
	hosted.finish(each, ran, holder)
	hosted.logRun(person, ran, sent, runReason(each.schedule, runNow), began && ran.LastFile != "")
}

// write runs the export and emails it, as a local run does, on a store that
// holds this schedule alone and a folder that goes when the run ends: a
// hosted deployment keeps no files. sent are those the
// email went to, and began says sending had begun.
func (hosted *hostedSchedules) write(ctx context.Context, each hostedSchedule, provider model.TableProvider, holder string, runNow bool) (ran exportSchedule, sent []string, began bool) {
	schedule, person := each.schedule, each.stored.Owner
	failed := func(outcome string) (ran exportSchedule, sent []string, began bool) {
		at := hosted.now()
		schedule.LastRun, schedule.LastOutcome, schedule.Checked = at, outcome, at
		schedule.Runs = append([]scheduleRunRecord{{At: at, Outcome: outcome, RunNow: runNow}}, schedule.Runs[:min(len(schedule.Runs), maximumScheduleRuns-1)]...)
		return schedule, nil, false
	}
	folder, err := os.MkdirTemp("", "gridline-run-*")
	if err != nil {
		hosted.logger.Error("a folder for a scheduled run", "error", err)
		return failed("Failed: the server has nowhere to write the file")
	}
	defer func() {
		if err := os.RemoveAll(folder); err != nil {
			hosted.logger.Error("remove a scheduled run's folder", "error", err)
		}
	}()
	app := hosted.app
	app.provider, app.runAs, app.hosted = provider, hosted.runsAs(person), hosted
	app.runCtx = withPrincipal(ctx, Principal{ID: person})
	store := newScheduleStore("", folder, hosted.logger)
	store.now = hosted.now
	if zone := schedule.zone(); zone != nil {
		store.now = func() time.Time { return hosted.now().In(zone) }
	}
	store.schedules = []exportSchedule{schedule}
	app.schedules = store
	if app.mail != nil {
		app.mail = app.mail.through(func(ctx context.Context, to []string, send func() error) error {
			event := scheduleEvent(model.AuditScheduleSend, schedule)
			event.Detail = runReason(schedule, runNow) + ". " + scheduleExportText(schedule)
			if tellsOfFailure(ctx) {
				event.Columns, event.Restricted, event.Detail = nil, nil, runReason(schedule, runNow)+". A message that the file was not written; no data in it"
			}
			event.Person, event.People = person, to
			event = app.asRuled(event, schedule)
			if err := app.audit.first(ctx, event); err != nil {
				return err
			}
			marked, err := hosted.repository.BeginSend(ctx, schedule.ID, each.stored.Revision, holder, hosted.now())
			if err != nil {
				hosted.logger.Error("mark a scheduled run as sending", "schedule", schedule.ID, "error", err)
				return errors.New("the schedule's table could not be written, so nothing was sent")
			}
			if !marked {
				return errRunLost
			}
			began = true
			if err := send(); err != nil {
				return err
			}
			sent = to
			return nil
		})
	}
	app.runSchedule(schedule, runNow)
	ran, _ = store.get(schedule.ID)
	if app.mail != nil && !began && ran.LastEmailed != "" {
		// The domains allowed may have changed since it was saved.
		if err := app.mail.allows(schedule.EmailTo); err != nil {
			app.audit.later(refusedEvent(person, schedule, schedule.EmailTo, err))
		}
	}
	return ran, sent, began
}

func (hosted *hostedSchedules) renew(ctx context.Context, lost context.CancelFunc, id, holder string) {
	ticker := time.NewTicker(hosted.lease / 5)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			mine, err := hosted.repository.Renew(ctx, id, holder, hosted.now().Add(hosted.lease))
			if err != nil {
				// Tried again until the lease is over; then nothing can be sent.
				hosted.logger.Warn("renew a scheduled run's claim", "schedule", id, "error", err)
			} else if !mine {
				lost()
				return
			}
		}
	}
}

// read is a schedule as stored now, put in memory too.
func (hosted *hostedSchedules) read(id string) (hostedSchedule, bool) {
	// Not hosted.base: a run that is ended by a shutdown still says how it went.
	ctx, cancel := context.WithTimeout(context.Background(), scheduleStoreWait)
	defer cancel()
	stored, found, err := hosted.repository.Get(ctx, id)
	if err != nil {
		hosted.logger.Error("read a schedule", "schedule", id, "error", err)
		return hostedSchedule{}, false
	}
	if !found || stored.DeletedAt != nil {
		hosted.forget(id)
		return hostedSchedule{}, false
	}
	each, err := readSchedule(stored)
	if err != nil {
		hosted.logger.Error("a stored schedule is damaged; it does not run", "schedule", id, "error", err)
		return hostedSchedule{}, false
	}
	hosted.keep(each, false)
	return each, true
}

func (hosted *hostedSchedules) forget(id string) {
	hosted.mu.Lock()
	defer hosted.mu.Unlock()
	for _, owner := range hosted.owners {
		if _, known := owner.schedules[id]; known {
			owner.changes++
			delete(owner.schedules, id)
		}
	}
}

// finish stores how a run went on the schedule as it is by then, which its
// owner may have changed meanwhile, and gives it back.
func (hosted *hostedSchedules) finish(each hostedSchedule, ran exportSchedule, holder string) {
	log := hosted.logger.With("schedule", each.stored.ID)
	for try := range scheduleFinishTries {
		if try > 0 {
			time.Sleep(time.Duration(try*try) * 100 * time.Millisecond)
		}
		current, ok := hosted.read(each.stored.ID)
		if !ok {
			continue
		}
		if current.stored.Holder != holder {
			log.Error("a scheduled run lost its claim before it could say how it went", "outcome", ran.LastOutcome, "emailed", ran.LastEmailed)
			return
		}
		into := &current.schedule
		into.LastRun, into.LastOutcome, into.LastFile, into.LastEmailed, into.LastRows, into.LastQueryID = ran.LastRun, ran.LastOutcome, ran.LastFile, ran.LastEmailed, ran.LastRows, ran.LastQueryID
		into.Runs, into.Waiting, into.Checked = ran.Runs, ran.Waiting, ran.Checked
		definition, err := json.Marshal(current.schedule)
		if err != nil {
			log.Error("store a scheduled run", "error", err)
			return
		}
		current.stored.Definition, current.stored.UpdatedAt = definition, hosted.now().UTC()
		ctx, cancel := context.WithTimeout(context.Background(), scheduleStoreWait)
		done, err := hosted.repository.Finish(ctx, current.stored, holder)
		cancel()
		if err != nil {
			log.Error("store a scheduled run", "error", err)
			continue
		}
		if done {
			current.stored.Revision++
			current.stored.Holder, current.stored.SendingAt, current.stored.LeaseUntil = "", nil, time.Time{}
			hosted.keep(current, false)
			return
		}
	}
	log.Error("how a scheduled run went could not be stored", "outcome", ran.LastOutcome, "emailed", ran.LastEmailed)
}

// runReason is why a run happened: by its time, or by a person's Run now.
func runReason(schedule exportSchedule, runNow bool) string {
	if runNow {
		return "Run now"
	}
	return "Due " + scheduleTiming(schedule)
}

type failureMessageKey struct{}

// tellingOfFailure marks a message that says a file was not written, which
// holds no data.
func tellingOfFailure(ctx context.Context) context.Context {
	return context.WithValue(ctx, failureMessageKey{}, true)
}

func tellsOfFailure(ctx context.Context) bool { return ctx.Value(failureMessageKey{}) != nil }

// refusedEvent records an address the operator's domains do not allow.
func refusedEvent(person string, schedule exportSchedule, to []string, reason error) model.AuditEvent {
	return model.AuditEvent{Person: person, Action: model.AuditSendRefuse, Subject: schedule.Name, SubjectID: schedule.ID, People: bareAddresses(to), Detail: "Refused: " + reason.Error(), Outcome: "refused"}
}

// logRun records how a run went. gave says its file was sent, or may have been.
func (hosted *hostedSchedules) logRun(person string, ran exportSchedule, sent []string, reason string, gave bool) {
	if ran.Waiting != "" {
		return
	}
	event := scheduleEvent(model.AuditScheduleRun, ran)
	rows := ran.LastRows
	event.Person, event.People, event.Rows, event.QueryID = person, sent, &rows, ran.LastQueryID
	event.Outcome = ran.LastOutcome
	event.Detail = scheduleExportText(ran)
	if reason != "" {
		event.Detail = reason + ". " + event.Detail
	}
	if !gave {
		event.Restricted = nil
	}
	// Whom it went to is in People; only why it did not is said again.
	if ran.LastEmailed != "" && !strings.HasPrefix(ran.LastEmailed, "Emailed to") {
		event.Outcome += ". " + ran.LastEmailed
	}
	hosted.app.audit.later(hosted.app.asRuled(event, ran))
}

// known are a person's schedules as this instance has them.
func (hosted *hostedSchedules) known(person string) []hostedSchedule {
	hosted.mu.Lock()
	defer hosted.mu.Unlock()
	var all []hostedSchedule
	if owner := hosted.owners[person]; owner != nil {
		for _, each := range owner.schedules {
			all = append(all, each)
		}
	}
	return all
}

// wait says on a schedule that is due why it does not run. It is stored, and
// logged, once, and then true with the schedule as stored.
func (hosted *hostedSchedules) wait(each hostedSchedule) (hostedSchedule, bool) {
	now := hosted.now()
	reason := waitingFor(each.stored.Owner)
	if each.schedule.Waiting == reason || each.stored.Holder != "" && each.stored.LeaseUntil.After(now) {
		return each, false
	}
	each.schedule.Waiting, each.schedule.Checked = reason, now
	definition, err := json.Marshal(each.schedule)
	if err != nil {
		return each, false
	}
	each.stored.Definition, each.stored.UpdatedAt = definition, now.UTC()
	ctx, cancel := context.WithTimeout(context.Background(), scheduleStoreWait)
	defer cancel()
	saved, err := hosted.repository.Save(ctx, each.stored)
	if err != nil {
		hosted.logger.Error("say why a schedule waits", "schedule", each.stored.ID, "error", err)
	}
	if err != nil || !saved {
		return each, false
	}
	each.stored.Revision++
	hosted.keep(each, false)
	hosted.logger.Warn("a scheduled export waits for its owner to open Gridline", "schedule", each.stored.ID, "person", each.stored.Owner)
	event := scheduleEvent(model.AuditScheduleRun, each.schedule)
	event.Person, event.People, event.Restricted, event.Outcome = each.stored.Owner, nil, nil, reason
	hosted.app.audit.later(hosted.app.asRuled(event, each.schedule))
	return each, true
}

// sweep looks at every schedule once an hour: it says which are late with
// nobody's access here to run them, takes up changes made on other instances,
// and removes what was kept of schedules deleted long ago.
func (hosted *hostedSchedules) sweep() {
	ctx, cancel := context.WithTimeout(hosted.base, time.Minute)
	defer cancel()
	found, err := hosted.repository.ListActive(ctx, maximumHostedSchedules)
	if err != nil {
		hosted.logger.Error("look at the schedules", "error", err)
		return
	}
	now := hosted.now()
	all, waiting := map[string][]hostedSchedule{}, map[string][]hostedSchedule{}
	visited := map[string]time.Time{}
	for _, stored := range found {
		each, err := readSchedule(stored)
		if err != nil {
			hosted.logger.Error("a stored schedule is damaged; it does not run", "schedule", stored.ID, "error", err)
			continue
		}
		hosted.mu.Lock()
		owner := hosted.owners[stored.Owner]
		here := owner != nil && owner.access != nil
		if here {
			visited[stored.Owner] = owner.visited
		}
		busy := hosted.busy[stored.ID]
		hosted.mu.Unlock()
		if !busy && here {
			hosted.keep(each, false)
		} else if due, ok := dueSince(each.schedule, now); !busy && ok && now.Sub(due) > scheduleWaitGrace {
			if told, ok := hosted.wait(each); ok {
				each = told
				waiting[stored.Owner] = append(waiting[stored.Owner], each)
			}
		}
		all[stored.Owner] = append(all[stored.Owner], each)
	}
	for owner, schedules := range waiting {
		hosted.tellWaiting(owner, schedules, all[owner])
	}
	for owner, at := range visited {
		hosted.lookAtVisits(owner, at, all[owner])
	}
	if _, err := hosted.repository.DeleteEnded(ctx, now.Add(-endedSchedulesKept)); err != nil {
		hosted.logger.Error("remove deleted schedules' runs", "error", err)
	}
}

// runNow answers Run now on a hosted deployment.
func (hosted *hostedSchedules) runNow(w http.ResponseWriter, r *http.Request, schedule exportSchedule) {
	person := principalFrom(r.Context()).ID
	access, done := hosted.use(person)
	done()
	switch {
	case access == nil:
		hosted.lookAgain(person)
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Gridline is still opening the connections this schedule reads on; try again in a moment"})
	case !hosted.run(schedule.ID, person, true):
		writeJSON(w, http.StatusConflict, map[string]string{"error": "it is running already, or other schedules are; try again in a moment"})
	default:
		w.WriteHeader(http.StatusAccepted)
	}
}
