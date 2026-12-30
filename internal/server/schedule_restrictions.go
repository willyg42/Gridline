package server

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// A column restricted after a schedule was made: the schedule goes on sending
// what it was made with until the column is taken out of it, but its card, its
// files and its emails say so from then on, and no longer give the value of a
// filter on the column.

// scheduleRestricted is how one part of a schedule (its own export, or a
// sheet of its pack) uses the restricted columns.
type scheduleRestricted struct {
	// Sheet is an added sheet's name; empty for the schedule's own export.
	Sheet string                `json:"sheet,omitempty"`
	Uses  []restrictedColumnUse `json:"uses"`
	// TakenOut is what a restriction took out of it besides the column.
	TakenOut *model.RestrictedTakenOut `json:"takenOut,omitempty"`
}

// restrictedParts are the parts of a schedule that use a restricted column.
// Fields are named by their keys: a listing asks the warehouse nothing.
func restrictedParts(schedule exportSchedule) []scheduleRestricted {
	var out []scheduleRestricted
	add := func(name string, request exportRequest) {
		// A report leaves a restricted column's figures out instead of using it.
		if request.Report != nil {
			return
		}
		spec, err := scheduledSpec(request)
		if err != nil {
			return
		}
		ticket := model.ExportTicket{Spec: spec, Pivot: request.Pivot, MeasureNames: request.MeasureNames, PivotOptions: request.PivotOptions, Labels: map[string]string{},
			RestrictedColumns: request.RestrictedColumns, RestrictedCompared: request.RestrictedCompared, TakenOut: request.TakenOut}
		calculated := spec.CalculatedColumns
		if request.Pivot != nil {
			calculated = request.Pivot.CalculatedColumns
		}
		for _, column := range calculated {
			ticket.Labels[column.Key] = column.Name
		}
		ticket = withoutRestrictedValues(ticket)
		part := scheduleRestricted{Sheet: name, Uses: restrictedUseOf(ticket).Uses}
		if takenOutText(ticket) != "" {
			taken := takenOutNow(ticket)
			part.TakenOut = &taken
		}
		if len(part.Uses) > 0 || part.TakenOut != nil {
			out = append(out, part)
		}
	}
	// One held back sends nothing.
	if !schedule.LeftOut.held() {
		add("", schedule.Request)
	}
	for _, sheet := range schedule.Sheets {
		if sheet.LeftOut.held() {
			continue
		}
		add(sheet.Name, sheet.Request)
	}
	return out
}

// withRestriction is a request once columns of a table are restricted, or
// their restriction lifted, and whether that changes it. A view that has one
// of them goes on writing it, and is known to (RestrictedKept).
func (request exportRequest) withRestriction(source string, restrict, lift []string) (exportRequest, bool) {
	changed := false
	if request.Report != nil {
		report, reportChanged := request.Report.withRestriction(source, restrict, lift)
		request.Report = report
		return request, reportChanged
	}
	if strings.EqualFold(requestSource(request), source) {
		// A view saved with a column it already leaves out does not begin to
		// send it when the restriction goes.
		if request.Pivot == nil {
			if spec, err := scheduledSpec(request); err == nil {
				request.QuerySpec = spec
			}
		}
		for _, key := range restrict {
			if slices.Contains(request.RestrictedColumns, key) || len(request.RestrictedColumns) >= maximumRestrictedNamed {
				continue
			}
			changed = true
			request.RestrictedColumns = append(slices.Clone(request.RestrictedColumns), key)
			request.RestrictedLeftOut++
			if request.Pivot == nil && (len(request.Columns) == 0 || slices.Contains(request.Columns, key)) {
				request.RestrictedKept = append(slices.Clone(request.RestrictedKept), key)
			}
		}
		for _, key := range lift {
			if !slices.Contains(request.RestrictedColumns, key) {
				continue
			}
			changed = true
			request.RestrictedColumns = without(request.RestrictedColumns, key)
			request.RestrictedKept = without(request.RestrictedKept, key)
			request.RestrictedLeftOut = max(0, request.RestrictedLeftOut-1)
		}
	}
	if compare := request.PivotOptions.Compare; request.Pivot != nil && compare != nil && strings.EqualFold(compare.Source, source) {
		for _, key := range restrict {
			if !slices.Contains(request.RestrictedCompared, key) && len(request.RestrictedCompared) < maximumRestrictedNamed {
				changed = true
				request.RestrictedCompared = append(slices.Clone(request.RestrictedCompared), key)
			}
		}
		for _, key := range lift {
			if slices.Contains(request.RestrictedCompared, key) {
				changed = true
				request.RestrictedCompared = without(request.RestrictedCompared, key)
			}
		}
	}
	return request, changed
}

func without(keys []string, key string) []string {
	return slices.DeleteFunc(slices.Clone(keys), func(each string) bool { return each == key })
}

// restrict notes on every schedule of a connection that columns of a table
// are restricted, or no longer are.
func (store *scheduleStore) restrict(connection, source string, restrict, lift []string) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	before := store.schedules
	store.schedules = slices.Clone(before)
	any := false
	for index := range store.schedules {
		schedule := &store.schedules[index]
		if schedule.Connection != connection {
			continue
		}
		request, changed := schedule.Request.withRestriction(source, restrict, lift)
		schedule.Request = request
		leftOut, leftChanged := schedule.LeftOut.withRestriction(source, restrict, lift)
		schedule.LeftOut, changed = leftOut, changed || leftChanged
		schedule.Sheets = slices.Clone(schedule.Sheets)
		for at := range schedule.Sheets {
			sheet, sheetChanged := schedule.Sheets[at].Request.withRestriction(source, restrict, lift)
			schedule.Sheets[at].Request = sheet
			leftOut, leftChanged := schedule.Sheets[at].LeftOut.withRestriction(source, restrict, lift)
			schedule.Sheets[at].LeftOut = leftOut
			changed = changed || sheetChanged || leftChanged
		}
		any = any || changed
	}
	if !any {
		store.schedules = before
		return nil
	}
	if err := store.saveLocked(); err != nil {
		store.schedules = before
		return err
	}
	return nil
}

// hideSmallGroups notes on every report sheet's schedule of a connection that
// a table's small groups are hidden now. Lifting it changes no schedule.
func (store *scheduleStore) hideSmallGroups(connection, source string, below int) error {
	store.mu.Lock()
	defer store.mu.Unlock()
	before := store.schedules
	store.schedules = slices.Clone(before)
	any := false
	for index := range store.schedules {
		schedule := &store.schedules[index]
		if schedule.Connection != connection || schedule.Request.Report == nil {
			continue
		}
		report, changed := schedule.Request.Report.withSmallGroupsHidden(source, below)
		schedule.Request.Report, any = report, any || changed
	}
	if !any {
		store.schedules = before
		return nil
	}
	if err := store.saveLocked(); err != nil {
		store.schedules = before
		return err
	}
	return nil
}

// handleScheduleRestrictions takes the columns of a table restricted in the
// workbook, or no longer restricted, for the schedules that read it.
func (app application) handleScheduleRestrictions(w http.ResponseWriter, r *http.Request) {
	if app.schedulesUnavailable(w) {
		return
	}
	var request struct {
		Source   string   `json:"source"`
		Restrict []string `json:"restrict"`
		Lift     []string `json:"lift"`
		// HideSmallGroups says a pivot of the table hides small groups now.
		HideSmallGroups bool `json:"hideSmallGroups"`
		HideBelow       int  `json:"hideBelow"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, mailRequestMaxBytes)).Decode(&request); err != nil || strings.TrimSpace(request.Source) == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name the table and the columns restricted"})
		return
	}
	if connectionFrom(r.Context()) != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "scheduled exports run on the workbook's main connection"})
		return
	}
	if err := app.schedules.restrict(app.scheduleConnection(), request.Source, restrictedKeys(request.Restrict), restrictedKeys(request.Lift)); err != nil {
		app.logger.Error("note a restriction on scheduled exports", "error", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the scheduled exports could not be saved"})
		return
	}
	if request.HideSmallGroups {
		if err := app.schedules.hideSmallGroups(app.scheduleConnection(), request.Source, min(max(request.HideBelow, 0), 1000)); err != nil {
			app.logger.Error("note small-group hiding on scheduled exports", "error", err)
			writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the scheduled exports could not be saved"})
			return
		}
	}
	w.WriteHeader(http.StatusNoContent)
}
