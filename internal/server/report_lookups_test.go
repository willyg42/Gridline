package server

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

const targetsOfReport = `{"sheet":"Targets","source":"` + targetsSource + `","columns":["region","month","target_sales","target_transactions"]}`

// targetRowsSorted are the targets in the order a query gives them.
func targetRowsSorted(t *testing.T, sort string, orders []model.ValueOrder) []map[string]any {
	t.Helper()
	spec := model.QuerySpec{Source: targetsSource, Columns: []string{"region", "month", "target_sales", "target_transactions"}, Limit: 500, Sort: sort, Direction: "asc", SortOrders: orders}
	if err := model.ValidateQuerySpec(&spec); err != nil {
		t.Fatal(err)
	}
	page, err := demo.Provider{}.Query(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	return page.Rows
}

func TestAReportLooksValuesUpAsTheSheetDoes(t *testing.T) {
	rows := targetRowsSorted(t, "", nil)
	west := -1
	for at, row := range rows {
		if row["region"] == "West" {
			west = at
			break
		}
	}
	first, _ := numericValue(rows[west]["target_sales"])
	count, _ := numericValue(rows[west]["target_transactions"])
	run := spilledRun(t, []string{targetsOfReport}, map[string]string{
		"A1": `=XLOOKUP("west",Targets!A:A,Targets!C:C)`,
		"A2": `=VLOOKUP("West",Targets!A:D,3,FALSE)`,
		"A3": `=INDEX(Targets!C:C,MATCH("West",Targets!A:A,0))`,
		"A4": `=MATCH("West",Targets!A:A,0)`,
		"A5": `=XMATCH("West",Targets!A:A)`,
		"A6": `=XLOOKUP("Nowhere",Targets!A:A,Targets!C:C,"none")`,
		"A7": `=XLOOKUP("Nowhere",Targets!A:A,Targets!C:C)`,
		"A8": `=IFERROR(MATCH("Nowhere",Targets!A:A,0),0)`,
		"A9": `=INDEX(Targets!D:D,XMATCH("West",Targets!A:A))`,
		"B1": `=A1+A2+A3`,
	})
	for _, cell := range []string{"A1", "A2", "A3"} {
		if got := seen(run, cell); got != first {
			t.Errorf("%s: %v, want %v", cell, got, first)
		}
	}
	if seen(run, "A4") != float64(west+1) || seen(run, "A5") != float64(west+1) || seen(run, "A6") != "none" || seen(run, "A7") != reportError("#N/A") || seen(run, "A8") != 0.0 || seen(run, "A9") != count || seen(run, "B1") != 3*first {
		t.Errorf("%v %v %v %v %v %v %v", seen(run, "A4"), seen(run, "A5"), seen(run, "A6"), seen(run, "A7"), seen(run, "A8"), seen(run, "A9"), seen(run, "B1"))
	}
}

// A sheet sorted by a custom order is looked through in that order.
func TestAReportLooksUpInTheSheetsCustomOrder(t *testing.T) {
	orders := []model.ValueOrder{{Column: "region", Values: []string{"West", "Southeast"}}}
	rows := targetRowsSorted(t, "region", orders)
	second := -1
	for at, row := range rows {
		if row["region"] == "Southeast" {
			second = at
			break
		}
	}
	sorted := `{"sheet":"Targets","source":"` + targetsSource + `","columns":["region","month","target_sales","target_transactions"],"sort":"region","direction":"asc","sortOrders":[{"column":"region","values":["West","Southeast"]}]}`
	run := spilledRun(t, []string{sorted}, map[string]string{"A1": `=MATCH("Southeast",Targets!A:A,0)`, "A2": `=MATCH("West",Targets!A:A,0)`})
	if seen(run, "A1") != float64(second+1) || seen(run, "A2") != 1.0 || second == 0 {
		t.Errorf("%v %v want %d", seen(run, "A1"), seen(run, "A2"), second+1)
	}
}

func TestAReportTakesTheMedianOfAFilterOrAnIf(t *testing.T) {
	spec := model.QuerySpec{Source: targetsSource, Columns: []string{"target_sales"}, Limit: 250, Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}}
	want, err := demo.Provider{}.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{"target_sales"}, Percentiles: []float64{0.5}})
	if err != nil || len(want.Percentiles) != 1 {
		t.Fatal(err)
	}
	high, err := demo.Provider{}.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{"target_sales"}, Percentiles: []float64{0.9}})
	if err != nil {
		t.Fatal(err)
	}
	run := spilledRun(t, []string{targetsOfReport}, map[string]string{
		"A1": `=MEDIAN(FILTER(Targets!C:C,Targets!A:A="West"))`,
		"A2": `=MEDIAN(IF(Targets!A:A="West",Targets!C:C))`,
		"A3": `=MEDIAN(IF(Targets!A:A="West",Targets!C:C,""))`,
		"A4": `=PERCENTILE(FILTER(Targets!C:C,Targets!A:A="West"),0.9)`,
		"A5": `=MEDIAN(FILTER(Targets!C:C,Targets!A:A="Nowhere"))`,
		"A6": `=MEDIAN(IF(Targets!A:A="Nowhere",Targets!C:C))`,
		"A7": `=LARGE(FILTER(Targets!C:C,Targets!A:A="West"),1)`,
	})
	for _, cell := range []string{"A1", "A2", "A3"} {
		if got := seen(run, cell); got != *want.Percentiles[0] {
			t.Errorf("%s: %v, want %v", cell, got, *want.Percentiles[0])
		}
	}
	if seen(run, "A4") != *high.Percentiles[0] || seen(run, "A5") != reportError("#CALC!") || seen(run, "A6") != reportError("#NUM!") {
		t.Errorf("%v %v %v", seen(run, "A4"), seen(run, "A5"), seen(run, "A6"))
	}
	if _, ok := seen(run, "A7").(float64); !ok {
		t.Errorf("A7: %v", seen(run, "A7"))
	}
}

func TestAReportRefusesALookupItCannotDoExactly(t *testing.T) {
	for formula, why := range map[string]string{
		`=XLOOKUP("West",Targets!A:A,Targets!C:C,"x",-1)`:    "exact",
		`=XLOOKUP("West",Targets!A:A,Targets!C:C,"x",0,-1)`:  "first match",
		`=VLOOKUP("West",Targets!A:D,3)`:                     "FALSE",
		`=MATCH("West",Targets!A:A)`:                         "exact",
		`=MATCH("West",Targets!A:A,1)`:                       "exact",
		`=XMATCH("West",Targets!A:A,0,2)`:                    "binary",
		`=INDEX(Targets!C:C,3)`:                              "number",
		`=XLOOKUP("West",Targets!A2:A9,Targets!C2:C9)`:       "whole column",
		`=MEDIAN(IF(Targets!A:A="West",Targets!C:C,0))`:      "third argument",
		`=MEDIAN(FILTER(Targets!C:D,Targets!A:A="West"))`:    "several columns",
		`=XLOOKUP("West",Targets!A:A,Targets!C:C,Other!A:A)`: "",
	} {
		_, err := planReport(reportOfCells(formulaCell("A1", formula), targetsOfReport), true)
		if err == nil || !strings.Contains(err.Error(), why) || !strings.Contains(err.Error(), "A1") {
			t.Errorf("%s: %v", formula, err)
		}
	}
	restricted := `{"sheet":"Targets","source":"` + targetsSource + `","columns":["region","month","target_sales","target_transactions"],"restricted":["target_sales"]}`
	if _, err := planReport(reportOfCells(formulaCell("A1", `=XLOOKUP("West",Targets!A:A,Targets!C:C)`), restricted), true); err == nil || !strings.Contains(err.Error(), "restricted") {
		t.Errorf("restricted: %v", err)
	}
	run := spilledRun(t, []string{restricted}, map[string]string{"A1": `=XLOOKUP("West",Targets!A:A,Targets!C:C)`, "A2": `=MEDIAN(IF(Targets!A:A="West",Targets!C:C))`, "A3": `=MATCH("West",Targets!A:A,0)`})
	if _, ok := seen(run, "A1").(reportRestricted); !ok {
		t.Errorf("A1: %v", seen(run, "A1"))
	}
	if _, ok := seen(run, "A2").(reportRestricted); !ok {
		t.Errorf("A2: %v", seen(run, "A2"))
	}
}

// A lookup is one row's figure, so a table that hides small groups has none.
func TestAReportsLookupsAreHiddenWhereSmallGroupsAre(t *testing.T) {
	hidden := `{"sheet":"Targets","source":"` + targetsSource + `","columns":["region","month","target_sales","target_transactions"],"hidesSmallGroups":true,"hideBelow":5}`
	run := spilledRun(t, []string{hidden}, map[string]string{"A1": `=XLOOKUP("West",Targets!A:A,Targets!C:C)`, "A2": `=MATCH("West",Targets!A:A,0)`, "A3": `=MEDIAN(FILTER(Targets!C:C,Targets!A:A="West"))`, "A4": `=A1+1`})
	for _, cell := range []string{"A1", "A2", "A3", "A4"} {
		if withheld, ok := seen(run, cell).(reportRestricted); !ok || !withheld.hidden {
			t.Errorf("%s: %v", cell, seen(run, cell))
		}
		if run.whys[reportPlace{int(cell[1] - '0'), 0}] == "" {
			t.Errorf("%s says no reason", cell)
		}
	}
}

// A run with a hiding pivot gives the pivot's own figures, and hides the rest.
func TestAScheduledRunGivesTheHidingPivotsOwnFigures(t *testing.T) {
	app := identityApp()
	app.provider = demo.Provider{}
	pivot := hidingPivot{Plain: []int{0, 1, 2}, Spec: model.PivotSpec{Source: targetsSource, Rows: []string{"region"}, Measures: []model.AggregateMeasure{
		{Function: "count"}, {Column: "target_sales", Function: "sum"}, {Column: "target_sales", Function: "median"},
	}, HideSmall: &model.PivotSmallGroups{Below: 2, Rows: []string{"region"}}}}
	table := reportTable{Sheet: "Targets", Source: targetsSource, Columns: []string{"region", "month", "target_sales", "target_transactions"}, HidesSmallGroups: true, HideBelow: 2, HidingPivots: []hidingPivot{pivot}}
	encoded, _ := json.Marshal(table)
	report := reportOfCells(strings.Join([]string{
		formulaCell("A1", `=COUNTIFS(Targets!A:A,"West")`),
		formulaCell("A2", `=SUMIFS(Targets!C:C,Targets!A:A,"West")`),
		formulaCell("A3", `=MEDIAN(FILTER(Targets!C:C,Targets!A:A="West"))`),
		formulaCell("A4", `=MEDIAN(IF(Targets!A:A="West",Targets!C:C))`),
		formulaCell("A5", `=AVERAGEIFS(Targets!C:C,Targets!A:A,"West")`),
		formulaCell("A6", `=COUNTIFS(Targets!A:A,"<>West")`),
		formulaCell("A7", `=SUMIFS(Targets!C:C,Targets!A:A,"West",Targets!B:B,"2026-01-01")`),
	}, ","), string(encoded))
	stored, _ := json.Marshal(report)
	plan, err := planReport(report, false)
	if err != nil {
		t.Fatal(err)
	}
	run, err := workOutWith(context.Background(), demo.Provider{}, plan, nil, app.reportFigureReader(time.Now()))
	if err != nil {
		t.Fatal(err)
	}
	filtered := targetsTotal(t, "target_sales", model.TotalsCondition{Column: "region", Criterion: "West"})
	if seen(run, "A1") != float64(filtered.Rows) || seen(run, "A2") != *filtered.Sum {
		t.Errorf("%v %v, want %d %v (%v)", seen(run, "A1"), seen(run, "A2"), filtered.Rows, *filtered.Sum, run.whys)
	}
	if _, ok := seen(run, "A3").(float64); !ok || seen(run, "A3") != seen(run, "A4") {
		t.Errorf("medians: %v %v %v", seen(run, "A3"), seen(run, "A4"), run.whys)
	}
	for _, cell := range []string{"A5", "A6", "A7"} {
		if withheld, ok := seen(run, cell).(reportRestricted); !ok || !withheld.hidden {
			t.Errorf("%s: %v", cell, seen(run, cell))
		}
	}
	if after, _ := json.Marshal(report); string(after) != string(stored) {
		t.Error("the stored report changed")
	}
}
