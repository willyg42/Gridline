package model

import (
	"context"
	"strings"
	"time"
)

// An AuditEvent is one line of the shared audit log of a hosted deployment:
// who did what, when, to which table and columns. It never holds a cell's
// value, a filter's value, a credential or the text of a message. See
// docs/hosted-schedules-and-audit.md.
type AuditEvent struct {
	ID string    `json:"id"`
	At time.Time `json:"at"`
	// Person is the verified person who did it, or whose schedule ran.
	Person string `json:"person"`
	Action string `json:"action"`
	// Subject names what it was done to: a schedule, a workbook or a file.
	Subject   string `json:"subject,omitempty"`
	SubjectID string `json:"subjectId,omitempty"`
	// Source is the table read, and Columns its columns: by key, or by name
	// for a calculated one.
	Source  string   `json:"source,omitempty"`
	Columns []string `json:"columns,omitempty"`
	// Restricted says of each restricted column whose values were sent, or can
	// be worked out from what was, how: "pay: Pay copy is built from it". A
	// schedule's pause and resume name those it sends when it runs.
	Restricted []string `json:"restricted,omitempty"`
	// People are the email addresses a file was sent to, or the people a
	// workbook is shared with.
	People []string `json:"people,omitempty"`
	// Detail says the rest in words the server wrote.
	Detail  string `json:"detail,omitempty"`
	Outcome string `json:"outcome,omitempty"`
	Rows    *int64 `json:"rows,omitempty"`
	QueryID string `json:"queryId,omitempty"`
}

// What an audit event records.
const (
	AuditRestrict       = "column.restrict"
	AuditLift           = "column.lift"
	AuditScheduleCreate = "schedule.create"
	AuditScheduleChange = "schedule.change"
	AuditSchedulePause  = "schedule.pause"
	AuditScheduleResume = "schedule.resume"
	AuditScheduleDelete = "schedule.delete"
	AuditScheduleRun    = "schedule.run"
	AuditScheduleSend   = "schedule.send"
	AuditExportAsk      = "export.ask"
	AuditExportFinish   = "export.finish"
	AuditWorkbookShare  = "workbook.share"
	AuditWorkbookOpen   = "workbook.open"
	AuditWorkbookDelete = "workbook.delete"
	AuditWorkbookBack   = "workbook.restore"
	AuditSendRefuse     = "send.refuse"
	AuditLogFile        = "audit.export"
	AuditSettings       = "settings.change"
	AuditNotDone        = "not.done"
)

// AuditActions are all of them, for checking a filter.
var AuditActions = []string{
	AuditRestrict, AuditLift, AuditScheduleCreate, AuditScheduleChange, AuditSchedulePause, AuditScheduleResume, AuditScheduleDelete,
	AuditScheduleRun, AuditScheduleSend, AuditSendRefuse, AuditExportAsk, AuditExportFinish, AuditWorkbookShare, AuditWorkbookOpen, AuditWorkbookDelete, AuditWorkbookBack, AuditLogFile, AuditSettings, AuditNotDone,
}

// An AuditFilter chooses events, newest first. Person and Source match part
// of the name without regard to case; Only, when set, is the one person whose
// events may be returned at all. Before continues after an event already read.
type AuditFilter struct {
	Only   string
	Person string
	Action string
	Source string
	// Restricted asks for the events that say a restricted column was used.
	Restricted bool
	From, To   time.Time
	BeforeAt   time.Time
	BeforeID   string
	Limit      int
}

// Matches says whether an event passes the filter, for adapters that keep
// events themselves.
func (filter AuditFilter) Matches(event AuditEvent) bool {
	holds := func(text, part string) bool {
		return part == "" || strings.Contains(strings.ToUpper(text), strings.ToUpper(part))
	}
	switch {
	case filter.Only != "" && event.Person != filter.Only,
		!holds(event.Person, filter.Person), !holds(event.Source, filter.Source),
		filter.Action != "" && event.Action != filter.Action,
		filter.Restricted && len(event.Restricted) == 0,
		!filter.From.IsZero() && event.At.Before(filter.From),
		!filter.To.IsZero() && !event.At.Before(filter.To):
		return false
	}
	if filter.BeforeAt.IsZero() {
		return true
	}
	return event.At.Before(filter.BeforeAt) || event.At.Equal(filter.BeforeAt) && event.ID < filter.BeforeID
}

// AuditRepository keeps the audit log. It is append-only: there is no way to
// change or delete an event through it.
type AuditRepository interface {
	Append(ctx context.Context, event AuditEvent) error
	// List returns at most filter.Limit events, newest first (by time, then ID).
	List(ctx context.Context, filter AuditFilter) ([]AuditEvent, error)
}
