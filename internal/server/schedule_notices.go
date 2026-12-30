package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// What a hosted deployment tells a schedule's owner by email, through the
// operator's mail server: that their schedules will soon wait because they have
// not opened Gridline for long, and that a run is waiting now. Neither holds
// any data. Nothing here keeps or renews anybody's access.

const (
	// lapseWarning is how long before kept access ends its owner is told.
	lapseWarning = 7 * 24 * time.Hour
	// seenStep is how old a schedule's note of its owner's last visit gets
	// before it is written again, so that an instance they did not come through
	// does not tell them they stayed away.
	seenStep = 24 * time.Hour
)

// noticeAddress is where an owner is told about a schedule: the address given
// for it, or their sign-in name where that is one.
func noticeAddress(schedule exportSchedule, owner string) string {
	if schedule.NoticeTo != "" {
		return schedule.NoticeTo
	}
	if plainAddress(owner) {
		return owner
	}
	return ""
}

// cleanNoticeAddress checks the address a schedule's notices go to, "" for none.
func (app application) cleanNoticeAddress(text string) (string, error) {
	list, err := cleanRecipients([]string{text})
	if err != nil || len(list) == 0 {
		return "", err
	}
	bare := bareAddresses(list)
	if len(bare) != 1 {
		return "", errors.New("give one address to be told at")
	}
	if app.mail != nil {
		if err := app.mail.allows(bare); err != nil {
			return "", err
		}
	}
	return bare[0], nil
}

func (schedule exportSchedule) runs() bool { return !schedule.Paused && !schedule.heldBack() }

func noticeDay(schedule exportSchedule, at time.Time) string {
	if zone := schedule.zone(); zone != nil {
		at = at.In(zone)
	}
	return at.Format("Monday 2 January")
}

// update stores what this file notes on a schedule, unless a run has it or it
// changed meanwhile.
func (hosted *hostedSchedules) update(each *hostedSchedule) bool {
	now := hosted.now()
	if each.stored.Holder != "" && each.stored.LeaseUntil.After(now) {
		return false
	}
	definition, err := json.Marshal(each.schedule)
	if err != nil {
		return false
	}
	each.stored.Definition, each.stored.UpdatedAt = definition, now.UTC()
	ctx, cancel := context.WithTimeout(context.Background(), scheduleStoreWait)
	defer cancel()
	saved, err := hosted.repository.Save(ctx, each.stored)
	if err != nil {
		hosted.logger.Error("note something on a schedule", "schedule", each.stored.ID, "error", err)
	}
	if err != nil || !saved {
		return false
	}
	each.stored.Revision++
	hosted.keep(*each, false)
	return true
}

// tell emails one notice about a person's schedules, once to each address they
// are told at, records it, and notes on each schedule what became of it.
// `done` says on a schedule that the notice went to an address.
func (hosted *hostedSchedules) tell(owner string, schedules []hostedSchedule, subject, opening, closing, about string, done func(exportSchedule, string) string) {
	addresses := map[string][]int{}
	for index, each := range schedules {
		to := noticeAddress(each.schedule, owner)
		addresses[to] = append(addresses[to], index)
	}
	for to, indexes := range addresses {
		var names strings.Builder
		for _, index := range indexes {
			fmt.Fprintf(&names, "  %s\n", mailLine(schedules[index].schedule.Name))
		}
		first := schedules[indexes[0]].schedule
		failure := hosted.sendNotice(owner, to, first, mailMessage{Subject: subject, Text: opening + "\n\n" + names.String() + "\n" + closing + "\n"}, about)
		for _, index := range indexes {
			each := schedules[index]
			note := done(each.schedule, to)
			if failure != "" {
				note = "Gridline could not email you about it: " + failure
			}
			each.schedule.Notice, each.schedule.NoticeAt = note, hosted.now()
			hosted.update(&each)
		}
	}
}

// sendNotice emails a notice and records it in the audit log; "" when it went,
// else why not.
func (hosted *hostedSchedules) sendNotice(owner, to string, about exportSchedule, message mailMessage, detail string) string {
	event := model.AuditEvent{Person: owner, Action: model.AuditScheduleSend, Subject: about.Name, SubjectID: about.ID, Detail: detail}
	app := hosted.app
	failed := func(why string) string {
		event.Outcome = "Not emailed: " + why
		app.audit.later(event)
		return why
	}
	switch {
	case app.mail == nil:
		return failed("email is not set up here")
	case to == "":
		return failed("no address is given; add one with Edit")
	}
	event.People = []string{to}
	if err := app.mail.allows(event.People); err != nil {
		return failed(err.Error())
	}
	if err := app.audit.first(hosted.base, event); err != nil {
		hosted.logger.Error("a notice was not sent: the audit log cannot be written", "person", owner)
		return "the audit log cannot be written"
	}
	ctx, cancel := context.WithTimeout(hosted.base, scheduleStoreWait)
	defer cancel()
	if err := app.mail.deliver(ctx, event.People, message); err != nil {
		hosted.logger.Warn("a notice to a schedule's owner was not emailed", "person", owner, "error", err)
		return failed(strings.TrimPrefix(notEmailed(err), "Not emailed: "))
	}
	return ""
}

// tellWaiting emails an owner that runs wait for them, unless one of their
// schedules waited already: that message said they all do.
func (hosted *hostedSchedules) tellWaiting(owner string, waiting, all []hostedSchedule) {
	if len(waiting) == 0 || slices.ContainsFunc(all, func(each hostedSchedule) bool {
		return each.schedule.runs() && each.schedule.Waiting != "" && !slices.ContainsFunc(waiting, func(new hostedSchedule) bool { return new.stored.ID == each.stored.ID })
	}) {
		return
	}
	hosted.tell(owner, waiting, "Your scheduled exports are waiting for you",
		"A scheduled export of yours was due and has not run:",
		"Gridline can only read as you after you have opened it. Open Gridline once: a run that was missed then happens once, and your other schedules go on. Nothing was read or sent meanwhile.",
		"A message that a run waits for its owner; no data in it",
		func(schedule exportSchedule, to string) string {
			return "Emailed " + to + " on " + noticeDay(schedule, hosted.now()) + " that it waits for you"
		})
}

// lookAtVisits notes, on the schedules of a person whose access is here, when
// they last came, and emails them when that was so long ago that their access
// ends within lapseWarning. Once for each absence.
func (hosted *hostedSchedules) lookAtVisits(owner string, visited time.Time, all []hostedSchedule) {
	for _, each := range all {
		if each.schedule.Seen.After(visited) {
			visited = each.schedule.Seen
		}
	}
	var running []hostedSchedule
	told := false
	for _, each := range all {
		if each.schedule.runs() {
			running = append(running, each)
			told = told || !each.schedule.Warned.Before(visited)
		}
	}
	now, ends := hosted.now(), visited.Add(accessKeptFor)
	warn := !told && len(running) > 0 && !now.Before(ends.Add(-lapseWarning)) && now.Before(ends)
	var warned []hostedSchedule
	for _, each := range running {
		if !warn && visited.Sub(each.schedule.Seen) < seenStep {
			continue
		}
		each.schedule.Seen = visited
		if warn {
			each.schedule.Warned = now
		}
		// Another instance that saves first is the one that tells.
		if hosted.update(&each) && warn {
			warned = append(warned, each)
		}
	}
	if len(warned) == 0 {
		return
	}
	by := noticeDay(warned[0].schedule, ends)
	hosted.tell(owner, warned, "Open Gridline by "+by+" to keep your scheduled exports running",
		"You have not opened Gridline for a while. These scheduled exports of yours stop running after "+by+":",
		"Open Gridline once before then and they go on. Otherwise they wait, and nothing is read or sent, until you do.",
		"A message that the owner's schedules will soon wait; no data in it",
		func(schedule exportSchedule, to string) string {
			return "Emailed " + to + " on " + noticeDay(schedule, now) + " that it would wait after " + by
		})
}
