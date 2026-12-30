package server

import (
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// firstrun (round 36): a chart of September alone was titled "Net sales by
// Region". The same cases as "a chart of a filtered pivot names its period" in
// web/app/chart-view.test.js.
func TestAChartOfAFilteredPivotNamesItsPeriod(t *testing.T) {
	between := func(first, last, group, logic string) model.Filter {
		return model.Filter{Column: "day", Operator: "between", Value: first, ValueTo: last, Group: group, GroupLogic: logic}
	}
	today := time.Date(2026, time.December, 29, 9, 0, 0, 0, time.UTC)
	for _, item := range []struct {
		name    string
		filters []model.Filter
		rows    []string
		want    string
	}{
		{"none", nil, nil, ""},
		{"a month", []model.Filter{between("2026-09-01", "2026-09-30", "", "")}, nil, "Sep 2026"},
		{"two months", []model.Filter{between("2026-08-01", "2026-09-30", "", "")}, nil, "Aug 2026 and Sep 2026"},
		{"three months", []model.Filter{between("2026-07-01", "2026-09-30", "", "")}, nil, "Jul 2026 – Sep 2026"},
		{"a year", []model.Filter{between("2026-01-01", "2026-12-31", "", "")}, nil, "2026"},
		{"days", []model.Filter{between("2026-09-01", "2026-09-15", "", "")}, nil, "Sep 1 – Sep 15, 2026"},
		{"a day", []model.Filter{{Column: "day", Operator: "equals", Value: "2026-09-03"}}, nil, "Sep 3, 2026"},
		{"relative", []model.Filter{{Column: "day", Operator: "last_month"}}, nil, "Nov 2026"},
		{"rolling", []model.Filter{{Column: "day", Operator: "last_n_months", Value: "2"}}, nil, "Oct 2026 and Nov 2026"},
		{"no end", []model.Filter{{Column: "day", Operator: "on_or_after", Value: "2026-09-01"}}, nil, ""},
		{"no date", []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}, nil, ""},
		{"either of two", []model.Filter{between("2026-05-01", "2026-05-31", "g", "or"), between("2026-09-01", "2026-09-30", "g", "or")}, nil, "May 2026 and Sep 2026"},
		{"both of two", []model.Filter{between("2026-05-01", "2026-05-31", "", ""), between("2026-09-01", "2026-09-30", "", "")}, nil, ""},
		{"or a region", []model.Filter{between("2026-05-01", "2026-05-31", "g", "or"), {Column: "region", Operator: "equals", Value: "West", Group: "g", GroupLogic: "or"}}, nil, ""},
		{"months down the rows", []model.Filter{between("2026-08-01", "2026-09-30", "", "")}, []string{"day@month"}, ""},
	} {
		ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: append([]string{"region"}, item.rows...), Filters: item.filters}}
		if got := filteredPeriods(ticket, today); got != item.want {
			t.Errorf("%s: %q, not %q", item.name, got, item.want)
		}
	}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Filters: []model.Filter{between("2026-09-01", "2026-09-30", "", "")}}, RestrictedColumns: []string{"day"}}
	if got := filteredPeriods(ticket, today); got != "" {
		t.Errorf("a restricted date is not named: %q", got)
	}
}
