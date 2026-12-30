package server

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// worked runs a report of formulas over the targets table, by cell.
func spilledRun(t *testing.T, tables []string, formulas map[string]string) *reportRun {
	t.Helper()
	var cells []string
	for cell, formula := range formulas {
		cells = append(cells, formulaCell(cell, formula))
	}
	slices.Sort(cells)
	plan, err := planReport(reportOfCells(strings.Join(cells, ","), tables...), false)
	if err != nil {
		t.Fatal(err)
	}
	run, err := workOut(context.Background(), demo.Provider{}, plan)
	if err != nil {
		t.Fatal(err)
	}
	return run
}

func seen(run *reportRun, cell string) any {
	match := reportReference.FindStringSubmatch(cell)
	row, _ := strconv.Atoi(match[4])
	return run.cell(reportPlace{row, columnNumberOf(match[3])})
}

const largeTable = `{"sheet":"Sales","source":"` + demoSource + `","columns":["region","net_sales","transactions"]}`

func regions(t *testing.T) []string {
	t.Helper()
	page, err := demo.Provider{}.Query(context.Background(), model.QuerySpec{Source: demoSource, Columns: []string{"region"}, Unique: true, Sort: "region", Direction: "asc", Limit: 500})
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, row := range page.Rows {
		out = append(out, row["region"].(string))
	}
	return out
}

func largeTotals(t *testing.T, column string, filters ...model.Filter) model.Totals {
	t.Helper()
	spec := model.QuerySpec{Source: demoSource, Columns: []string{"region", "net_sales", "transactions"}, Limit: 250, Filters: filters}
	if err := model.ValidateQuerySpec(&spec); err != nil {
		t.Fatal(err)
	}
	totals, err := demo.Provider{}.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{column}})
	if err != nil {
		t.Fatal(err)
	}
	return totals
}

func TestAReportSpillsListsAsTheSheetDoes(t *testing.T) {
	names := regions(t)
	run := spilledRun(t, []string{largeTable}, map[string]string{
		"A1": `=UNIQUE(Sales!A:A)`,
		"C1": `=TAKE(SORT(Sales!B:B,1,-1),3)`,
		"E1": `=SUM(C1#)`,
		"E2": `=SUM(TAKE(SORT(Sales!B:B,1,-1),3))`,
		"E3": `=COUNTA(FILTER(Sales!A:A,Sales!A:A="West"))`,
		"E4": `=ROWS(UNIQUE(Sales!A:A))`,
		"E5": `=COUNTA(UNIQUE(Sales!A:A))`,
		"E6": `=SUM(C1:C3)`,
		"E7": `=SUMIFS(Sales!B:B,Sales!A:A,A1)`,
		"E8": `=SUM(FILTER(Sales!B:B,Sales!A:A="nowhere",0))`,
		"G1": `=FILTER(Sales!A:A,Sales!A:A="nowhere")`,
		"H1": `=TAKE(CHOOSECOLS(FILTER(Sales!A:C,(Sales!A:A="West")+(Sales!A:A=A1)),3,1),4)`,
		"K1": `=C1+C2`,
	})
	for index, name := range names {
		if got := seen(run, "A"+strconv.Itoa(index+1)); got != name {
			t.Fatalf("A%d: %v, want %s", index+1, got, name)
		}
	}
	first, second, third := seen(run, "C1").(float64), seen(run, "C2").(float64), seen(run, "C3").(float64)
	if first < second || second < third || third <= 0 {
		t.Fatalf("the top three: %v %v %v", first, second, third)
	}
	top := first + second + third
	for _, cell := range []string{"E1", "E2", "E6"} {
		if got := seen(run, cell); got != top {
			t.Errorf("%s: %v, want %v", cell, got, top)
		}
	}
	west := largeTotals(t, "net_sales", model.Filter{Column: "region", Operator: "equals", Value: "West"})
	one := largeTotals(t, "net_sales", model.Filter{Column: "region", Operator: "equals", Value: names[0]})
	if seen(run, "E3") != float64(west.Rows) || seen(run, "E4") != float64(len(names)) || seen(run, "E5") != float64(len(names)) || seen(run, "E7") != *one.Sum || seen(run, "E8") != 0.0 {
		t.Errorf("figures of lists: %v %v %v %v %v", seen(run, "E3"), seen(run, "E4"), seen(run, "E5"), seen(run, "E7"), seen(run, "E8"))
	}
	if seen(run, "G1") != reportError("#CALC!") || seen(run, "K1") != first+second {
		t.Errorf("%v %v", seen(run, "G1"), seen(run, "K1"))
	}
	if _, ok := seen(run, "H4").(float64); !ok {
		t.Errorf("the chosen columns: %v %v", seen(run, "H4"), seen(run, "I4"))
	}
	// A list in the way of a typed cell is not spilled over it.
	blocked := spilledRun(t, []string{largeTable}, map[string]string{"A1": `=UNIQUE(Sales!A:A)`, "A2": `=1`})
	if seen(blocked, "A1") != reportError("#SPILL!") {
		t.Errorf("blocked: %v", seen(blocked, "A1"))
	}
}

func TestAReportNeverTotalsACutList(t *testing.T) {
	restaurant := `{"sheet":"Sales","source":"` + demoSource + `","columns":["order_id","net_sales","region"]}`
	run := spilledRun(t, []string{restaurant}, map[string]string{
		"A1": `=FILTER(Sales!B:B,Sales!C:C="West")`,
		"B1": `=SUM(A1:A1000)`, "C1": `=SUM(A:A)`, "D1": `=SUM(A1:A10)`, "E1": `=SUM(UNIQUE(Sales!B:B))`,
		"F1": `=SUM(A1#)`,
	})
	if seen(run, "B1") != reportError("#CALC!") || seen(run, "C1") != reportError("#CALC!") || seen(run, "E1") != reportError("#CALC!") {
		t.Errorf("totals of a cut list: %v %v %v", seen(run, "B1"), seen(run, "C1"), seen(run, "E1"))
	}
	if _, ok := seen(run, "D1").(float64); !ok {
		t.Errorf("a stretch of it is whole: %v", seen(run, "D1"))
	}
	west, err := demo.Provider{}.Totals(context.Background(), model.QuerySpec{Source: demoSource, Columns: []string{"net_sales"}, Limit: 250, Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}}, model.TotalsRequest{Columns: []string{"net_sales"}})
	if err != nil || seen(run, "F1") != *west.Sum {
		t.Errorf("all of its rows are totalled: %v %v %v", seen(run, "F1"), west.Sum, err)
	}
	if run.listNote() == "" || !strings.Contains(run.listNote(), "A1") {
		t.Errorf("the cut is named: %q", run.listNote())
	}
}

func TestAReportWorksOutMediansAndPercentiles(t *testing.T) {
	run := spilledRun(t, []string{targetsTable}, map[string]string{
		"A1": `=MEDIAN(Targets!C:C)`,
		"A2": `=PERCENTILE(Targets!C:C,0.9)`,
		"A3": `=QUARTILE.INC(Targets!C:C,1)`,
		"A4": `=LARGE(Targets!C:C,1)`,
		"A5": `=MAX(Targets!C:C)`,
		"A6": `=MEDIAN(B1:B4)`,
		"A7": `=PERCENTILE(B1:B4,0.25)`,
		"A8": `=SMALL(B1:B4,2)`,
		"B1": `=4`, "B2": `=1`, "B3": `=3`, "B4": `=2`,
	})
	totals, err := demo.Provider{}.Totals(context.Background(), model.QuerySpec{Source: targetsSource, Columns: []string{"target_sales"}, Limit: 250}, model.TotalsRequest{Columns: []string{"target_sales"}, Percentiles: []float64{0.5, 0.9, 0.25}})
	if err != nil {
		t.Fatal(err)
	}
	if seen(run, "A1") != *totals.Percentiles[0] || seen(run, "A2") != *totals.Percentiles[1] || seen(run, "A3") != *totals.Percentiles[2] || seen(run, "A4") != seen(run, "A5") {
		t.Errorf("of the table: %v %v %v %v %v", seen(run, "A1"), seen(run, "A2"), seen(run, "A3"), seen(run, "A4"), seen(run, "A5"))
	}
	if seen(run, "A6") != 2.5 || seen(run, "A7") != 1.75 || seen(run, "A8") != 2.0 {
		t.Errorf("of the sheet: %v %v %v", seen(run, "A6"), seen(run, "A7"), seen(run, "A8"))
	}
}

// Another sheet gets only whole totals, the quartiles a pivot offers and the
// headings of a table that hides small groups, as on screen.
func TestAReportHidesWhatASheetMayNotReadOfSmallGroups(t *testing.T) {
	hides := `{"sheet":"Sales","source":"` + demoSource + `","columns":["region","net_sales","transactions"],"hidesSmallGroups":true,"hideBelow":5}`
	run := spilledRun(t, []string{hides}, map[string]string{
		"A1": `=SUM(Sales!B:B)`, "B1": `=MEDIAN(Sales!B:B)`, "C1": `=COUNTA(UNIQUE(Sales!A:A))`,
		"A2": `=PERCENTILE(Sales!B:B,0.9)`, "B2": `=LARGE(Sales!B:B,1)`, "C2": `=SUM(TAKE(SORT(Sales!B:B,1,-1),1))`,
		"D2": `=COUNTA(FILTER(Sales!A:A,Sales!A:A="West"))`, "E2": `=A2+1`,
		"A4": `=UNIQUE(Sales!A:A)`, "B4": `=TAKE(SORT(Sales!B:B,1,-1),3)`, "C4": `=FILTER(Sales!A:A,Sales!A:A="West")`,
		"D4": `=TAKE(SORTBY(Sales!A:A,Sales!B:B),3)`, "F4": `=SUM(B4#)`,
	})
	for _, cell := range []string{"A1", "B1", "C1"} {
		if _, ok := seen(run, cell).(float64); !ok {
			t.Errorf("%s of all the rows is shown: %v", cell, seen(run, cell))
		}
	}
	if seen(run, "A4") != regions(t)[0] {
		t.Errorf("headings are listed: %v", seen(run, "A4"))
	}
	hidden := reportRestricted{hidden: true}
	for _, cell := range []string{"A2", "B2", "C2", "D2", "E2", "B4", "C4", "D4", "F4"} {
		if seen(run, cell) != hidden {
			t.Errorf("%s: %v, want hidden", cell, seen(run, cell))
		}
	}
	// A table of fewer rows than the limit is itself a small group.
	few := `{"sheet":"Targets","source":"` + targetsSource + `","columns":["region","month","target_sales"],"hidesSmallGroups":true,"hideBelow":1000}`
	small := spilledRun(t, []string{few}, map[string]string{"A1": `=SUM(Targets!C:C)`, "A2": `=MEDIAN(Targets!C:C)`, "A3": `=MAX(Targets!C:C)`, "A4": `=COUNTA(UNIQUE(Targets!A:A))`})
	for _, cell := range []string{"A1", "A2", "A3", "A4"} {
		if seen(small, cell) != hidden {
			t.Errorf("%s of too few rows: %v", cell, seen(small, cell))
		}
	}
}

func TestAReportKeepsRestrictedColumnsFromEveryFigure(t *testing.T) {
	restricted := `{"sheet":"Targets","source":"` + targetsSource + `","columns":["region","month","target_sales","target_transactions"],"restricted":["target_sales"],"calculatedColumns":[{"key":"__calculated__band","name":"Band","expression":"=IF([target_sales]>100,\"High\",\"Low\")","type":"text"}]}`
	withBand := strings.Replace(restricted, `"target_transactions"]`, `"target_transactions","__calculated__band"]`, 1)
	run := spilledRun(t, []string{withBand}, map[string]string{
		"A1": `=MEDIAN(Targets!C:C)`, "B1": `=SUM(TAKE(Targets!C:C,3))`, "C1": `=COUNTA(UNIQUE(Targets!E:E))`,
		"D1": `=FILTER(Targets!A:A,Targets!C:C>100)`, "E1": `=SORTBY(Targets!A:A,Targets!C:C)`, "F1": `=UNIQUE(Targets!E:E)`, "G1": `=LARGE(Targets!C:C,1)`, "H1": `=SUM(D1#)`,
	})
	for _, cell := range []string{"A1", "B1", "C1", "D1", "E1", "F1", "G1", "H1"} {
		if seen(run, cell) != (reportRestricted{}) {
			t.Errorf("%s: %v, want restricted", cell, seen(run, cell))
		}
	}
	for formula := range map[string]bool{`=MEDIAN(Targets!C:C)`: true, `=UNIQUE(Targets!C:C)`: true, `=SUM(TAKE(Targets!C:C,3))`: true, `=FILTER(Targets!A:A,Targets!C:C>1)`: true} {
		if _, err := planReport(reportOfCells(formulaCell("A1", formula), restricted), true); err == nil || !strings.Contains(err.Error(), "restricted") {
			t.Errorf("%s is refused as a schedule is made: %v", formula, err)
		}
	}
}

func pivotOfTargets() string {
	return `{"sheet":"Pivot","spec":{"source":"` + targetsSource + `","search":"","filters":[],"rows":["region"],"columns":[],"measures":[{"column":"target_sales","function":"sum"},{"column":"target_transactions","function":"sum"}],"limit":500},` +
		`"fields":[{"dimension":"region","names":["Region"]}],"values":[{"names":["Sum of Target sales"],"measure":0},{"names":["Sum of Target transactions"],"measure":1},{"names":["Share"],"measure":0,"shownAs":"% of total"}],` +
		`"cells":{"B2":{"value":0,"path":[{"dimension":"region","value":"West"}]},"C2":{"value":1,"path":[{"dimension":"region","value":"West"}]},"B9":{"value":0,"path":[]}}}`
}

// pivotReport schedules a report over the pivot and runs it, giving its CSV
// lines.
func pivotReport(t *testing.T, pivot string, rules func(send func(method, path, body string) (string, int)), formulas ...string) []string {
	t.Helper()
	folder, send, done := reportClient(t)
	defer done()
	var cells []string
	for index, formula := range formulas {
		cells = append(cells, formulaCell("A"+strconv.Itoa(index+1), formula))
	}
	body, status := send(http.MethodPost, "", `{"name":"Board","every":"day","at":"07:00","export":{"format":"csv","report":{"sheet":"Summary","cells":[`+strings.Join(cells, ",")+`],"tables":[],"pivots":[`+pivot+`]}}}`)
	if status != http.StatusCreated {
		t.Fatalf("%d %s", status, body)
	}
	var made exportSchedule
	_ = json.Unmarshal([]byte(body), &made)
	if rules != nil {
		rules(send)
	}
	ran := ranReport(t, send, made.ID)
	if ran.LastOutcome != "Written" {
		t.Fatalf("ran: %+v", ran)
	}
	data, err := os.ReadFile(filepath.Join(folder, ran.LastFile))
	if err != nil {
		t.Fatal(err)
	}
	return strings.Split(strings.TrimPrefix(string(data), "\ufeff"), "\r\n")
}

func TestAScheduledReportReadsAPivotsValues(t *testing.T) {
	west := targetsTotal(t, "target_sales", model.TotalsCondition{Column: "region", Criterion: "West"})
	transactions := targetsTotal(t, "target_transactions", model.TotalsCondition{Column: "region", Criterion: "West"})
	all := targetsTotal(t, "target_sales")
	lines := pivotReport(t, pivotOfTargets(), nil,
		`=Pivot!B2`, `=Pivot!C2`, `=Pivot!B9`, `=GETPIVOTDATA("Sum of Target sales",Pivot!A1,"Region","west")`,
		`=GETPIVOTDATA("Sum of Target sales",Pivot!A1)`, `=GETPIVOTDATA("Sum of Target sales",Pivot!A1,"Region","Atlantis")`,
		`=IFERROR(GETPIVOTDATA("nothing",Pivot!A1),"none")`)
	number := func(value float64) string { return numberText(value, value, 'f') }
	want := []string{number(*west.Sum), number(*transactions.Sum), number(*all.Sum), number(*west.Sum), number(*all.Sum), "#REF!", "none"}
	for index, each := range want {
		if lines[index] != each {
			t.Errorf("A%d: %q, want %q (%q)", index+1, lines[index], each, lines)
		}
	}
}

func TestAScheduledReportKeepsAPivotsRulesAndHiding(t *testing.T) {
	restrict := func(send func(method, path, body string) (string, int)) {
		if body, status := send(http.MethodPut, "/restrictions", `{"source":"`+targetsSource+`","restrict":["target_sales"]}`); status != http.StatusNoContent {
			t.Fatalf("%d %s", status, body)
		}
	}
	lines := pivotReport(t, pivotOfTargets(), restrict, `=Pivot!B2`, `=Pivot!C2`, `=GETPIVOTDATA("Sum of Target sales",Pivot!A1)`)
	if lines[0] != "restricted" || lines[2] != "restricted" || lines[1] == "restricted" || lines[1] == "" {
		t.Errorf("restricted: %q", lines)
	}
	// Small groups hidden since, at a limit every group is under.
	hide := func(send func(method, path, body string) (string, int)) {
		if body, status := send(http.MethodPut, "/restrictions", `{"source":"`+targetsSource+`","hideSmallGroups":true,"hideBelow":1000}`); status != http.StatusNoContent {
			t.Fatalf("%d %s", status, body)
		}
	}
	lines = pivotReport(t, pivotOfTargets(), hide, `=Pivot!B2`, `=GETPIVOTDATA("Sum of Target sales",Pivot!A1)`)
	if lines[0] != "hidden" || lines[1] != "hidden" {
		t.Errorf("hidden: %q", lines)
	}
}

func TestAReportRefusesPivotReadingsThatWouldMislead(t *testing.T) {
	for formula, want := range map[string]string{
		`=SUM(Pivot!B2:B5)`:                 "leave out rows added since",
		`=SUM(Pivot!B:B)`:                   "leave out rows added since",
		`=Pivot!A2`:                         "heading",
		`=GETPIVOTDATA("Share",Pivot!A1)`:   "% of total",
		`=GETPIVOTDATA("Sales",Targets!A1)`: "not a pivot",
	} {
		report := reportOfCells(formulaCell("B3", formula), targetsTable)
		var pivot reportPivot
		if err := json.Unmarshal([]byte(pivotOfTargets()), &pivot); err != nil {
			t.Fatal(err)
		}
		report.Pivots = []reportPivot{pivot}
		if _, err := planReport(report, true); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: %v, want %q", formula, err, want)
		}
	}
}

// A list sorted by a column with a custom order follows it, as on screen, and
// so do the totals of its first rows.
func TestAReportsListsFollowCustomSortOrders(t *testing.T) {
	names := regions(t)
	reversed := slices.Clone(names)
	slices.Reverse(reversed)
	order, err := json.Marshal([]model.ValueOrder{{Column: "region", Values: reversed}})
	if err != nil {
		t.Fatal(err)
	}
	ordered := strings.TrimSuffix(largeTable, "}") + `,"sortOrders":` + string(order) + `}`
	run := spilledRun(t, []string{ordered}, map[string]string{
		"A1": `=TAKE(SORT(Sales!A:A),1)`, "B1": `=TAKE(SORT(UNIQUE(Sales!A:A)),1)`, "C1": `=TAKE(SORT(Sales!A:A,1,-1),1)`,
		"D1": `=TAKE(SORTBY(Sales!B:B,Sales!A:A,1,Sales!B:B,-1),3)`, "E1": `=SUM(D1#)`,
		"E2": `=SUM(TAKE(SORTBY(Sales!B:B,Sales!A:A,1,Sales!B:B,-1),3))`,
	})
	last := names[len(names)-1]
	if seen(run, "A1") != last || seen(run, "B1") != last || seen(run, "C1") != names[0] {
		t.Errorf("in the custom order: %v %v %v", seen(run, "A1"), seen(run, "B1"), seen(run, "C1"))
	}
	plain := spilledRun(t, []string{largeTable}, map[string]string{"E2": `=SUM(TAKE(SORTBY(Sales!B:B,Sales!A:A,1,Sales!B:B,-1),3))`})
	if seen(run, "E1") != seen(run, "E2") || seen(run, "E2") == seen(plain, "E2") {
		t.Errorf("totals over the order: %v %v, without it %v", seen(run, "E1"), seen(run, "E2"), seen(plain, "E2"))
	}
	// The order of a restricted column is not followed or sent on.
	table := reportTable{Restricted: []string{"region"}, SortOrders: []model.ValueOrder{{Column: "region", Values: reversed}}}
	if orders := table.sortOrdersOf([]model.SortKey{{Column: "region"}}); orders != nil {
		t.Errorf("restricted: %v", orders)
	}
	for _, bad := range []string{`[{"column":"","values":["a"]}]`, `[{"column":"region","values":[" "]}]`, `[{"column":"region","values":["a"]},{"column":"Region","values":["b"]}]`} {
		report := reportOfCells(formulaCell("A1", `=SORT(Sales!A:A)`), strings.TrimSuffix(largeTable, "}")+`,"sortOrders":`+bad+`}`)
		if _, err := planReport(report, false); err == nil || !strings.Contains(err.Error(), "custom sort order") {
			t.Errorf("%s: %v", bad, err)
		}
	}
}

// A table that hides small groups lists only distinct labels, in an order the
// labels alone give: not the order its sheet shows, which may be of a figure.
func TestAReportsHiddenTableListsOnlyDistinctLabels(t *testing.T) {
	hides := `{"sheet":"Sales","source":"` + demoSource + `","columns":["region","status","net_sales"],"hidesSmallGroups":true,"hideBelow":5,"sort":"net_sales","direction":"desc"}`
	run := spilledRun(t, []string{hides}, map[string]string{
		"A1": `=TAKE(Sales!A:B,3)`, "D1": `=SORT(Sales!A:A)`, "F1": `=COUNTA(SORT(Sales!A:A))`,
		"G1": `=TAKE(UNIQUE(Sales!A:A),1)`, "H1": `=COUNTA(TAKE(Sales!A:A,3))`,
	})
	hidden := reportRestricted{hidden: true}
	for _, cell := range []string{"A1", "D1", "H1"} {
		if seen(run, cell) != hidden {
			t.Errorf("%s: %v, want hidden", cell, seen(run, cell))
		}
	}
	if seen(run, "G1") != regions(t)[0] {
		t.Errorf("by the labels: %v", seen(run, "G1"))
	}
	if _, ok := seen(run, "F1").(float64); !ok {
		t.Errorf("the rows of the whole table: %v", seen(run, "F1"))
	}
}

// The totals a list formula's own values ask for count among the run's.
func TestAReportCountsTheTotalsAListsValuesAsk(t *testing.T) {
	sum := strings.TrimSuffix(strings.Repeat("SUM(Sales!B:B)+", 30), "+")
	var cells []string
	for at := range 4 {
		cells = append(cells, formulaCell(columnName(at*2)+"1", `=FILTER(Sales!A:A,Sales!B:B>`+sum+`)`))
	}
	_, err := planReport(reportOfCells(strings.Join(cells, ","), largeTable), false)
	if err == nil || !strings.Contains(err.Error(), "at most 100 totals") {
		t.Fatalf("%v", err)
	}
	if _, err := planReport(reportOfCells(strings.Join(cells[:3], ","), largeTable), false); err != nil {
		t.Fatal(err)
	}
}
