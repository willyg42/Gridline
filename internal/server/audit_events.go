package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

func workbookEvent(action string, workbook model.Workbook, detail string) model.AuditEvent {
	return model.AuditEvent{Action: action, Subject: workbook.Name, SubjectID: workbook.ID, Detail: detail}
}

// sharedOpenEvent describes somebody opening a workbook another person shares
// with them.
func sharedOpenEvent(person string, workbook model.Workbook, detail string) model.AuditEvent {
	event := workbookEvent(model.AuditWorkbookOpen, workbook, "Shared by "+workbook.Owner+detail)
	event.Person = person
	return event
}

// restrictionEvent begins the event of a restriction with the workbook it is
// made or lifted in. A viewer's change is never saved, so it is said to be in
// their own view.
func (app application) restrictionEvent(r *http.Request, id string) model.AuditEvent {
	if app.workbooks == nil {
		return model.AuditEvent{}
	}
	workbook, role, found, err := app.workbooks.open(r.Context(), id, principalFrom(r.Context()).ID)
	switch {
	case err != nil:
		app.logger.Error("name the workbook of a restriction", "error", err)
		return model.AuditEvent{Detail: "The workbook's name could not be read"}
	case !found:
		return model.AuditEvent{Detail: "In a workbook not saved on the server"}
	case role == workbookViewer:
		return workbookEvent("", workbook, "Only in their own view of "+workbook.Owner+"'s workbook")
	}
	return workbookEvent("", workbook, "")
}

// shareEvent describes a change of whom a workbook is shared with, and
// whether it lets anyone new in. No change gives no event.
func (app application) shareEvent(ctx context.Context, workbook model.Workbook, people []string) (model.AuditEvent, bool, error) {
	if app.audit == nil {
		return model.AuditEvent{}, false, nil
	}
	before, err := app.workbooks.repository.Shares(ctx, workbook.ID)
	if err != nil {
		return model.AuditEvent{}, false, err
	}
	missing := func(from, in []string) []string {
		return slices.DeleteFunc(slices.Clone(from), func(person string) bool {
			return slices.ContainsFunc(in, func(each string) bool { return strings.EqualFold(each, person) })
		})
	}
	added, dropped := missing(people, before), missing(before, people)
	var detail []string
	if len(added) > 0 {
		detail = append(detail, "Now also shared with "+strings.Join(added, ", "))
	}
	if len(dropped) > 0 {
		detail = append(detail, "No longer shared with "+strings.Join(dropped, ", "))
	}
	if len(detail) == 0 {
		return model.AuditEvent{}, false, nil
	}
	event := workbookEvent(model.AuditWorkbookShare, workbook, strings.Join(detail, ". "))
	event.People = people
	return event, len(added) > 0, nil
}

// RecordStart writes to the audit log that the server started and with which
// settings, as those are changed only by starting it again. A hosted server
// that cannot write its audit log does not start.
func (runtime Runtime) RecordStart(version string) error {
	log := runtime.app.audit
	if log == nil {
		return nil
	}
	reviewers := "nobody: each person sees only their own events"
	if len(log.reviewers) > 0 {
		reviewers = strings.Join(log.reviewers, ", ")
	}
	detail := "Audit log reviewers: " + reviewers
	if runtime.app.hosted != nil {
		detail += ". Scheduled exports are on"
	}
	if mail := runtime.app.mail; mail != nil && mail.operator != nil {
		config := mail.operator
		detail += fmt.Sprintf(". Email through %s:%d from %s", config.settings.Host, config.settings.Port, config.settings.From)
		if len(config.domains) > 0 {
			detail += ", only to " + strings.Join(config.domains, ", ")
		}
	}
	event := model.AuditEvent{Person: "Gridline", Action: model.AuditSettings, Subject: "Server started, version " + version, Detail: detail}
	if err := log.first(context.Background(), event); err != nil {
		return errors.New("the table named by GRIDLINE_AUDIT_TABLE cannot be written; the error is in the log above")
	}
	return nil
}
