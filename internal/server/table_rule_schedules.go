package server

import (
	"net/http"
	"slices"

	"github.com/willyg42/gridline/internal/model"
)

// Before a column is restricted for everyone, the steward is told which
// scheduled exports send or read it: everybody's, not only their own, since
// the restriction takes it out of all of them.

type affectedSchedule struct {
	Name string `json:"name"`
	// Owner is who made it, on a hosted deployment.
	Owner string `json:"owner,omitempty"`
}

func (app application) handleRuleSchedules(w http.ResponseWriter, r *http.Request) {
	refuse := func(status int, message string) { writeJSON(w, status, map[string]string{"error": message}) }
	source, column := r.URL.Query().Get("source"), r.URL.Query().Get("column")
	if !app.mayChangeRules(r.Context()) {
		refuse(http.StatusForbidden, "only a data steward can ask which schedules use a column")
		return
	}
	if source == "" || column == "" || len(source) > 800 || len(column) > 300 {
		refuse(http.StatusBadRequest, "name the table and the column")
		return
	}
	out := []affectedSchedule{}
	add := func(schedule exportSchedule, owner string) {
		if scheduleUsesColumn(schedule, source, column) {
			out = append(out, affectedSchedule{Name: schedule.Name, Owner: owner})
		}
	}
	switch {
	case app.hosted != nil:
		stored, err := app.hosted.repository.ListActive(r.Context(), maximumHostedSchedules)
		if err != nil {
			refuse(http.StatusServiceUnavailable, schedulesUnreadable)
			return
		}
		for _, each := range stored {
			if read, err := readSchedule(each); err == nil {
				add(read.schedule, each.Owner)
			}
		}
	case app.schedules != nil:
		for _, schedule := range app.schedules.list() {
			add(schedule, "")
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"schedules": out})
}

// scheduleUsesColumn says whether a schedule writes a column of a table, or
// filters or works anything out from it.
func scheduleUsesColumn(schedule exportSchedule, source, column string) bool {
	if schedule.heldBack() {
		return false
	}
	withheld := model.NewWithholding([]model.WithheldColumn{{Key: column}})
	for _, part := range scheduleParts(schedule.sending()) {
		ticket := auditTicket(part.request)
		sources := []string{ticket.Spec.Source}
		calculated := ticket.Spec.CalculatedColumns
		switch {
		case part.request.Report != nil:
			sources = part.request.Report.sources()
		case ticket.Pivot != nil:
			sources, calculated = []string{ticket.Pivot.Source}, ticket.Pivot.CalculatedColumns
		}
		if !slices.ContainsFunc(sources, func(each string) bool { return sameSource(each, source) }) {
			continue
		}
		columns := auditColumns(ticket)
		// A file of rows with no list of columns has every one of them.
		if len(columns) == 0 && ticket.Pivot == nil && part.request.Report == nil {
			return true
		}
		_, without := withheld.Calculated(calculated)
		names := auditCalculated(ticket)
		for _, filter := range auditFilters(ticket) {
			columns = append(columns, filter.column)
		}
		for _, name := range columns {
			if withheld.Restricts(name) {
				return true
			}
			for key, label := range names {
				if name == label+" (calculated)" && without.Restricts(key) {
					return true
				}
			}
		}
	}
	return false
}
