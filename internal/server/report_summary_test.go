package server

import (
	"context"
	"encoding/json"
	"maps"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// workedReport works a sheet out with the demo's rows, pivots included.
func workedReport(t *testing.T, tables []string, formulas map[string]string) *reportRun {
	t.Helper()
	var cells []string
	for cell, formula := range formulas {
		cells = append(cells, formulaCell(cell, formula))
	}
	slices.Sort(cells)
	report := reportOfCells(strings.Join(cells, ","), tables...)
	before, _ := json.Marshal(report)
	plan, err := planReport(report, false)
	if err != nil {
		t.Fatal(err)
	}
	app := identityApp()
	run, err := workOutWith(context.Background(), app.provider.(model.TotalsProvider), plan, app.reportPivotReader(time.Now()))
	if err != nil {
		t.Fatal(err)
	}
	showReport(run)
	// The stored schedule is what was given: a run changes none of it.
	if after, _ := json.Marshal(report); string(after) != string(before) {
		t.Fatalf("the report was changed: %s", after)
	}
	return run
}

func targetsByRegion(t *testing.T, column string) map[string]float64 {
	t.Helper()
	totals := map[string]float64{}
	for _, region := range []string{"West", "Southeast", "Northeast", "Midwest", "Central", "Southwest"} {
		if total := targetsTotal(t, column, model.TotalsCondition{Column: "region", Criterion: region}); total.Sum != nil {
			totals[region] = *total.Sum
		}
	}
	return totals
}

const targetRegions = `{"sheet":"Targets","source":"` + targetsSource + `","columns":["region","month","target_sales","target_transactions"]`

func TestAReportSpillsGroupedSummaries(t *testing.T) {
	wanted := targetsByRegion(t, "target_sales")
	all := *targetsTotal(t, "target_sales").Sum
	run := workedReport(t, []string{targetRegions + `}`}, map[string]string{
		"A1":  `=GROUPBY(Targets!A:A,Targets!C:C,SUM)`,
		"D1":  `=GROUPBY(Targets!A:A,Targets!C:C,SUM,3,0,-2)`,
		"G1":  `=TAKE(GROUPBY(Targets!A:A,Targets!C:C,SUM,,-1),2)`,
		"J1":  `=PIVOTBY(Targets!A:A,Targets!B:B,Targets!C:C,SUM)`,
		"A20": `=SUM(B1:B3)`,
		"A21": `=GROUPBY(Targets!A:A,Targets!C:C,SUM,,,,Targets!A:A="West")`,
		"A30": `=SUM(A21#)`,
	})
	names := slices.Sorted(maps.Keys(wanted))
	for at, name := range names {
		row := strconv.Itoa(at + 1)
		if seen(run, "A"+row) != name || seen(run, "B"+row) != wanted[name] {
			t.Errorf("row %s: %v %v, want %s %v", row, seen(run, "A"+row), seen(run, "B"+row), name, wanted[name])
		}
	}
	foot := strconv.Itoa(len(names) + 1)
	if seen(run, "A"+foot) != "Total" || seen(run, "B"+foot) != all {
		t.Errorf("total: %v %v", seen(run, "A"+foot), seen(run, "B"+foot))
	}
	// A heading, then the largest first and no total.
	largest := slices.Clone(names)
	slices.SortFunc(largest, func(a, b string) int { return int(wanted[b] - wanted[a]) })
	if seen(run, "D2") != largest[0] || seen(run, "E2") != wanted[largest[0]] || seen(run, "D"+strconv.Itoa(len(names)+2)) != (reportBlank{}) {
		t.Errorf("sorted: %v %v %v", seen(run, "D1"), seen(run, "D2"), seen(run, "E2"))
	}
	if seen(run, "G1") != "Total" || seen(run, "H1") != all || seen(run, "G2") != names[0] || seen(run, "G3") != (reportBlank{}) {
		t.Errorf("taken: %v %v %v %v", seen(run, "G1"), seen(run, "H1"), seen(run, "G2"), seen(run, "G3"))
	}
	if seen(run, "J2") != names[0] {
		t.Errorf("pivot: %v", seen(run, "J2"))
	}
	if seen(run, "A21") != "West" || seen(run, "B21") != wanted["West"] {
		t.Errorf("filtered: %v %v", seen(run, "A21"), seen(run, "B21"))
	}
}

func TestAReportPutsGroupsInTheSheetsCustomOrder(t *testing.T) {
	ordered := targetRegions + `,"sortOrders":[{"column":"region","values":["West","Southeast"]}]}`
	run := workedReport(t, []string{ordered}, map[string]string{"A1": `=GROUPBY(Targets!A:A,Targets!C:C,SUM)`})
	if seen(run, "A1") != "West" || seen(run, "A2") != "Southeast" {
		t.Errorf("%v %v", seen(run, "A1"), seen(run, "A2"))
	}
}

func TestAReportSpillsATotalForEachCriterion(t *testing.T) {
	names := regions(t)
	sum := map[string]float64{}
	for _, name := range names {
		sum[name] = *largeTotals(t, "net_sales", model.Filter{Column: "region", Operator: "equals", Value: name}).Sum
	}
	cells := map[string]string{
		"A1": `=UNIQUE(Sales!A:A)`,
		"B1": `=SUMIFS(Sales!B:B,Sales!A:A,A1#)`,
		"C1": `=COUNTIFS(Sales!A:A,A1:A2)`,
		"D1": `=AVERAGEIFS(Sales!B:B,Sales!A:A,A1:A2,Sales!A:A,"<>")`,
		"E1": `=SUM(SUMIFS(Sales!B:B,Sales!A:A,A1#))`,
		"F1": `=SUM(B1#)`,
		"A9": `=MATCH(A2,A1:A4,0)`,
		"B9": `=XMATCH("nowhere",A1#)`,
		"C9": `=XMATCH(A1,A1#,0,-1)`,
		"D9": `=MATCH(A1,A1:B2,0)`,
		// The criteria are a list further down and to the right of the total.
		"A20": `=SUMIFS(Sales!B:B,Sales!A:A,C20:C21)`,
		"C20": `=UNIQUE(Sales!A:A)`,
	}
	run := workedReport(t, []string{largeTable}, cells)
	total := *largeTotals(t, "net_sales").Sum
	for at, name := range names {
		if got := seen(run, "B"+strconv.Itoa(at+1)); got != sum[name] {
			t.Errorf("B%d: %v, want %v", at+1, got, sum[name])
		}
	}
	if seen(run, "E1") != total || seen(run, "F1") != total || seen(run, "A20") != sum[names[0]] || seen(run, "A21") != sum[names[1]] {
		t.Errorf("totals: %v %v %v %v", seen(run, "E1"), seen(run, "F1"), seen(run, "A20"), seen(run, "A21"))
	}
	if count, ok := seen(run, "C2").(float64); !ok || count == 0 || seen(run, "C3") != (reportBlank{}) {
		t.Errorf("counts: %v %v", seen(run, "C1"), seen(run, "C2"))
	}
	if seen(run, "A9") != 2.0 || seen(run, "B9") != reportError("#N/A") || seen(run, "C9") != 1.0 || seen(run, "D9") != reportError("#N/A") {
		t.Errorf("match: %v %v %v %v", seen(run, "A9"), seen(run, "B9"), seen(run, "C9"), seen(run, "D9"))
	}
}

func TestAReportKeepsSummariesAndSpilledTotalsFromHiddenAndRestrictedRows(t *testing.T) {
	formulas := map[string]string{
		"A1": `=GROUPBY(Targets!A:A,Targets!C:C,SUM)`,
		"D1": `=SUMIFS(Targets!C:C,Targets!A:A,F1:F2)`,
		"H1": `=SUM(SUMIFS(Targets!C:C,Targets!A:A,F1:F2))`,
	}
	for name, table := range map[string]string{"hidden": targetRegions + `,"hidesSmallGroups":true}`, "restricted": targetRegions + `,"restricted":["target_sales"]}`} {
		run := workedReport(t, []string{table}, formulas)
		for _, cell := range []string{"A1", "D1", "H1"} {
			if withheld, ok := seen(run, cell).(reportRestricted); !ok || withheld.hidden != (name == "hidden") {
				t.Errorf("%s %s: %v", name, cell, seen(run, cell))
			}
		}
		if seen(run, "B1") != (reportBlank{}) || seen(run, "D2") != (reportBlank{}) {
			t.Errorf("%s spilled: %v %v", name, seen(run, "B1"), seen(run, "D2"))
		}
	}
}

func TestAReportRefusesSummariesAndCriteriaItCannotWorkOut(t *testing.T) {
	for formula, why := range map[string]string{
		`=GROUPBY(Targets!A:A,Targets!C:C,PRODUCT)`:      "PRODUCT",
		`=SUM(GROUPBY(Targets!A:A,Targets!C:C,SUM))`:     "inside a calculation",
		`=GROUPBY(Targets!A:A,Targets!C:C,SUM,,2)`:       "total depth",
		`=SUMIFS(Targets!C:C,Targets!A:A,B1:B600)`:       "more than 500",
		`=COUNTIFS(Targets!A:A,B1:B2,Targets!B:B,C1:C2)`: "more than one criterion",
		`=SUMIFS(Targets!C:C,Targets!A:A,B1#)`:           "no list formula",
		`=MATCH("West",B1:B5)`:                           "exact matches",
		`=INDEX(Targets!C:C,MATCH("West",B1:B5,0))`:      "whole column",
		`=SUMIFS(Targets!C:C,Targets!A:A,Targets!A:A)`:   "",
	} {
		_, err := planReport(reportOfCells(formulaCell("A1", formula), targetRegions+`}`), false)
		if err == nil || !strings.Contains(err.Error(), why) {
			t.Errorf("%s: %v", formula, err)
		}
	}
}

func TestAScheduledReportSendsAGroupedSummaryAndSpilledTotals(t *testing.T) {
	folder, send, done := reportClient(t)
	defer done()
	cells := formulaCell("A1", "=GROUPBY(Targets!A:A,Targets!C:C,SUM)") + "," + formulaCell("D1", "=SUMIFS(Targets!C:C,Targets!A:A,A1:A2)") + "," + formulaCell("F1", `=MATCH(A2,A1:A4,0)`)
	body, status := send(http.MethodPost, "", `{"name":"Board","every":"day","at":"07:00","export":{"format":"csv","report":{"sheet":"Summary","cells":[`+cells+`],"tables":[`+targetRegions+`}]}}}`)
	if status != http.StatusCreated {
		t.Fatalf("%d %s", status, body)
	}
	var made exportSchedule
	_ = json.Unmarshal([]byte(body), &made)
	ran := ranReport(t, send, made.ID)
	if ran.LastOutcome != "Written" {
		t.Fatalf("ran: %+v", ran)
	}
	data, err := os.ReadFile(filepath.Join(folder, ran.LastFile))
	if err != nil {
		t.Fatal(err)
	}
	wanted := targetsByRegion(t, "target_sales")
	names := slices.Sorted(maps.Keys(wanted))
	lines := strings.Split(strings.TrimPrefix(string(data), "\ufeff"), "\r\n")
	first := names[0] + "," + numberText(wanted[names[0]], wanted[names[0]], 'f') + ",," + numberText(wanted[names[0]], wanted[names[0]], 'f') + ",,2"
	if lines[0] != first || !strings.HasPrefix(lines[len(names)], "Total,") {
		t.Errorf("%q, want %q", lines, first)
	}
}
