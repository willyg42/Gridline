package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"sync"
	"time"
	"unicode/utf8"
	// The zones are in the binary: a container image may have none.
	_ "time/tzdata"

	"github.com/willyg42/gridline/internal/model"
)

// zones are the time zones read so far: a schedule's is asked for often.
var zones sync.Map

// zone is where a schedule's time is told: the zone it was made in, on a
// hosted deployment, whose own clock says nothing to its people; nil where it
// is this computer's.
func (schedule exportSchedule) zone() *time.Location {
	if schedule.Zone == "" {
		return nil
	}
	if known, ok := zones.Load(schedule.Zone); ok {
		return known.(*time.Location)
	}
	location, err := time.LoadLocation(schedule.Zone)
	if err != nil {
		return nil
	}
	zones.Store(schedule.Zone, location)
	return location
}

// maximumPauseReason is the most characters a reviewer's reason holds.
const maximumPauseReason = 300

// cleanPauseReason is a reviewer's reason as one plain line, or why it cannot
// be kept.
func cleanPauseReason(text string) (string, error) {
	cleaned := model.PlainName(text)
	if utf8.RuneCountInString(cleaned) > maximumPauseReason {
		return "", fmt.Errorf("keep the reason to %d characters", maximumPauseReason)
	}
	return cleaned, nil
}

// pauseReasonText ends "paused by CARLA" with the reason given, if any.
func pauseReasonText(schedule exportSchedule) string {
	if schedule.PauseReason == "" {
		return ""
	}
	return " (\"" + schedule.PauseReason + "\")"
}

// reviewerPause refuses to resume a schedule a reviewer paused until its owner
// says they have seen that: a page opened before the pause does not show it.
type reviewerPause struct{ schedule exportSchedule }

func (refused reviewerPause) Error() string {
	return refused.schedule.PausedBy + ", who reviews the audit log, paused this scheduled export" + pauseReasonText(refused.schedule) + ". Confirm that you want to resume it"
}

// pause stops a schedule's runs until it is resumed; a time that passes
// meanwhile is not made up for. seen names the reviewer whose pause its owner
// was shown and confirms to end.
func (store *scheduleStore) pause(id string, paused bool, seen string) (exportSchedule, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	index := slices.IndexFunc(store.schedules, func(schedule exportSchedule) bool { return schedule.ID == id })
	if index < 0 {
		return exportSchedule{}, errScheduleGone
	}
	schedule := &store.schedules[index]
	if schedule.Paused == paused {
		return *schedule, nil
	}
	if schedule.PausedBy != "" && seen != schedule.PausedBy {
		return exportSchedule{}, reviewerPause{*schedule}
	}
	before := *schedule
	schedule.Paused, schedule.PausedBy, schedule.PauseReason, schedule.Waiting = paused, "", "", ""
	if !paused {
		schedule.Retimed = store.now()
	}
	if err := store.saveLocked(); err != nil {
		*schedule = before
		return exportSchedule{}, err
	}
	return *schedule, nil
}

func (app application) handlePauseSchedule(w http.ResponseWriter, r *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	var request struct {
		Paused *bool `json:"paused"`
		// PausedBy is the reviewer whose pause the person confirms to end.
		PausedBy string `json:"pausedBy"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, mailRequestMaxBytes)).Decode(&request); err != nil || request.Paused == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "say whether to pause the schedule"})
		return
	}
	saved, err := app.schedules.pause(r.PathValue("id"), *request.Paused, request.PausedBy)
	if refused, ok := errors.AsType[reviewerPause](err); ok {
		writeJSON(w, http.StatusConflict, map[string]string{"error": refused.Error(), "pausedBy": refused.schedule.PausedBy, "pauseReason": refused.schedule.PauseReason})
		return
	}
	app.writeScheduleChange(w, saved, err)
}
