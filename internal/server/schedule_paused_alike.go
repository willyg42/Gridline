package server

import (
	"net/http"
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// A reviewer pauses a schedule for what it sends and to whom. Its owner can
// make another that sends the same table to the same address: that is not
// blocked, as the reason may not hold for it, but the owner is asked first,
// and the audit log names the paused one so the reviewer sees it.

// pausedAlike is a schedule a reviewer paused, and what another shares with it.
type pausedAlike struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	PausedBy    string `json:"pausedBy"`
	PauseReason string `json:"pauseReason,omitempty"`
	// Sources are the tables both read, and To the addresses both email.
	Sources []string `json:"sources"`
	To      []string `json:"to"`
}

// pausedAlikes are those of a person's schedules that a reviewer paused and
// that send a table to an address `schedule` sends it to as well.
func pausedAlikes(schedule exportSchedule, schedules []exportSchedule) []pausedAlike {
	sources := func(schedule exportSchedule) []string {
		var out []string
		for _, part := range scheduleParts(schedule) {
			if report := part.request.Report; report != nil {
				out = appendNew(out, report.sources())
			} else if source := requestSource(part.request); source != "" {
				out = appendNew(out, []string{source})
			}
		}
		return out
	}
	both := func(these, those []string) []string {
		var out []string
		for _, each := range these {
			if slices.ContainsFunc(those, func(other string) bool { return strings.EqualFold(each, other) }) {
				out = append(out, each)
			}
		}
		return out
	}
	var found []pausedAlike
	for _, paused := range schedules {
		if !paused.Paused || paused.PausedBy == "" || paused.ID == schedule.ID {
			continue
		}
		shared, to := both(sources(schedule), sources(paused)), both(bareAddresses(schedule.EmailTo), bareAddresses(paused.EmailTo))
		if len(shared) > 0 && len(to) > 0 {
			found = append(found, pausedAlike{ID: paused.ID, Name: paused.Name, PausedBy: paused.PausedBy, PauseReason: paused.PauseReason, Sources: shared, To: to})
		}
	}
	return found
}

// newPausedAlikes leaves out those that `before`, the schedule as it was,
// was like already.
func newPausedAlikes(before, after exportSchedule, schedules []exportSchedule) []pausedAlike {
	known := pausedAlikes(before, schedules)
	return slices.DeleteFunc(pausedAlikes(after, schedules), func(each pausedAlike) bool {
		return slices.ContainsFunc(known, func(other pausedAlike) bool { return other.ID == each.ID })
	})
}

// asksAboutPaused answers a change that would send what a reviewer paused to
// the same address again, until the person says they have seen each of them
// (`seen`, by ID). It says whether it answered.
func (app application) asksAboutPaused(w http.ResponseWriter, before, after exportSchedule, seen []string) bool {
	if app.hosted == nil {
		return false
	}
	left := slices.DeleteFunc(newPausedAlikes(before, after, app.schedules.list()), func(each pausedAlike) bool { return slices.Contains(seen, each.ID) })
	if len(left) == 0 {
		return false
	}
	first := left[0]
	writeJSON(w, http.StatusConflict, map[string]any{
		"error":       first.PausedBy + ", who reviews the audit log, paused " + first.Name + ", which sends " + strings.Join(first.Sources, ", ") + " to " + strings.Join(first.To, ", ") + ". Confirm that you want to send it there again",
		"pausedAlike": left,
	})
	return true
}

// linkPaused adds to the event of a schedule made or changed that it sends
// what a reviewer had paused.
func linkPaused(event model.AuditEvent, before, after exportSchedule, schedules []exportSchedule) model.AuditEvent {
	if event.Action != model.AuditScheduleCreate && event.Action != model.AuditScheduleChange {
		return event
	}
	for _, each := range newPausedAlikes(before, after, schedules) {
		text := "Sends " + strings.Join(each.Sources, ", ") + " to " + strings.Join(each.To, ", ") + ", as " + each.Name + " (schedule ID " + each.ID + ") did until " + each.PausedBy + ", who reviews the audit log, paused it"
		if each.PauseReason != "" {
			text += ". Reason they gave: " + each.PauseReason
		}
		// First, so that a long list of changes does not cut it off.
		event.Detail = strings.TrimSuffix(text, ".") + ". " + event.Detail
	}
	return event
}
