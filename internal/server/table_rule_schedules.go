package server

import (
	"net/http"
	"slices"
	"strings"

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
// filters, searches, sorts, looks up or works anything out from it.
func scheduleUsesColumn(schedule exportSchedule, source, column string) bool {
	if schedule.heldBack() {
		return false
	}
	withheld := model.NewWithholding([]model.WithheldColumn{{Key: column}})
	for _, part := range scheduleParts(schedule.sending()) {
		for _, read := range readsOf(part.request) {
			if !sameSource(read.source, source) {
				continue
			}
			if read.every {
				return true
			}
			_, without := withheld.Calculated(read.calculated)
			for _, key := range read.columns {
				if key != "" && (withheld.Restricts(key) || without.Restricts(key)) {
					return true
				}
			}
		}
	}
	return false
}

// columnReads are the columns, by key, that one query of a schedule reads of a
// table. every says it reads them all, or ones that cannot be told.
type columnReads struct {
	source     string
	columns    []string
	calculated []model.CalculatedColumnSpec
	every      bool
}

// searches says a search reads columns: those named, or else the table's own
// choice of them, which is not known here.
func (read *columnReads) searches(search string, columns []string) {
	read.columns = append(read.columns, columns...)
	read.every = read.every || search != "" && len(columns) == 0
}

func (read *columnReads) filtered(filters ...model.Filter) {
	for _, filter := range filters {
		read.columns = append(read.columns, filter.Column)
	}
}

func (read *columnReads) sorted(orders []model.ValueOrder, thenBy []model.SortKey, sorts ...string) {
	for _, order := range orders {
		read.columns = append(read.columns, order.Column)
	}
	for _, key := range thenBy {
		read.columns = append(read.columns, key.Column)
	}
	read.columns = append(read.columns, sorts...)
}

func pivotReads(spec model.PivotSpec) columnReads {
	read := columnReads{source: spec.Source, calculated: spec.CalculatedColumns}
	read.columns = slices.Concat(spec.Rows, spec.Columns)
	for _, measure := range spec.Measures {
		read.columns = append(read.columns, measure.Column, measure.Denominator, measure.TimeColumn)
		if measure.When != nil {
			read.filtered(*measure.When)
		}
	}
	read.filtered(spec.Filters...)
	read.filtered(spec.PivotFilters...)
	read.searches(spec.Search, spec.SearchColumns)
	read.sorted(spec.SortOrders, nil)
	if spec.RowRule != nil {
		read.columns = append(read.columns, spec.RowRule.Field)
	}
	if spec.HideSmall != nil {
		read.columns = append(read.columns, spec.HideSmall.Of)
	}
	return read
}

// readsOf are what a schedule's export reads, table by table.
func readsOf(request exportRequest) []columnReads {
	if request.Report != nil {
		return request.Report.reads()
	}
	if request.Pivot != nil {
		out := []columnReads{pivotReads(*request.Pivot)}
		if compare := request.PivotOptions.Compare; compare != nil {
			out = append(out, pivotReads(*compare))
		}
		return out
	}
	spec, err := scheduledSpec(request)
	if err != nil {
		spec = request.QuerySpec
	}
	read := columnReads{source: spec.Source, calculated: spec.CalculatedColumns, columns: slices.Clone(spec.Columns)}
	// A file of rows with no list of columns has every one of them.
	read.every = len(spec.Columns) == 0
	read.filtered(spec.Filters...)
	read.searches(spec.Search, spec.SearchColumns)
	read.sorted(spec.SortOrders, spec.ThenBy, spec.Sort)
	for _, rule := range request.ConditionalFormats {
		read.columns = append(read.columns, rule.Column)
	}
	return []columnReads{read}
}

// reads are what a report sheet reads: the columns its formulas name, lists,
// lookups and ranges of several columns included, the order of each table
// sheet, which lists and lookups follow, and everything its pivots ask.
func (report *sheetReport) reads() []columnReads {
	var out []columnReads
	named := map[string][]string{}
	plan, err := planReport(report, false)
	if err == nil {
		var walk func(*reportExpr, []string)
		walk = func(node *reportExpr, span []string) {
			if node.Kind == "ref" && node.Ref.hasSheet {
				sheet := strings.ToLower(node.Ref.Sheet)
				if table, known := plan.tables[sheet]; known {
					if node.Ref.ToColumn > node.Ref.FromColumn {
						named[sheet] = append(named[sheet], span...)
					}
					for column := node.Ref.FromColumn; column <= node.Ref.ToColumn && column < len(table.Columns); column++ {
						named[sheet] = append(named[sheet], table.Columns[column])
					}
				}
			}
			for _, child := range node.Children {
				walk(child, span)
			}
		}
		for _, place := range plan.order {
			if node := plan.formulas[place]; node != nil {
				walk(node, plan.cells[place].Span)
			}
		}
	}
	for _, table := range report.Tables {
		read := columnReads{source: table.Source, calculated: table.CalculatedColumns, columns: named[strings.ToLower(strings.TrimSpace(table.Sheet))]}
		// A sheet that can no longer be read through may read any column shown.
		if err != nil {
			read.columns = slices.Clone(table.Columns)
		}
		read.sorted(table.SortOrders, table.ThenBy, table.Sort)
		out = append(out, read)
	}
	for _, pivot := range report.Pivots {
		out = append(out, pivotReads(pivot.Spec))
	}
	return out
}
