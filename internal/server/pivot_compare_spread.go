package server

import (
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// A pivot by week or by day compared with a table by month (a plan or a
// target set once a month) shares each month out over its days, as the pivot
// on screen does: a week across September and October takes 3/30 of
// September's Sum and 4/31 of October's. Any other summary (an Average, a
// Max) holds for each day, so a week takes the average over its days.

// comparedSpread is how the compared table's months are shared out: the
// field that is by week or day in the pivot and by month in the compared
// table, how many days each of its values spans, the compared lines by their
// fields with that one as its month ("2026-10"), and which values add up.
type comparedSpread struct {
	field    int
	days     int
	byMonth  map[string]int
	additive []bool
}

// spreadComparedCells notes, for a pivot by week or day compared with a
// table by month, how the table's months are shared out over those weeks or
// days. It leaves the cells as they are for any other pair of fields.
func spreadComparedCells(cells *comparedCells, pivot, compare model.PivotSpec) {
	if cells == nil {
		return
	}
	fields := append(append([]string(nil), pivot.Rows...), pivot.Columns...)
	theirs := append(append([]string(nil), compare.Rows...), compare.Columns...)
	if len(fields) != len(theirs) || len(fields) != cells.fields {
		return
	}
	for index, field := range fields {
		bucket, theirBucket := fieldBucket(field), fieldBucket(theirs[index])
		if theirBucket != "month" || (bucket != "week" && bucket != "day") {
			continue
		}
		spread := &comparedSpread{field: index, days: 1, byMonth: map[string]int{}, additive: make([]bool, len(compare.Measures))}
		if bucket == "week" {
			spread.days = 7
		}
		for measure, summary := range compare.Measures {
			name := strings.ToLower(strings.TrimSpace(summary.Function))
			spread.additive[measure] = name == "sum" || name == "count"
		}
		for line, values := range cells.lines {
			spread.byMonth[spreadKey(values[:cells.fields], index, monthText(values[index]))] = line
		}
		cells.spread = spread
		return
	}
}

// fieldBucket is the grouping of a pivot field ("week" of "BUSINESS_DATE@week"), or "".
func fieldBucket(field string) string {
	if at := strings.LastIndex(field, "@"); at > 0 {
		return strings.ToLower(field[at+1:])
	}
	return ""
}

// monthText is the month of a date field's value, as "2026-10".
func monthText(value any) string {
	text := csvValue(value)
	if len(text) < 7 {
		return ""
	}
	return text[:7]
}

// spreadKey is a line's fields as their key, with the spread field replaced.
func spreadKey(values []any, field int, month string) string {
	key := make([]any, len(values))
	copy(key, values)
	key[field] = month
	return fieldsKey(key)
}

// values are the compared table's values for one pivot line: each month's
// share for the days of the week or day the line is for, and the lines read.
// ok is false when no month of the table covers any of those days.
func (spread *comparedSpread) values(cells *comparedCells, fields []any) ([]any, bool) {
	text := csvValue(fields[spread.field])
	if len(text) < 10 {
		return nil, false
	}
	start, err := time.Parse("2006-01-02", text[:10])
	if err != nil {
		return nil, false
	}
	width := len(cells.columns)
	sums := make([]float64, width)
	counts := make([]int, width)
	found := false
	for offset := 0; offset < spread.days; offset++ {
		day := start.AddDate(0, 0, offset)
		index, ok := spread.byMonth[spreadKey(fields, spread.field, day.Format("2006-01"))]
		if !ok {
			continue
		}
		cells.used[index] = true
		monthDays := float64(time.Date(day.Year(), day.Month()+1, 0, 0, 0, 0, 0, time.UTC).Day())
		line := cells.lines[index][cells.fields:]
		for value := 0; value < width && value < len(line); value++ {
			number, ok := numericValue(line[value])
			if !ok {
				continue
			}
			if value < len(spread.additive) && spread.additive[value] {
				number /= monthDays
			}
			sums[value] += number
			counts[value]++
			found = true
		}
	}
	if !found {
		return nil, false
	}
	out := make([]any, width)
	for value := range out {
		switch {
		case counts[value] == 0:
			out[value] = nil
		case value < len(spread.additive) && spread.additive[value]:
			out[value] = sums[value]
		default:
			out[value] = sums[value] / float64(counts[value])
		}
	}
	return out, true
}
