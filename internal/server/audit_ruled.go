package server

import (
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// A schedule keeps the columns it was made with, and a restriction for everyone
// takes them out of what each run reads. The log says what went: the columns
// sent, and apart from them those the table's rules kept back, and whose rule
// that was.

// forEveryone says, by column key, which of a source's columns are restricted
// for everyone and by whom: "restricted for everyone by CARLA on 2026-12-30".
func (app application) forEveryone(source string) map[string]string {
	if app.rules == nil || source == "" {
		return nil
	}
	changes, err := app.rules.restricted(source)
	if err != nil {
		return nil
	}
	out := map[string]string{}
	for _, change := range changes {
		text := "restricted for everyone"
		if change.By != "" {
			text += " by " + model.PlainName(change.By)
		}
		if !change.At.IsZero() {
			text += " on " + change.At.UTC().Format("2006-01-02")
		}
		out[change.Column] = text
	}
	return out
}

// asRuled is a schedule's event as the table rules leave it: the columns they
// keep back are not listed as sent, and are named with their rule.
func (app application) asRuled(event model.AuditEvent, schedule exportSchedule) model.AuditEvent {
	if app.rules == nil || len(event.Columns) == 0 || schedule.heldBack() {
		return event
	}
	var kept []string
	for _, part := range scheduleParts(schedule.sending()) {
		ticket := auditTicket(part.request)
		sources := []string{ticket.Spec.Source}
		if part.request.Report != nil {
			sources = part.request.Report.sources()
		} else if ticket.Pivot != nil {
			sources = []string{ticket.Pivot.Source}
		}
		calculated := ticket.Spec.CalculatedColumns
		if ticket.Pivot != nil {
			calculated = ticket.Pivot.CalculatedColumns
		}
		for _, source := range sources {
			rules := app.forEveryone(source)
			if len(rules) == 0 {
				continue
			}
			withheld, err := app.rules.Withheld(source)
			if err != nil {
				continue
			}
			for _, column := range withheld {
				one := model.NewWithholding([]model.WithheldColumn{column})
				_, without := one.Calculated(calculated)
				names := auditCalculated(ticket)
				removed := false
				event.Columns = slices.DeleteFunc(event.Columns, func(name string) bool {
					gone := one.Restricts(name)
					for key, label := range names {
						gone = gone || (name == label+" (calculated)" && without.Restricts(key))
					}
					removed = removed || gone
					return gone
				})
				if !removed {
					continue
				}
				event.Restricted = slices.DeleteFunc(event.Restricted, func(line string) bool {
					return strings.Contains(line, column.Key+": ")
				})
				kept = appendNew(kept, []string{firstNonEmpty(column.Label, column.Key) + ": left out, " + rules[column.Key]})
			}
		}
	}
	if len(kept) > 0 {
		event.Restricted = append(event.Restricted, kept...)
		event.Detail = strings.TrimSuffix(event.Detail, ".") + ". Not sent: " + strings.Join(kept, "; ")
	}
	return event
}
