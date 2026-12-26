package server

import (
	"math"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestAMonthlyComparedTableIsSharedOutOverWeeksByDays(t *testing.T) {
	pivot := model.PivotSpec{Rows: []string{"REGION", "BUSINESS_DATE@week"}}
	compare := model.PivotSpec{Rows: []string{"REGION", "MONTH@month"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "TARGET_SALES"}, {Function: "avg", Column: "TARGET_SALES"}}}
	cells := &comparedCells{
		columns: []model.ExportColumn{{Header: "Target", Type: "number"}, {Header: "Average target", Type: "number"}},
		fields:  2,
		lines:   [][]any{{"West", "2026-09-01", 300.0, 30.0}, {"West", "2026-10-01", "310", 62.0}, {"North", "2026-10-01", 999.0, 1.0}},
		used:    make([]bool, 3),
	}
	cells.byFields = map[string]int{}
	spreadComparedCells(cells, pivot, compare)
	if cells.spread == nil || cells.spread.days != 7 {
		t.Fatalf("spread = %+v", cells.spread)
	}
	main := &model.SliceExportStream{
		Header: []model.ExportColumn{{Header: "Region"}, {Header: "Week"}, {Header: "Sales", Type: "number"}},
		Rows:   [][]any{{"West", "2026-09-28", 10.0}, {"West", "2026-10-05", 12.0}, {"East", "2026-10-05", 9.0}},
	}
	stream, err := withComparedCells(main, cells, 1)
	if err != nil {
		t.Fatal(err)
	}
	got := drain(t, stream)
	if len(got) != 3 {
		t.Fatalf("a month with no week in the pivot is not a line of its own: %v", got)
	}
	near := func(value any, want float64) bool {
		number, ok := value.(float64)
		return ok && math.Abs(number-want) < 1e-9
	}
	// Mon 28 Sep to Sun 4 Oct: 3 of September's 30 days and 4 of October's 31.
	if !near(got[0][3], 300.0*3/30+310.0*4/31) || !near(got[0][4], (30.0*3+62.0*4)/7) {
		t.Fatalf("week across two months = %v", got[0])
	}
	if !near(got[1][3], 310.0*7/31) {
		t.Fatalf("week in October = %v", got[1])
	}
	if got[2][3] != nil || got[2][4] != nil {
		t.Fatalf("a region with no target has none: %v", got[2])
	}
	if note := comparedNote(compare, cells, nil); !strings.Contains(note[1], "each month shared out over its days") {
		t.Fatalf("note = %q", note[1])
	}
}

func TestACompareByMonthOnBothSidesIsNotSpread(t *testing.T) {
	cells := &comparedCells{fields: 1, lines: [][]any{{"2026-10-01", 1.0}}, used: make([]bool, 1)}
	spreadComparedCells(cells, model.PivotSpec{Rows: []string{"BUSINESS_DATE@month"}}, model.PivotSpec{Rows: []string{"MONTH@month"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "T"}}})
	if cells.spread != nil {
		t.Fatal("month against month is matched as it is")
	}
}
