package server

import (
	"slices"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// steward (round 35): with the Top 2 regions, the file wrote each region's
// months by their sales while the screen has them by date.
func TestAFileOfATopNFollowsTheScreensOrder(t *testing.T) {
	// The warehouse's rows: West first, though it is second by label.
	leaf := &pivotLines{columns: []model.ExportColumn{{Header: "Region"}, {Header: "Month", Type: "date"}, {Header: "Sales", Type: "number"}}, lines: [][]any{
		{"West", "2026-01-01", 20.0}, {"West", "2026-02-01", 50.0}, {"West", "2026-03-01", 30.0},
		{"East", "2026-01-01", 10.0}, {"East", "2026-02-01", 40.0}, {"East", "2026-03-01", 5.0},
	}}
	region := &pivotLines{lines: [][]any{{"West", 100.0}, {"East", 55.0}}}
	grand := &pivotLines{lines: [][]any{{200.0}}}
	left, none := int64(3), int64(0)
	build := func(rule model.PivotRowRule, order model.PivotExportOrder, others *int64) *model.SliceExportStream {
		lines := *leaf
		lines.others = others
		ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region", "d@month"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "sales"}}, RowRule: &rule}}
		ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0, Name: "Sales"}}
		ticket.PivotOptions.Layout.Order = &order
		return buildLayout(ticket, &lines, func(depth int, _ bool) *pivotLines { return []*pivotLines{grand, region, &lines}[depth] }, 1)
	}
	values := func(laid *model.SliceExportStream) []any {
		var out []any
		for _, row := range laid.Rows {
			if _, total := row[2].(totalCell); !total {
				out = append(out, row[2])
			}
		}
		return out
	}
	top := model.PivotRowRule{Direction: "desc", Limit: 2, Field: "region"}
	desc := model.PivotExportOrder{Direction: "desc"}
	laid := build(top, desc, &left)
	if got := values(laid); !slices.Equal(got, []any{20.0, 50.0, 30.0, 10.0, 40.0, 5.0}) {
		t.Errorf("West's months by date, then East's: %v", got)
	}
	if text := headlineText(laid, "", ""); !strings.Contains(text, "Total of all rows, including those the Top 2 leaves out") {
		t.Errorf("message = %q", text)
	}
	// The Top 2 left nothing out: the total is the grand total.
	if text := headlineText(build(top, desc, &none), "", "Filtered: Status equals On plan"); !strings.Contains(text, "Grand total") || strings.Contains(text, "leaves out") {
		t.Errorf("message = %q", text)
	}
	// Ranked inside each region, its months are in the order of their values.
	if got := values(build(model.PivotRowRule{Direction: "desc", Limit: 3, Field: "d@month"}, desc, nil)); !slices.Equal(got, []any{40.0, 10.0, 5.0, 50.0, 30.0, 20.0}) {
		t.Errorf("regions A to Z, months by value: %v", got)
	}
	// Whole rows: a region stands where its best month does.
	if got := values(build(model.PivotRowRule{Direction: "asc", Limit: 6}, model.PivotExportOrder{Direction: "asc"}, &none)); !slices.Equal(got, []any{5.0, 10.0, 40.0, 20.0, 30.0, 50.0}) {
		t.Errorf("rows by value, East first: %v", got)
	}
	// Turned round on screen, every level is sorted by the value.
	if got := values(build(top, model.PivotExportOrder{Direction: "asc"}, &left)); !slices.Equal(got, []any{5.0, 10.0, 40.0, 20.0, 30.0, 50.0}) {
		t.Errorf("smallest first: %v", got)
	}
}

func TestAHalfRoundsUpInAMessageAsOnThePage(t *testing.T) {
	for value, want := range map[float64]string{6155950567550.5: "6,155,950,567,551", 2.5: "3", 2.4: "2", 0: "0"} {
		if got := groupedDecimal(value, 0); got != want {
			t.Errorf("%v = %s, want %s", value, got, want)
		}
	}
}

// The place of a sort's value was moved past the F/U columns twice.
func TestASortByAValueAfterAMarkedOneReadsThatValue(t *testing.T) {
	leaf := &pivotLines{columns: []model.ExportColumn{{Header: "Region"}, {Header: "Var %"}, {Header: "F/U"}, {Header: "Sales", Type: "number"}, {Header: "Orders", Type: "number"}}, lines: [][]any{
		{"East", 0.1, "F", 10.0, 3.0}, {"West", 0.2, "F", 30.0, 1.0}, {"North", 0.3, "F", 20.0, 2.0},
	}}
	grand := &pivotLines{lines: [][]any{{0.2, "F", 60.0, 6.0}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "sales"}, {Function: "sum", Column: "orders"}}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0, Kind: "percentDiffFromValue", CompareTo: 1, Flag: &model.PivotExportFlag{Direction: "higher"}}, {Measure: 0}, {Measure: 1}}
	ticket.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 1, Direction: "desc"}
	laid := buildLayout(ticket, leaf, func(depth int, _ bool) *pivotLines { return []*pivotLines{grand, leaf}[depth] }, 4)
	var regions []any
	for _, row := range laid.Rows[:3] {
		regions = append(regions, row[0])
	}
	if !slices.Equal(regions, []any{"West", "North", "East"}) {
		t.Errorf("by Sales, largest first: %v", regions)
	}
}
