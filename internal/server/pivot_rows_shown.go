package server

import (
	"math"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// rowsShownLabel heads a subtotal that adds up only the rows a Top N or value
// filter keeps, as the grid heads it.
const rowsShownLabel = "Total of rows shown"

// ruledDepth is how many outer row fields have rows left out inside their
// groups by a Top N or value filter ranking `field` (every row field when it
// names none): their subtotals do not cover what they seem to.
func ruledDepth(rowFields []string, field string) int {
	for index, row := range rowFields {
		if field != "" && strings.EqualFold(row, field) {
			return index
		}
	}
	return len(rowFields) - 1
}

// rowsShownDepth is the ruledDepth of a rule the warehouse applies, whose
// subtotals add up the rows it keeps, as the pivot on screen does.
func rowsShownDepth(spec model.PivotSpec) int {
	rule := spec.RowRule
	if rule == nil || (rule.Limit <= 0 && strings.TrimSpace(rule.Operator) == "") {
		return 0
	}
	// With each group's Other row its rows make up the whole group again.
	if spec.OtherLevel() > 0 {
		return 0
	}
	return ruledDepth(spec.Rows, rule.Field)
}

// addedUpLines are a pivot's lines added up by their first depth row fields
// and their column fields. A sum, a count, a smallest or a largest value can
// be worked out from the lines; any other (an average, a distinct count, a
// ratio) is left blank, as on screen.
type addedUpLines struct {
	model.ExportStream
	columns []model.ExportColumn
	lines   [][]any
	next    int
}

func addUpLines(stream model.ExportStream, rows, columns, depth int, measures []model.AggregateMeasure) (model.ExportStream, error) {
	source := stream.Columns()
	fields := rows + columns
	out := &addedUpLines{ExportStream: stream, columns: append(append([]model.ExportColumn(nil), source[:depth]...), source[rows:]...)}
	places := map[string]int{}
	for {
		row, ok, err := stream.Next()
		if err != nil {
			return nil, err
		}
		if !ok {
			return out, nil
		}
		labels := append(append([]any(nil), row[:depth]...), row[rows:fields]...)
		key := labelKey(labels)
		at, found := places[key]
		if !found {
			at = len(out.lines)
			places[key] = at
			out.lines = append(out.lines, append(labels, make([]any, len(row)-fields)...))
		}
		line := out.lines[at]
		for index, value := range row[fields:] {
			if index >= len(measures) {
				break
			}
			place := depth + columns + index
			line[place] = addUp(measures[index], line[place], value)
		}
	}
}

// addUp adds a line's value to what its group has so far.
func addUp(measure model.AggregateMeasure, so, value any) any {
	if model.AnyHidden(so, value) {
		return model.HiddenAlso
	}
	number, ok := numericValue(value)
	if !ok {
		return so
	}
	before, begun := numericValue(so)
	switch strings.ToLower(measure.Function) {
	case "sum", "count":
		if measure.TimeRule != "" {
			return nil
		}
		return fifteenDigits(before + number)
	case "min":
		if begun {
			return math.Min(before, number)
		}
		return number
	case "max":
		if begun {
			return math.Max(before, number)
		}
		return number
	}
	return nil
}

func (lines *addedUpLines) Columns() []model.ExportColumn { return lines.columns }

func (lines *addedUpLines) Next() ([]any, bool, error) {
	if lines.next >= len(lines.lines) {
		return nil, false, nil
	}
	lines.next++
	return lines.lines[lines.next-1], true, nil
}
