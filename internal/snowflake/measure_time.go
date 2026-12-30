package snowflake

import (
	"fmt"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// measureWindows holds the window columns that last-date and first-date
// measures compare each row's date with. Each grouping set has its own latest
// and earliest date per group, so a window is computed per set over the
// filtered rows, and the measure picks the one that belongs to the group being
// aggregated by its GROUPING_ID.
type measureWindows struct {
	sets    [][]string // the dimension SQL of each grouping set
	masks   []int64    // each set's GROUPING_ID; nil for a single GROUP BY
	all     []string   // every dimension, the arguments of GROUPING_ID
	columns []string   // "MAX(date) OVER (PARTITION BY ...) AS alias"
	aliases map[string]string
}

func newMeasureWindows(all []string, sets [][]string, masks []int64) *measureWindows {
	return &measureWindows{sets: sets, masks: masks, all: all, aliases: map[string]string{}}
}

func (windows *measureWindows) alias(set int, function, date string) string {
	key := fmt.Sprintf("%d\x00%s\x00%s", set, function, date)
	if alias, found := windows.aliases[key]; found {
		return alias
	}
	alias := quoteSnowflakeIdentifier(fmt.Sprintf("__time_%d", len(windows.columns)))
	partition := ""
	if len(windows.sets[set]) > 0 {
		partition = "PARTITION BY " + strings.Join(windows.sets[set], ", ")
	}
	windows.columns = append(windows.columns, fmt.Sprintf("%s(%s) OVER (%s) AS %s", function, date, partition, alias))
	windows.aliases[key] = alias
	return alias
}

// from returns the FROM and WHERE text of the grouping query. With window
// columns, the filters move into a subquery that adds them, so the latest
// date is taken over the same rows the measures aggregate.
func (windows *measureWindows) from(source, searchSQL, filterSQL string) (string, string, string) {
	if windows == nil || len(windows.columns) == 0 {
		return source, searchSQL, filterSQL
	}
	return fmt.Sprintf("(SELECT *, %s FROM %s WHERE %s AND %s) AS windowed_source", strings.Join(windows.columns, ", "), source, searchSQL, filterSQL), "TRUE", "TRUE"
}

// timeMeasureExpression compiles a sum combined across time. A condition's
// predicate may appear more than once, so its arguments are repeated in the
// order the text uses them.
func (provider *Provider) timeMeasureExpression(measure model.AggregateMeasure, predicate string, predicateArgs []any, windows *measureWindows, scope columnScope) (string, []any, error) {
	column, found := provider.resolveIn(scope, measure.Column)
	if !found {
		return "", nil, fmt.Errorf("unknown measure column %q", measure.Column)
	}
	dateColumn, found := provider.resolveIn(scope, measure.TimeColumn)
	if !found {
		return "", nil, fmt.Errorf("unknown date column %q", measure.TimeColumn)
	}
	if dateColumn.ui.Type != "date" {
		return "", nil, fmt.Errorf("column %q is not a date", measure.TimeColumn)
	}
	value := "TO_DOUBLE(" + quoteSnowflakeIdentifier(column.name) + ")"
	if strings.EqualFold(measure.Function, "count") {
		// The rows behind a balance: those on its date that hold a value.
		value = "IFF(" + quoteSnowflakeIdentifier(column.name) + " IS NULL, 0, 1)"
	}
	date := "TO_DATE(" + quoteSnowflakeIdentifier(dateColumn.name) + ")"
	condition := ""
	if predicate != "" {
		condition = " AND " + predicate
	}
	if measure.TimeRule == "average" {
		if predicate == "" {
			return fmt.Sprintf("SUM(%s) / NULLIF(COUNT(DISTINCT %s), 0)", value, date), nil, nil
		}
		args := append(append([]any(nil), predicateArgs...), predicateArgs...)
		return fmt.Sprintf("SUM(CASE WHEN %[3]s THEN %[1]s END) / NULLIF(COUNT(DISTINCT CASE WHEN %[3]s THEN %[2]s END), 0)", value, date, predicate), args, nil
	}
	if windows == nil {
		return "", nil, fmt.Errorf("a value at the %s date cannot be computed here", measure.TimeRule)
	}
	function := "MAX"
	if measure.TimeRule == "first" {
		function = "MIN"
	}
	branch := func(set int) string {
		return fmt.Sprintf("SUM(CASE WHEN %s = %s%s THEN %s END)", date, windows.alias(set, function, date), condition, value)
	}
	if windows.masks == nil {
		return branch(0), append([]any(nil), predicateArgs...), nil
	}
	var text strings.Builder
	var args []any
	text.WriteString("CASE GROUPING_ID(" + strings.Join(windows.all, ", ") + ")")
	for set, mask := range windows.masks {
		fmt.Fprintf(&text, " WHEN %d THEN %s", mask, branch(set))
		args = append(args, predicateArgs...)
	}
	text.WriteString(" END")
	return text.String(), args, nil
}
