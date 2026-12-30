package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// Where a pivot of a table hides small groups, a formula on another sheet gets
// totals of all the table's rows, and one more kind of figure: one that pivot
// itself shows, after all it hides. The figure is never worked out from the
// formula's own query: it is read out of the pivot, so it is exactly what the
// pivot shows and hides. It is given only where the two can be shown to be the
// same figure: the same table, the same search and filters, the same grouping
// (the pivot's row fields from the first one, all of its column fields, or
// both) and the same summary. Anything else stays hidden, with the reason.

// hidingPivot is a pivot of a table that hides small groups, as the sheet has
// it. Plain are the places among its summaries of those it shows as they are,
// not as a share, a rank or a change.
type hidingPivot struct {
	Spec  model.PivotSpec `json:"spec"`
	Plain []int           `json:"plain,omitempty"`
	// Partial says the pivot leaves partial periods out, so it is not over the
	// rows its definition says.
	Partial bool `json:"partial,omitempty"`
}

// figureAsk is the figure a formula wants: a summary of a column (none for a
// count of rows) over the rows that meet every condition.
type figureAsk struct {
	Measure string        `json:"measure"`
	Column  string        `json:"column,omitempty"`
	Where   []figureWhere `json:"where,omitempty"`
}

type figureWhere struct {
	Column    string `json:"column"`
	Criterion string `json:"criterion"`
}

// The reasons a figure stays hidden, each following "Hidden: ".
const (
	figureNoPivot   = "the pivot that hides small groups is not known here"
	figureSeveral   = "more than one pivot of this table hides small groups, and figures of two could be taken apart from each other"
	figureRows      = "the pivot is over different rows (its search, filters or calculated columns)"
	figureTopRule   = "the pivot keeps only some groups (a Top N or value filter)"
	figureGrouping  = "the pivot does not show a total for that combination of columns: group by the pivot's row fields from the first, all its column fields, or both"
	figureCriterion = "only a condition naming one group, such as \"West\", matches the pivot's groups"
	figureMeasure   = "the pivot does not show that summary of that column as a plain value: add it to the pivot's values"
	figureNoGroup   = "the pivot shows no single group of that name"
	figureHidden    = "the pivot hides that figure"
)

// shownFigure reads out of the one hiding pivot the figure asked, over the
// rows of a query, or says why it is not one the pivot shows.
func (app application) shownFigure(ctx context.Context, pivots []hidingPivot, query model.QuerySpec, below int, ask figureAsk) (float64, string, error) {
	pivot, reason := theHidingPivot(pivots, query.Source)
	if reason != "" {
		return 0, reason, nil
	}
	if query.Unique {
		return 0, figureRows, nil
	}
	// Checking a pivot tidies it in place, and a schedule keeps this one: work
	// on a copy.
	var spec model.PivotSpec
	encoded, err := json.Marshal(pivot.Spec)
	if err == nil {
		err = json.Unmarshal(encoded, &spec)
	}
	if err != nil || spec.HideSmall == nil {
		return 0, figureNoPivot, nil
	}
	if pivot.Partial {
		return 0, figureRows, nil
	}
	if spec.RowRule != nil {
		return 0, figureTopRule, nil
	}
	if len(spec.PivotFilters) > 0 {
		return 0, figureRows, nil
	}
	spec.HideSmall = &model.PivotSmallGroups{Below: min(max(spec.HideSmall.Below, below), 1000), Of: spec.HideSmall.Of, Rows: spec.Rows, Columns: spec.Columns}
	spec.Limit = 0
	if err := model.ValidatePivotSpec(&spec); err != nil {
		return 0, figureNoPivot, nil
	}
	if err := model.ValidateQuerySpec(&query); err != nil {
		return 0, figureRows, nil
	}
	if !sameRows(spec, query) {
		return 0, figureRows, nil
	}
	// The grouping of the conditions, as one of the pivot's own levels.
	wanted := map[string]string{}
	for _, where := range ask.Where {
		criterion, err := model.ParseCriterion(where.Criterion)
		if err != nil || criterion.Operator != "=" || criterion.Wildcard || criterion.Text == "" {
			return 0, figureCriterion, nil
		}
		if _, twice := wanted[where.Column]; twice {
			return 0, figureGrouping, nil
		}
		wanted[where.Column] = where.Criterion
	}
	rows := 0
	for rows < len(spec.Rows) && has(wanted, spec.Rows[rows]) {
		rows++
	}
	columns := 0
	if len(spec.Columns) > 0 && !slices.ContainsFunc(spec.Columns, func(field string) bool { return !has(wanted, field) }) {
		columns = len(spec.Columns)
	}
	if rows+columns != len(wanted) {
		return 0, figureGrouping, nil
	}
	fields := append(slices.Clone(spec.Rows[:rows]), spec.Columns[:columns]...)
	if !sameCalculated(spec.CalculatedColumns, query.CalculatedColumns, append(slices.Clone(fields), ask.Column)) {
		return 0, figureRows, nil
	}
	at := -1
	for _, place := range pivot.Plain {
		if place < 0 || place >= len(spec.Measures) {
			continue
		}
		measure := spec.Measures[place]
		function, column := strings.ToLower(measure.Function), strings.TrimSpace(measure.Column)
		if measure.When != nil || measure.Denominator != "" || measure.TimeRule != "" {
			continue
		}
		switch ask.Measure {
		case "count":
			if function != "count" || column != "" {
				continue
			}
		case "counta":
			if function != "count" || column != ask.Column {
				continue
			}
		default:
			if function != ask.Measure || column != ask.Column {
				continue
			}
		}
		at = place
		break
	}
	// A count of the rows of a group the pivot shows is given without a count
	// among its values, as long as what is hidden is decided by rows.
	bare := at < 0 && ask.Measure == "count" && spec.HideSmall.Of == ""
	if at < 0 && !bare {
		return 0, figureMeasure, nil
	}
	protected, err := app.protect(ctx, spec)
	if err != nil {
		var shown model.ShownError
		if errors.As(err, &shown) {
			return 0, shown.Message, nil
		}
		return 0, "", err
	}
	level, err := protected.level(ctx, rows, columns)
	if err != nil {
		return 0, "", err
	}
	line, reason := figureLine(level.Rows, fields, wanted)
	if reason != "" {
		return 0, reason, nil
	}
	rowLabels, columnLabels := labelsOf(line, spec.Rows[:rows]), labelsOf(line, spec.Columns[:columns])
	if protected.mask.Hidden(rowLabels, columnLabels) != "" {
		return 0, figureHidden, nil
	}
	if !bare {
		value, ok := numericValue(line[model.AggregateColumnKey(spec.Measures[at])])
		if !ok {
			return 0, figureHidden, nil
		}
		return value, "", nil
	}
	// A group whose every value is hidden is not one the pivot shows.
	if !slices.ContainsFunc(spec.Measures, func(measure model.AggregateMeasure) bool {
		return !model.IsHidden(line[model.AggregateColumnKey(measure)])
	}) {
		return 0, figureHidden, nil
	}
	raw, err := protected.raw(ctx, rows, columns)
	if err != nil {
		return 0, "", err
	}
	counted, reason := figureLine(raw.Rows, fields, wanted)
	if reason != "" {
		return 0, reason, nil
	}
	count, ok := numericValue(counted[model.AggregateColumnKey(protected.whole.Measures[protected.cell])])
	if !ok || count < protected.maskBelow() {
		return 0, figureHidden, nil
	}
	return count, "", nil
}

func has(wanted map[string]string, field string) bool {
	_, found := wanted[field]
	return found
}

// theHidingPivot is the one definition that hides a table's small groups.
// Several different ones are refused: a figure of one less a figure of another
// could be a group neither shows.
func theHidingPivot(pivots []hidingPivot, source string) (hidingPivot, string) {
	var found hidingPivot
	first := ""
	for _, pivot := range pivots {
		if !strings.EqualFold(pivot.Spec.Source, source) || pivot.Spec.HideSmall == nil {
			continue
		}
		alike := pivot.Spec
		alike.SortOrders, alike.Limit = nil, 0
		encoded, err := json.Marshal([]any{alike, pivot.Plain, pivot.Partial})
		if err != nil {
			return found, figureNoPivot
		}
		if first != "" && first != string(encoded) {
			return found, figureSeveral
		}
		first, found = string(encoded), pivot
	}
	if first == "" {
		return found, figureNoPivot
	}
	return found, ""
}

// sameRows says whether a pivot and a query read the same rows of the table.
func sameRows(pivot model.PivotSpec, query model.QuerySpec) bool {
	if !strings.EqualFold(pivot.Source, query.Source) || pivot.Search != query.Search {
		return false
	}
	if query.Search != "" && !slices.Equal(sortedCopy(pivot.SearchColumns), sortedCopy(query.SearchColumns)) {
		return false
	}
	text := func(filters []model.Filter) []string {
		out := make([]string, len(filters))
		for index, filter := range filters {
			encoded, err := json.Marshal(filter)
			if err != nil {
				return []string{fmt.Sprint(err)}
			}
			out[index] = string(encoded)
		}
		slices.Sort(out)
		return out
	}
	return slices.Equal(text(pivot.Filters), text(query.Filters))
}

func sortedCopy(values []string) []string {
	out := slices.Clone(values)
	slices.Sort(out)
	return out
}

// sameCalculated says whether the calculated columns among some are worked out
// alike in both.
func sameCalculated(one, other []model.CalculatedColumnSpec, keys []string) bool {
	definition := func(columns []model.CalculatedColumnSpec, key string) string {
		for _, column := range columns {
			if column.Key == key {
				encoded, err := json.Marshal(column)
				if err == nil {
					return string(encoded)
				}
			}
		}
		return ""
	}
	for _, key := range keys {
		if strings.HasPrefix(key, "__calculated__") && definition(one, key) != definition(other, key) {
			return false
		}
	}
	return true
}

// figureLine is the pivot's line for the groups wanted, when each name matches one
// group of the level only, as it must for the figure to be the same one.
func figureLine(lines []map[string]any, fields []string, wanted map[string]string) (map[string]any, string) {
	for _, field := range fields {
		criterion, err := model.ParseCriterion(wanted[field])
		if err != nil {
			return nil, figureCriterion
		}
		matched := map[string]bool{}
		for _, line := range lines {
			if criterion.Matches(line[field]) {
				matched[fmt.Sprintf("%#v", line[field])] = true
			}
		}
		if len(matched) != 1 {
			return nil, figureNoGroup
		}
	}
	var found map[string]any
	for _, line := range lines {
		match := true
		for _, field := range fields {
			criterion, _ := model.ParseCriterion(wanted[field])
			match = match && criterion.Matches(line[field])
		}
		if match {
			if found != nil {
				return nil, figureNoGroup
			}
			found = line
		}
	}
	if found == nil {
		return nil, figureNoGroup
	}
	return found, ""
}

type shownFigureRequest struct {
	Pivots []hidingPivot   `json:"pivots"`
	Query  model.QuerySpec `json:"query"`
	Below  int             `json:"below"`
	Ask    figureAsk       `json:"ask"`
}

type shownFigureResponse struct {
	Shown  bool    `json:"shown"`
	Value  float64 `json:"value"`
	Reason string  `json:"reason,omitempty"`
}

// handleShownFigure answers a formula on the screen by the same rule a
// scheduled sheet's run uses.
func (app application) handleShownFigure(w http.ResponseWriter, r *http.Request) {
	var request shownFigureRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256*1024))
	if err := decoder.Decode(&request); err != nil || len(request.Pivots) > 8 || len(request.Ask.Where) > model.MaximumTotalsConditions {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "a shown figure requires a valid JSON specification"})
		return
	}
	value, reason, err := app.shownFigure(r.Context(), request.Pivots, request.Query, request.Below, request.Ask)
	if err != nil {
		app.writeProviderError(w, "read the pivot that hides small groups", err)
		return
	}
	writeJSON(w, http.StatusOK, shownFigureResponse{Shown: reason == "", Value: value, Reason: reason})
}
