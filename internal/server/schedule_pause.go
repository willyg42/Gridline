package server

import (
	"encoding/json"
	"net/http"
	"slices"
	"sync"
	"time"
	// The zones are in the binary: a container image may have none.
	_ "time/tzdata"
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

// pause stops a schedule's runs until it is resumed; a time that passes
// meanwhile is not made up for.
func (store *scheduleStore) pause(id string, paused bool) (exportSchedule, error) {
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
	before := *schedule
	schedule.Paused, schedule.PausedBy, schedule.Waiting = paused, "", ""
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
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, mailRequestMaxBytes)).Decode(&request); err != nil || request.Paused == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "say whether to pause the schedule"})
		return
	}
	saved, err := app.schedules.pause(r.PathValue("id"), *request.Paused)
	app.writeScheduleChange(w, saved, err)
}
