package server

import (
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// periodGapsItem is the record's line for months with no rows.
const periodGapsItem = "No rows"

// periodGapsText names the whole months or quarters inside a pivot's range
// that have no rows at all, for the first field grouped by one: "no rows in
// Mar, Apr or Sep 2026", as the pivot on screen does. The range is the whole
// periods the file keeps, or else from the first period it has to the last.
// "" when none are missing, or when a Top N or value filter may have left
// periods out itself.
func periodGapsText(ticket model.ExportTicket, lines [][]any) string {
	if ticket.Pivot == nil || ticket.Pivot.RowRule != nil || len(lines) == 0 {
		return ""
	}
	fields := append(append([]string(nil), ticket.Pivot.Rows...), ticket.Pivot.Columns...)
	for at, field := range fields {
		column, bucket := model.SplitDimension(field)
		if bucket != "month" && bucket != "quarter" {
			continue
		}
		present := map[string]time.Time{}
		var first, last time.Time
		for _, line := range lines {
			if at >= len(line) {
				continue
			}
			day, ok := labelDay(line[at])
			if !ok {
				continue
			}
			start, _, ok := model.PeriodBounds(day, bucket)
			if !ok {
				continue
			}
			present[start.Format(time.DateOnly)] = start
			if first.IsZero() || start.Before(first) {
				first = start
			}
			if start.After(last) {
				last = start
			}
		}
		if len(present) == 0 {
			return ""
		}
		if ticket.Covered != nil && ticket.Partial == nil {
			if kept, ok := ticket.Covered.Of(column + "@" + bucket); ok {
				if start, _, ok := model.PeriodBounds(kept.First, bucket); ok {
					first = start
				}
				if start, _, ok := model.PeriodBounds(kept.Last, bucket); ok {
					last = start
				}
			}
		}
		step := 1
		if bucket == "quarter" {
			step = 3
		}
		var missing []time.Time
		for start := first; !start.After(last) && len(missing) < 1000; start = start.AddDate(0, step, 0) {
			if _, ok := present[start.Format(time.DateOnly)]; !ok {
				missing = append(missing, start)
			}
		}
		if len(missing) == 0 {
			return ""
		}
		name := func(start time.Time) string { return periodLabel(start.Format(time.DateOnly), field) }
		if len(missing) > 6 {
			return fmt.Sprintf("no rows in %d of the %ss from %s to %s", len(missing), bucket, name(first), name(last))
		}
		named := make([]string, len(missing))
		oneYear := bucket == "month" && !slices.ContainsFunc(missing, func(start time.Time) bool { return start.Year() != missing[0].Year() })
		for index, start := range missing {
			named[index] = name(start)
			if oneYear && index < len(missing)-1 {
				named[index] = start.Format("Jan")
			}
		}
		if len(named) == 1 {
			return "no rows in " + named[0]
		}
		return "no rows in " + strings.Join(named[:len(named)-1], ", ") + " or " + named[len(named)-1]
	}
	return ""
}

// periodGapsOf is what a laid-out pivot says of its months with no rows.
func periodGapsOf(stream model.ExportStream) string {
	if laid, ok := stream.(*model.SliceExportStream); ok {
		return laid.PeriodGaps
	}
	return ""
}
