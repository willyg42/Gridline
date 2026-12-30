package server

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// What a reader of the audit log can do from it: take a list of events away as
// a file, and, for a reviewer, hold back somebody's schedule.

// auditFileMost is how many events one file has: the newest that match.
const auditFileMost = 10000

// auditActionNames are the actions as the page names them
// (web/app/audit-log-model.js; a test holds the two together).
var auditActionNames = map[string]string{
	model.AuditRestrict:       "Column restricted",
	model.AuditLift:           "Restriction lifted",
	model.AuditScheduleCreate: "Schedule created",
	model.AuditScheduleChange: "Schedule changed",
	model.AuditSchedulePause:  "Schedule paused",
	model.AuditScheduleResume: "Schedule resumed",
	model.AuditScheduleDelete: "Schedule deleted",
	model.AuditScheduleRun:    "Schedule ran",
	model.AuditScheduleSend:   "Schedule sending email",
	model.AuditSendRefuse:     "Email refused",
	model.AuditExportAsk:      "Export asked for",
	model.AuditExportFinish:   "Export finished",
	model.AuditWorkbookShare:  "Workbook sharing changed",
	model.AuditWorkbookOpen:   "Shared workbook opened",
	model.AuditWorkbookDelete: "Workbook deleted",
	model.AuditWorkbookBack:   "Workbook restored",
	model.AuditLogFile:        "Audit log taken as a file",
	model.AuditSettings:       "Settings",
	model.AuditNotDone:        "Logged but not done",
}

// auditFilterText names the filters a file was made with. What was typed to
// find a person or a table is not repeated.
func auditFilterText(filter model.AuditFilter) string {
	var parts []string
	add := func(holds bool, text string) {
		if holds {
			parts = append(parts, text)
		}
	}
	add(filter.Only != "", "their own events")
	add(filter.Person != "", "a person")
	add(filter.Action != "", auditActionNames[filter.Action])
	add(filter.Source != "", "a table")
	add(filter.Restricted, "restricted columns used")
	add(!filter.From.IsZero(), "from "+filter.From.UTC().Format("2006-01-02 15:04 UTC"))
	add(!filter.To.IsZero(), "before "+filter.To.UTC().Format("2006-01-02 15:04 UTC"))
	if len(parts) == 0 {
		return "every event"
	}
	return "filtered by " + strings.Join(parts, ", ")
}

// handleAuditFile gives the events that match as a CSV file. That is an
// export like another: written to the log before it is given, and refused when
// it cannot be.
func (app application) handleAuditFile(w http.ResponseWriter, r *http.Request) {
	if app.audit == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": auditNotKept})
		return
	}
	filter, _, err := app.auditFilterFor(r)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	filter.Limit, filter.BeforeAt, filter.BeforeID = auditFileMost+1, time.Time{}, ""
	events, err := app.audit.repository.List(r.Context(), filter)
	if err != nil {
		app.logger.Error("read the audit log", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the audit log cannot be read right now; try again shortly"})
		return
	}
	more := len(events) > auditFileMost
	if more {
		events = events[:auditFileMost]
	}
	detail := "CSV file of events, " + auditFilterText(filter)
	if more {
		detail += fmt.Sprintf("; the newest %s, as there are more", groupDigits(auditFileMost))
	}
	name := "Audit log " + app.audit.now().UTC().Format("2006-01-02 1504") + ".csv"
	rows := int64(len(events))
	if !app.auditFirst(w, r, model.AuditEvent{Action: model.AuditLogFile, Subject: name, Detail: detail, Rows: &rows}) {
		return
	}
	body, err := auditCSV(events)
	if err != nil {
		app.logger.Error("write the audit log's file", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "the file could not be written"})
		return
	}
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+name+`"`)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Gridline-Events", strconv.Itoa(len(events)))
	if more {
		w.Header().Set("X-Gridline-More", "1")
	}
	_, _ = w.Write(body)
}

// auditCSV writes events a line each. A name that begins as a formula does is
// kept as text, as in every file of rows.
func auditCSV(events []model.AuditEvent) ([]byte, error) {
	var out bytes.Buffer
	out.WriteString("\ufeff")
	writer := csv.NewWriter(&out)
	writer.UseCRLF = true
	_ = writer.Write([]string{"Time (UTC)", "Person", "Action", "Name", "Name ID", "Tables", "Columns", "Restricted columns used", "People", "Detail", "Outcome", "Rows", "Query ID", "Event ID"})
	for _, event := range events {
		rows := ""
		if event.Rows != nil {
			rows = strconv.FormatInt(*event.Rows, 10)
		}
		line := []string{event.At.UTC().Format("2006-01-02 15:04:05"), event.Person, firstNonEmpty(auditActionNames[event.Action], event.Action), event.Subject, event.SubjectID, event.Source,
			strings.Join(event.Columns, "; "), strings.Join(event.Restricted, " | "), strings.Join(event.People, "; "), event.Detail, event.Outcome, rows, event.QueryID, event.ID}
		for index := range line {
			line[index] = neutralizeCSV(line[index], "text")
		}
		_ = writer.Write(line)
	}
	writer.Flush()
	return out.Bytes(), writer.Error()
}

// handleReviewerPause lets a reviewer hold back a schedule of somebody else's
// that they found in the log. It can only be paused: seeing it, changing it,
// running it and resuming it stay its owner's. Holding back is never refused
// for the log's sake.
func (app application) handleReviewerPause(w http.ResponseWriter, r *http.Request) {
	if app.audit == nil || app.hosted == nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "this server keeps no scheduled exports"})
		return
	}
	reviewer := principalFrom(r.Context()).ID
	if !app.audit.reviews(reviewer) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "only the people named to review the audit log can pause somebody else's schedule"})
		return
	}
	var request struct {
		Reason string `json:"reason"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, mailRequestMaxBytes)).Decode(&request); err != nil && !errors.Is(err, io.EOF) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "the reason could not be read"})
		return
	}
	reason, err := cleanPauseReason(request.Reason)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	hosted := app.hosted
	for range scheduleSaveTries {
		stored, found, err := hosted.repository.Get(r.Context(), r.PathValue("id"))
		if err == nil && (!found || stored.DeletedAt != nil) {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "that schedule was deleted; it does not run any more"})
			return
		}
		var each hostedSchedule
		if err == nil {
			each, err = readSchedule(stored)
		}
		if err == nil && each.schedule.Paused {
			writeJSON(w, http.StatusConflict, map[string]string{"error": "that schedule is paused already"})
			return
		}
		saved := false
		if err == nil {
			each.schedule.Paused, each.schedule.PausedBy, each.schedule.PauseReason, each.schedule.Waiting = true, reviewer, reason, ""
			each.stored.UpdatedAt = hosted.now().UTC()
			if each.stored.Definition, err = json.Marshal(each.schedule); err == nil {
				saved, err = hosted.repository.Save(r.Context(), each.stored)
			}
		}
		if err != nil {
			app.logger.Error("pause a schedule for a reviewer", "error", err)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the schedule could not be paused; try again shortly"})
			return
		}
		if !saved {
			continue
		}
		each.stored.Revision++
		hosted.keep(each, false)
		event := scheduleEvent(model.AuditSchedulePause, each.schedule)
		event.Person = reviewer
		event.Detail = "Paused by a reviewer of the audit log. The schedule is " + stored.Owner + "'s, who can resume it"
		if reason != "" {
			event.Detail += ". Reason: " + reason
		}
		app.audit.later(app.asRuled(event, each.schedule))
		w.WriteHeader(http.StatusNoContent)
		return
	}
	writeJSON(w, http.StatusConflict, map[string]string{"error": errScheduleConflict.Error() + "; try again"})
}
