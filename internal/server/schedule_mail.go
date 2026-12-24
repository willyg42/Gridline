package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// setEmail changes whom a schedule emails its files to; none stops emailing.
func (store *scheduleStore) setEmail(id string, to []string) (exportSchedule, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	index := slices.IndexFunc(store.schedules, func(schedule exportSchedule) bool { return schedule.ID == id })
	if index < 0 {
		return exportSchedule{}, errScheduleGone
	}
	store.schedules[index].EmailTo = to
	if err := store.saveLocked(); err != nil {
		return exportSchedule{}, err
	}
	return store.schedules[index], nil
}

func (app application) handleScheduleEmail(w http.ResponseWriter, r *http.Request) {
	if app.schedulesUnavailable(w) || app.mailUnavailable(w) {
		return
	}
	var request struct {
		To []string `json:"to"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, mailRequestMaxBytes)).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "give the addresses to email"})
		return
	}
	to, err := cleanRecipients(request.To)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	saved, err := app.schedules.setEmail(r.PathValue("id"), to)
	app.writeScheduleChange(w, saved, err)
}

// emailScheduledFile sends a run's file to the schedule's people and says
// how that went, for the run log: whom it went to, or why it did not.
func (app application) emailScheduledFile(schedule exportSchedule, run scheduleRun, at time.Time) string {
	if app.mail == nil {
		return "Not emailed: email runs only when Gridline runs on your computer"
	}
	path := filepath.Join(app.schedules.folder, run.File)
	message := mailMessage{
		Subject: fmt.Sprintf("%s · %s", schedule.Name, at.Format("Mon 2 Jan 2006")),
	}
	var text strings.Builder
	fmt.Fprintf(&text, "%s, written by Gridline at %s.\n\n", schedule.Name, at.Format("15:04 on Monday 2 January 2006"))
	fmt.Fprintf(&text, "%s: %s rows from %s, on %s.\n", run.Outcome, groupDigits(run.Rows), scheduleSource(schedule), schedule.Connection)
	info, err := os.Stat(path)
	switch {
	case err != nil:
		app.logger.Error("scheduled file to email not found", "schedule", schedule.ID, "error", err)
		return "Not emailed: the file could not be read"
	case info.Size() > maximumMailAttachment:
		fmt.Fprintf(&text, "\nThe file, %s, is %s MB, too large to attach; it is in the scheduled exports folder on the computer that wrote it.\n", run.File, groupDigits(info.Size()>>20))
	default:
		data, err := os.ReadFile(path)
		if err != nil {
			app.logger.Error("scheduled file to email not read", "schedule", schedule.ID, "error", err)
			return "Not emailed: the file could not be read"
		}
		message.FileName, message.File = run.File, data
		fmt.Fprintf(&text, "\nThe file is attached: %s.\n", run.File)
	}
	if run.QueryID != "" {
		fmt.Fprintf(&text, "Warehouse query ID: %s\n", run.QueryID)
	}
	message.Text = text.String()
	if err := app.mail.deliver(context.Background(), schedule.EmailTo, message); err != nil {
		app.logger.Warn("scheduled file not emailed", "schedule", schedule.ID, "error", err)
		problem := mailProblem(err)
		if address := app.mail.address(); address != "" && !errors.Is(err, errNoMailServer) {
			// Where it tried, and where to look: the file itself was written.
			problem += " (" + address + "); check File › Scheduled exports › Email settings"
		}
		return "Not emailed: " + problem
	}
	return emailedText(schedule.EmailTo)
}

// emailedText names the people a file went to: each of up to three, or how many.
func emailedText(to []string) string {
	if len(to) <= 3 {
		return "Emailed to " + strings.Join(to, ", ")
	}
	return fmt.Sprintf("Emailed to %d people", len(to))
}
