package server

import (
	"context"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// An export with no rows says one of two things: its filters kept nothing,
// or its dates hold no data at all, most often because the data is late. An
// exceptions report must not take the second for a clean week, so a run
// without rows asks which it was before it stays quiet.

// scheduleDatesTimeout bounds each of those questions.
const scheduleDatesTimeout = 2 * time.Minute

// emptyDates is what a run without rows found out about its dates.
type emptyDates struct {
	// Without names the dates that hold no data at all, "Business date in
	// last week (Dec 14, 2026 to Dec 20, 2026) in DEMO.PUBLIC.SALES".
	Without []string
	// Unchecked says the warehouse could not be asked.
	Unchecked bool
	// Partly names the periods only partly loaded, of an export that leaves
	// partial periods out and found no whole one: its rows are of a part of
	// one (partlyLoaded).
	Partly []string
	// Cut names those the export's own date filter cuts, which says nothing
	// of the data.
	Cut []string
}

// note is the message's paragraph about periods a date filter cuts: worth
// knowing, but nothing to check.
func (dates emptyDates) note() string {
	if len(dates.Cut) == 0 {
		return ""
	}
	return "This report's own date filter leaves no whole period: it keeps " + strings.Join(dates.Cut, "; ") + ". Do not compare it with a whole period."
}

// narrowingDates are the date filters that choose a period. "Is blank" and
// the "not" filters do not: they keep most of a table.
var narrowingDates = []string{"equals", "after", "on_or_after", "before", "on_or_before", "between"}

// dateFiltersOf are the filters of an export that choose its dates, on date
// columns of the table itself. A group joined by OR counts only when all of it
// does: with another condition beside it, the dates alone decide nothing.
func dateFiltersOf(filters []model.Filter, columns []model.Column) []model.Filter {
	dates := map[string]bool{}
	for _, column := range columns {
		dates[strings.ToLower(column.Key)] = column.Type == "date" && !column.Calculated
	}
	chooses := func(filter model.Filter) bool {
		return dates[strings.ToLower(filter.Column)] && (model.IsRelativeDateOperator(filter.Operator) || model.IsRollingDateOperator(filter.Operator) || slices.Contains(narrowingDates, filter.Operator))
	}
	mixed := map[string]bool{}
	for _, filter := range filters {
		if model.NormalizedFilterGroupLogic(filter) == "or" && !chooses(filter) {
			mixed[model.NormalizedFilterGroup(filter)] = true
		}
	}
	var kept []model.Filter
	for _, filter := range filters {
		if chooses(filter) && !mixed[model.NormalizedFilterGroup(filter)] {
			kept = append(kept, filter)
		}
	}
	return kept
}

// emptyRunDates looks at each export of a run that wrote no rows, and says
// which have dates without any data. It reads one count per export, with the
// date filters alone: the warehouse reads only those dates' part of the
// table, never the whole of it. An export without a date filter is not asked
// about, as that count would read everything.
func (app application) emptyRunDates(schedule exportSchedule, run scheduleRun, at time.Time) emptyDates {
	ctx := app.runContext()
	requests := []exportRequest{schedule.Request}
	for _, sheet := range schedule.Sheets {
		requests = append(requests, sheet.Request)
	}
	var found emptyDates
	provider, err := app.providerFor(ctx)
	if err != nil {
		return emptyDates{Unchecked: true}
	}
	for index, request := range requests {
		if index < len(run.Headlines) && headlineDataRows(run, run.Headlines[index]) > 0 {
			continue
		}
		text, err := app.datesWithoutData(ctx, provider, request, at)
		if err != nil {
			app.logger.Warn("the dates of an empty scheduled export could not be checked", "schedule", schedule.ID, "sheet", index+1, "error", err)
			found.Unchecked = true
			continue
		}
		if text != "" && !slices.Contains(found.Without, text) {
			found.Without = append(found.Without, text)
		}
	}
	return found
}

// datesWithoutData names an export's dates when the table has no row at all
// for them, or "" when it has some or the export chooses no dates.
func (app application) datesWithoutData(ctx context.Context, provider any, request exportRequest, at time.Time) (string, error) {
	filters := request.Filters
	if request.Pivot != nil {
		folded, err := model.FoldPivotFilters(request.Pivot.Filters, request.Pivot.PivotFilters)
		if err != nil {
			return "", err
		}
		filters = folded
	}
	if len(filters) == 0 {
		return "", nil
	}
	catalog, lists := provider.(model.SourceCatalog)
	aggregator, counts := provider.(model.TableAggregator)
	if !lists || !counts {
		return "", errExportUnsupported
	}
	ctx, cancel := context.WithTimeout(ctx, scheduleDatesTimeout)
	defer cancel()
	source := requestSource(request)
	columns, err := catalog.SourceColumns(ctx, source)
	if err != nil {
		return "", err
	}
	dates := dateFiltersOf(filters, columns)
	if len(dates) == 0 {
		return "", nil
	}
	result, err := aggregator.Aggregate(ctx, model.AggregateSpec{Source: source, Filters: dates, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 1})
	if err != nil {
		return "", err
	}
	// The count of no rows is a line of 0, or no line at all.
	if len(result.Rows) > 0 {
		if len(result.Columns) != 1 {
			return "", fmt.Errorf("a count answered with %d columns", len(result.Columns))
		}
		count, err := strconv.ParseFloat(fmt.Sprint(result.Rows[0][result.Columns[0].Key]), 64)
		if err != nil {
			return "", fmt.Errorf("read the count: %w", err)
		}
		if count > 0 {
			return "", nil
		}
	}
	return datesText(dates, columns, request, at) + " in " + source, nil
}

// datesText names date filters as a reader would, a relative one with the
// days it covers.
func datesText(filters []model.Filter, columns []model.Column, request exportRequest, at time.Time) string {
	labels := map[string]string{}
	for _, column := range columns {
		labels[column.Key] = firstNonEmpty(column.Label, column.Key)
	}
	restricted := restrictionsOf(model.ExportTicket{Spec: request.QuerySpec, Pivot: request.Pivot, Labels: labels, RestrictedColumns: request.RestrictedColumns})
	groups := map[string]string{}
	var order []string
	for index, line := range searchAndFilterLines(labels, restricted, "", nil, filters)[1:] {
		// How a group is joined is said between its parts instead.
		text, _, _ := strings.Cut(line[1], " (one of a group")
		first, last, ok := model.RelativeDateSpan(filters[index].Operator, at)
		if count, err := model.RollingDateCount(filters[index].Operator, filters[index].Value); err == nil {
			first, last, ok = model.RollingDateSpan(filters[index].Operator, count, at)
		}
		if ok && !restricted.withheld(filters[index].Column) {
			text += " (" + first.Format("Jan 2, 2006")
			if !last.Equal(first) {
				text += " to " + last.Format("Jan 2, 2006")
			}
			text += ")"
		}
		group := model.NormalizedFilterGroup(filters[index])
		if before, joined := groups[group]; joined {
			text = before + " " + model.NormalizedFilterGroupLogic(filters[index]) + " " + text
		} else {
			order = append(order, group)
		}
		groups[group] = text
	}
	parts := make([]string, 0, len(order))
	for _, group := range order {
		parts = append(parts, model.PlainName(groups[group]))
	}
	return strings.Join(parts, " and ")
}

// warning is the message's own paragraph about a run whose dates hold no
// data, only part of a period, or could not be checked; "" when its filters
// simply kept nothing.
func (dates emptyDates) warning() string {
	switch {
	case len(dates.Partly) > 0:
		return "WARNING: no period is loaded in full. " + strings.Join(dates.Partly, "; ") + ". The data may be late. What this report holds is only that part, not a whole period: do not compare it with one."
	case len(dates.Without) > 0:
		return "WARNING: there is no data at all for " + strings.Join(dates.Without, "; or for ") + ". The data may be late. This does not mean there was nothing to report."
	case dates.Unchecked:
		return "WARNING: this export has no rows, and Gridline could not check whether there is any data for its dates. The data may be late."
	}
	return ""
}

// record is what the run log adds to whom the file was emailed.
func (dates emptyDates) record() string {
	switch {
	case len(dates.Partly) > 0:
		return ", with a warning: no period is loaded in full: " + strings.Join(dates.Partly, "; ")
	case len(dates.Without) > 0:
		return ", with a warning: no data at all for " + strings.Join(dates.Without, "; or for ")
	case dates.Unchecked:
		return ", with a warning: no rows, and whether there is data for its dates could not be checked"
	}
	return ""
}
