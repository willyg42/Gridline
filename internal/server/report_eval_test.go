package server

import (
	"context"
	"math"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
)

// The values the sheet's own ROUND, ROUNDUP and ROUNDDOWN give
// (web/formula-engine.js), which a run has to give too.
func TestAReportRoundsAsTheSheetDoes(t *testing.T) {
	for _, row := range []struct {
		number          float64
		digits          int
		round, up, down float64
	}{
		{8.575, 0, 9, 9, 8},
		{8.575, 1, 8.6, 8.6, 8.5},
		{8.575, 2, 8.57, 8.58, 8.57},
		{8.575, -1, 10, 10, 0},
		{1.005, 0, 1, 2, 1},
		{1.005, 1, 1, 1.1, 1},
		{1.005, 2, 1.01, 1.01, 1},
		{1.005, -1, 0, 10, 0},
		{2.5, 0, 3, 3, 2},
		{2.5, 1, 2.5, 2.5, 2.5},
		{2.5, 2, 2.5, 2.5, 2.5},
		{2.5, -1, 0, 10, 0},
		{-2.5, 0, -3, -3, -2},
		{-2.5, 1, -2.5, -2.5, -2.5},
		{-2.5, 2, -2.5, -2.5, -2.5},
		{-2.5, -1, 0, -10, 0},
		{2.675, 0, 3, 3, 2},
		{2.675, 1, 2.7, 2.7, 2.6},
		{2.675, 2, 2.68, 2.68, 2.67},
		{2.675, -1, 0, 10, 0},
		{1.45, 0, 1, 2, 1},
		{1.45, 1, 1.5, 1.5, 1.4},
		{1.45, 2, 1.45, 1.45, 1.45},
		{1.45, -1, 0, 10, 0},
		{1.1, 0, 1, 2, 1},
		{1.1, 1, 1.1, 1.1, 1.1},
		{1.1, 2, 1.1, 1.1, 1.1},
		{1.1, -1, 0, 10, 0},
		{0.30000000000000004, 0, 0, 1, 0},
		{0.30000000000000004, 1, 0.3, 0.3, 0.3},
		{0.30000000000000004, 2, 0.3, 0.3, 0.3},
		{0.30000000000000004, -1, 0, 10, 0},
		{1234.5678, 0, 1235, 1235, 1234},
		{1234.5678, 1, 1234.6, 1234.6, 1234.5},
		{1234.5678, 2, 1234.57, 1234.57, 1234.56},
		{1234.5678, -1, 1230, 1240, 1230},
		{-1.01, 0, -1, -2, -1},
		{-1.01, 1, -1, -1.1, -1},
		{-1.01, 2, -1.01, -1.01, -1.01},
		{-1.01, -1, 0, -10, 0},
		{-0.005, 0, 0, -1, 0},
		{-0.005, 1, 0, -0.1, 0},
		{-0.005, 2, -0.01, -0.01, 0},
		{-0.005, -1, 0, -10, 0},
		{123456789.125, 0, 123456789, 123456790, 123456789},
		{123456789.125, 1, 123456789.1, 123456789.2, 123456789.1},
		{123456789.125, 2, 123456789.13, 123456789.13, 123456789.12},
		{123456789.125, -1, 123456790, 123456790, 123456780},
		{1.015, 0, 1, 2, 1},
		{1.015, 1, 1, 1.1, 1},
		{1.015, 2, 1.02, 1.02, 1.01},
		{1.015, -1, 0, 10, 0},
	} {
		for name, want := range map[string]float64{"ROUND": row.round, "ROUNDUP": row.up, "ROUNDDOWN": row.down} {
			got, ok := roundReport(name, row.number, row.digits).(float64)
			if !ok || (got != want && math.Abs(got-want) != 0) {
				t.Errorf("%s(%v,%d) = %v, want %v", name, row.number, row.digits, got, want)
			}
		}
	}
}

func worked(ctx context.Context, t *testing.T, cells []string, tables ...string) (*reportRun, error) {
	t.Helper()
	plan, err := planReport(reportOfCells(strings.Join(cells, ","), tables...), false)
	if err != nil {
		t.Fatal(err)
	}
	return workOut(ctx, demo.Provider{}, plan)
}

func TestAnErrorInARangeIsTheAnswerAsOnTheSheet(t *testing.T) {
	cells := []string{formulaCell("Z1", `=SUM(Targets!C:C)`), formulaCell("A1", `=1/0`), `{"cell":"A2","text":"#REF!"}`, formulaCell("C1", `=SUM(C1:C2,1)`)}
	want := map[string]any{
		`=SUM(A1:A1,5)`:                 reportError("#DIV/0!"),
		`=COUNT(A1:A1)`:                 reportError("#DIV/0!"),
		`=COUNTA(A2:A3)`:                reportError("#REF!"),
		`=CONCAT(A1:A1)`:                reportError("#DIV/0!"),
		`=IFERROR(MAX(A1:A2),"caught")`: "caught",
	}
	places := map[reportPlace]string{}
	row := 4
	for formula := range want {
		row++
		places[reportPlace{row, 1}] = formula
		cells = append(cells, formulaCell(reportPlace{row, 1}.name(), formula))
	}
	run, err := worked(context.Background(), t, cells, targetsTable)
	if err != nil {
		t.Fatal(err)
	}
	for place, formula := range places {
		if got := run.cell(place); got != want[formula] {
			t.Errorf("%s: %#v, want %#v", formula, got, want[formula])
		}
	}
	if got := run.cell(reportPlace{1, 2}); got != reportError("#CYCLE!") {
		t.Errorf("a range holding itself: %#v", got)
	}
}

func TestAReportIsBoundedInWhatItJoinsAndReads(t *testing.T) {
	join := func(ref string) string { return "=" + strings.TrimSuffix(strings.Repeat(ref+"&", 300), "&") }
	cells := []string{formulaCell("Z1", `=SUM(Targets!C:C)`), `{"cell":"A1","text":"` + strings.Repeat("x", 2000) + `"}`, formulaCell("B1", join("A1")), formulaCell("C1", join("B1"))}
	if _, err := worked(context.Background(), t, cells, targetsTable); err == nil || !strings.Contains(err.Error(), "characters of text") {
		t.Errorf("a long join: %v", err)
	}
	cells = []string{formulaCell("Z1", `=SUM(Targets!C:C)`)}
	for row := 2; row <= 100; row++ {
		cells = append(cells, formulaCell(reportPlace{row, 0}.name(), `=SUM(B1:AZ500)`))
	}
	if _, err := worked(context.Background(), t, cells, targetsTable); err == nil || !strings.Contains(err.Error(), "more cells") {
		t.Errorf("many ranges: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := worked(ctx, t, []string{formulaCell("Z1", `=SUM(A1:AZ500)+SUM(Targets!C:C)`)}, targetsTable); err == nil {
		t.Error("a cancelled run")
	}
}

func TestNothingBesideAWithheldColumnStandsInItsPlace(t *testing.T) {
	pay := `{"sheet":"Pay","source":"` + targetsSource + `","columns":["region","target_sales"],"restricted":["target_sales"]}`
	hides := `{"sheet":"Staff","source":"` + targetsSource + `","columns":["region","target_sales"],"hidesSmallGroups":true}`
	for formula, want := range map[string]reportRestricted{
		`=IFERROR(COUNTIFS(Pay!B:B,">90000",Pay!A:A,1/0),"none")`: {},
		`=IFERROR(SUM(1/0,Pay!B:B),"none")`:                       {},
		`=IFERROR(COUNTIFS(Staff!A:A,1/0),"none")`:                {hidden: true},
	} {
		run, err := worked(context.Background(), t, []string{formulaCell("A1", formula)}, pay, hides)
		if err != nil {
			t.Fatal(err)
		}
		if got := run.cell(reportPlace{1, 0}); got != want {
			t.Errorf("%s: %#v", formula, got)
		}
	}
}
