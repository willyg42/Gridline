package server

import (
	"reflect"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// previousHeadings are the endings of the names a value shown against the
// previous column starts with, and what they become where that column is
// known.
var previousHeadings = map[string]string{
	" (% difference from the previous column)": "% change",
	" (Difference from the previous column)":   "change",
}

// previousHeading heads a value shown against the previous column with the
// column it is a change from, "% change from Aug 2026", as the pivot does
// (previousPeriodHeading in web/app/pivot-draft.js). `alone` says every value
// of the pivot is of the one summary, so its name need not be said. A value a
// person named, and one numbered as a second of its name, keep theirs.
func previousHeading(header, before string, alone bool) string {
	name, flag := strings.CutSuffix(header, flagHeading)
	for ending, words := range previousHeadings {
		base, found := strings.CutSuffix(name, ending)
		if !found || base == "" {
			continue
		}
		short := base + ", " + words + " from " + before
		if alone {
			short = strings.ToUpper(words[:1]) + words[1:] + " from " + before
		}
		if flag {
			short += flagHeading
		}
		return short
	}
	return header
}

// sameSummary says whether every value of a file is of one summary, such as a
// sum of sales and its change. Two changes of it alike keep their full names.
func sameSummary(values []model.PivotExportValue) bool {
	for _, value := range values {
		if value.Measure != values[0].Measure {
			return false
		}
	}
	return true
}

// changeFrom names the column before one for its change: its last label alone
// when the two are under the same labels, "Aug 2026", else all of them.
func changeFrom(before, column []any, name func(label any, at int) string) string {
	last := len(before) - 1
	if last < 0 {
		return ""
	}
	if reflect.DeepEqual(before[:last], column[:last]) {
		return name(before[last], last)
	}
	parts := make([]string, len(before))
	for at, label := range before {
		parts[at] = name(label, at)
	}
	return strings.Join(parts, " · ")
}
