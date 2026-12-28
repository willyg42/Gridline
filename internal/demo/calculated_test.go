package demo

import (
	"context"
	"math"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func calculatedValue(t *testing.T, expression, columnType string) any {
	t.Helper()
	table, err := tableFor([]model.CalculatedColumnSpec{{Key: "__calculated__x", Name: "X", Expression: expression, Type: columnType}})
	if err != nil {
		t.Fatalf("%s: %v", expression, err)
	}
	return table.row(0)["__calculated__x"]
}

func TestDemoCalculatedColumnsGiveTheWarehouseAnswers(t *testing.T) {
	// Row 0: Central, 2026-10-27 (a Tuesday), net sales 18,500, 820 transactions, labor 20.5%, On plan.
	cases := []struct {
		expression string
		want       any
	}{
		{`=[Net sales] / [Transactions]`, 18500.0 / 820},
		{`=ROUND([Net sales] / [Transactions], 2)`, 22.56},
		{`=IF([Net sales] > 2000, "High", "Low")`, "High"},
		{`=IF([net_sales] > 20000, "High")`, false},
		{`=[Region] & " / " & [Status]`, "Central / On plan"},
		{`=[Net sales] / 0`, nil},
		{`=IFERROR([Net sales] / 0, -1)`, -1.0},
		{`=IF([Net sales] > 100, [Net sales], "")`, 18500.0},
		{`=IF([Net sales] < 100, [Net sales], "")`, nil},
		{`=YEAR([Business date]) * 100 + MONTH([Business date])`, 202610.0},
		{`=QUARTER([Business date])`, 4.0},
		{`=EOMONTH([Business date], 1)`, "2026-11-30"},
		{`=EDATE(DATE(2026, 1, 31), 1)`, "2026-02-28"},
		{`=DATE(2026, 13, 1)`, "2027-01-01"},
		{`=WEEKDAY([Business date])`, 3.0},
		{`=WEEKDAY([Business date], 2)`, 2.0},
		{`=WEEKNUM(DATE(2026, 1, 4))`, 2.0},
		{`=WEEKNUM(DATE(2026, 1, 4), 2)`, 1.0},
		// Sunday starts the week: Sun Oct 25 is in Mon Oct 26's week, 44.
		{`=WEEKNUM(DATE(2026, 10, 25))`, 44.0},
		{`=WEEKNUM(DATE(2026, 10, 18))`, 43.0},
		{`=WEEKNUM(DATE(2026, 10, 25), 2)`, 43.0},
		{`=WEEKNUM(DATE(2026, 12, 31))`, 53.0},
		{`=ISOWEEKNUM(DATE(2027, 1, 1))`, 53.0},
		{`=ISOWEEKNUM(DATE(2024, 12, 30))`, 1.0},
		{`=WEEKNUM(DATE(2024, 12, 30), 21)`, 1.0},
		{`=[Business date] + 7`, "2026-11-03"},
		{`=7 + [Business date]`, "2026-11-03"},
		{`=[Business date] - WEEKDAY([Business date], 2) + 1`, "2026-10-26"},
		{`=[Business date] - DATE(2026, 10, 1)`, 26.0},
		{`=EOMONTH([Business date], 0) - 30`, "2026-10-01"},
		{`=[Region] + 1`, nil},
		{`=DAYS([Business date], DATE(2026, 10, 1))`, 26.0},
		{`=DATEDIF(DATE(2025, 11, 28), [Business date], "M")`, 10.0},
		{`=NETWORKDAYS(DATE(2026, 10, 19), [Business date])`, 7.0},
		{`=TEXT(705600000000, "$#,##0.0,,,")`, "$705.6"},
		{`=TEXT(-1234567890, "$#,##0.0,, M")`, "-$1,234.6 M"},
		{`=TEXT(18500, "$#,##0.0,K")`, "$18.5K"},
		{`=TEXT(-1000, "0.0,,,")`, "0.0"},
		{`=TEXT(3, "00")`, "03"},
		{`=REGEXTEST("Open", "^Op")`, true},
		{`=MOD(-7, 3)`, 2.0},
		{`=FLOOR([Net sales], 5000)`, 15000.0},
		{`=CEILING([Net sales], 5000)`, 20000.0},
		{`=FLOOR(0.6, 0.2)`, 0.6000000000000001},
		{`=CEILING(-7, 5)`, -5.0},
		{`=FLOOR([Net sales], [Net sales] - 18500)`, nil},
		{`=ROUNDUP(1.1, 2)`, 1.1},
		{`=ROUNDDOWN(-2.567, 1)`, -2.5},
		{`=ROUND(2.5, 0)`, 3.0},
		{`=MAX([Transactions], 900, "x")`, 900.0},
		{`=UPPER(LEFT([Region], 3))`, "CEN"},
		{`=MID([Status], 4, 10)`, "plan"},
		{`=PROPER("o'neil-SMITH")`, "O'Neil-Smith"},
		{`=FIND("plan", [Status])`, 4.0},
		{`=TEXTAFTER("a-b-c", "-", 1)`, "b-c"},
		{`=TEXTBEFORE("a-b-c", "-", 3, 0, 1)`, "a-b-c"},
		{`=REGEXMATCH([Status], "^On")`, true},
		{`=REGEXMATCH([Status], "^on")`, false},
		{`=REGEXEXTRACT("utm_source=mail&x=1", "utm_source=([^&]*)")`, "mail"},
		{`=REGEXEXTRACT("abc", "[0-9]+")`, nil},
		{`=REGEXREPLACE("2026-10-05", "(\d+)-(\d+)-(\d+)", "$2/$3/$1")`, "10/05/2026"},
		{`=REGEXREPLACE("a.b", "\.", "$$1")`, "a$1b"},
		{`=INDEX(TEXTSPLIT("summer_2026_email", "_"), 2)`, "2026"},
		{`=INDEX(TEXTSPLIT("summer_2026_email", "_"), 4)`, nil},
		{`=TEXT([Net sales], "#,##0.00")`, "18,500.00"},
		{`=TEXT([Labor %], "0.0%")`, "20.5%"},
		{`=TEXT([Net sales], "$#,##0") & TEXT(-1234.5, " $#,##0.00")`, "$18,500-$1,234.50"},
		{`=TEXT(DATE(2026, 10, 5), "mmm d") & "|" & TEXT(DATE(2026, 10, 5), "MMM D, YYYY") & "|" & TEXT(DATE(2026, 10, 5), "dddd, m/d/yy")`, "Oct 5|Oct 5, 2026|Monday, 10/5/26"},
		{`="W" & TEXT(ISOWEEKNUM([Business date]), "00")`, "W44"},
		{`=TEXT([Business date], "mmm yyyy")`, "Oct 2026"},
		{`=TEXT(DATE(2026, 10, 25), "dd") & " " & TEXT(DATE(2026, 10, 25), "ddd") & " " & TEXT(DATE(2026, 10, 25), "yy")`, "25 Sun 26"},
		{`=TEXT(DATE(2026, 10, 26), "dddd") & ", " & TEXT(DATE(2026, 10, 26), "mmmm")`, "Monday, October"},
		{`="Q" & QUARTER(DATE(2026, 10, 26)) & " " & "Q" & ROUNDUP(MONTH(DATE(2026, 5, 1)) / 3, 0)`, "Q4 Q2"},
		{`=TEXTJOIN(", ", TRUE, [Region], "", [Status])`, "Central, On plan"},
		{`=SWITCH([Region], "West", 1, "Central", 2, 0)`, 2.0},
		{`=CHOOSE(2, "a", "b")`, "b"},
		{`=AND([Net sales] > 1, ISNUMBER([Transactions]), NOT(ISBLANK([Region])))`, true},
		{`=CONTAINS([Status], "PLAN")`, true},
		{`=LET(ticket, [Net sales] / [Transactions], IF(ticket > 20, "Big", "Small"))`, "Big"},
		{`=VALUE("12.5") + LEN([Region])`, 19.5},
	}
	for _, test := range cases {
		if got := calculatedValue(t, test.expression, "text"); got != test.want {
			t.Errorf("%s = %#v, want %#v", test.expression, got, test.want)
		}
	}
}

func TestDemoCalculatedColumnsReadEachOtherAndRefuseWhatCannotWork(t *testing.T) {
	table, err := tableFor([]model.CalculatedColumnSpec{
		{Key: "__calculated__band", Name: "Band", Expression: `=IF([Ticket] > 20, "Big", "Small")`, Type: "text"},
		{Key: "__calculated__ticket", Name: "Ticket", Expression: `=[Net sales] / [Transactions]`, Type: "number"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if row := table.row(0); row["__calculated__band"] != "Big" {
		t.Fatalf("a calculation that reads a later one: %#v", row)
	}
	if column, ok := table.column("__calculated__ticket"); !ok || !column.Calculated || column.Label != "Ticket" {
		t.Fatalf("column = %#v", column)
	}
	for expression, message := range map[string]string{
		`=[Missing] + 1`:                    "unknown column",
		`=LOOKUP("a", "b", "c", "d")`:       "runs once you connect to Snowflake",
		`=TEXT([Net sales], "0.0x")`:        "does not support",
		`=TEXT([Net sales], "$0%")`:         "does not support",
		`=TEXT([Business date], "mmm d q")`: "such as mmm d, yyyy",
		`=NOPE(1)`:                          "not supported",
		`=[X] + 1`:                          "circular",
	} {
		_, err := tableFor([]model.CalculatedColumnSpec{{Key: "__calculated__x", Name: "X", Expression: expression, Type: "number"}})
		if err == nil || !strings.Contains(err.Error(), message) {
			t.Errorf("%s: err = %v, want %q", expression, err, message)
		}
	}
}

// ticketSpec is a calculated column worked out on every row, and band one that reads it.
var ticketSpecs = []model.CalculatedColumnSpec{
	{Key: "__calculated__ticket", Name: "Ticket", Expression: `=[Net sales] / [Transactions]`, Type: "number"},
	{Key: "__calculated__band", Name: "Band", Expression: `=IF([Ticket] > 20, "Big", "Small")`, Type: "text"},
}

func TestDemoCalculatedColumnsFilterSumAndGroupTheWholeTable(t *testing.T) {
	ctx := context.Background()
	table, err := tableFor(ticketSpecs)
	if err != nil {
		t.Fatal(err)
	}
	var big int64
	var ticketSum float64
	_ = table.visitCycle(false, func(_ int64, row map[string]any, weight int64) error {
		if row["__calculated__band"] == "Big" {
			big += weight
		}
		ticketSum += row["__calculated__ticket"].(float64) * float64(weight)
		return nil
	})
	if big == 0 || big == RowCount {
		t.Fatalf("both bands should have rows: %d", big)
	}

	// A page filtered by a calculated column shows only its rows and counts them all.
	filters := []model.Filter{{Column: "__calculated__band", Operator: "equals", Value: "Big"}}
	page, err := Provider{}.QueryAt(ctx, model.QuerySpec{Limit: 25, Filters: filters, CalculatedColumns: ticketSpecs}, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !page.SupportsWarehouseFormulas || len(page.Rows) != 25 {
		t.Fatalf("page: %d rows, warehouse formulas %v", len(page.Rows), page.SupportsWarehouseFormulas)
	}
	for _, row := range page.Rows {
		if row["__calculated__band"] != "Big" {
			t.Fatalf("a filtered page holds only Big rows: %#v", row)
		}
	}
	if column, ok := table.column("__calculated__band"); !ok || !column.Calculated {
		t.Fatal("the band is a calculated column")
	}

	totals, err := Provider{}.Totals(ctx, model.QuerySpec{CalculatedColumns: ticketSpecs}, model.TotalsRequest{Columns: []string{"__calculated__ticket"}})
	if err != nil || totals.Rows != RowCount || totals.Numbers != RowCount || math.Abs(*totals.Sum-ticketSum) > 1e-3*math.Abs(ticketSum) {
		t.Fatalf("totals = %+v (want sum %v), %v", totals, ticketSum, err)
	}
	filtered, err := Provider{}.Totals(ctx, model.QuerySpec{Filters: filters, CalculatedColumns: ticketSpecs}, model.TotalsRequest{Columns: []string{"region"}})
	if err != nil || filtered.Rows != big {
		t.Fatalf("filtered totals = %+v (want %d rows), %v", filtered, big, err)
	}

	// A pivot groups by the band and averages the ticket; the bands add up to the table.
	result, err := Provider{}.Aggregate(ctx, model.AggregateSpec{
		CalculatedColumns: ticketSpecs, Dimensions: []string{"__calculated__band"}, Limit: 10,
		Measures: []model.AggregateMeasure{{Function: "count"}, {Function: "average", Column: "__calculated__ticket"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	counted := int64(0)
	for _, row := range result.Rows {
		count := row[model.AggregateColumnKey(model.AggregateMeasure{Function: "count"})]
		counted += count.(int64)
	}
	if len(result.Rows) != 2 || counted != RowCount {
		t.Fatalf("pivot rows = %#v", result.Rows)
	}
	if result.Columns[0].Label != "Band" {
		t.Fatalf("columns = %#v", result.Columns)
	}

	stats, err := Provider{}.ColumnStatistics(ctx, model.ColumnStatisticsSpec{Column: "__calculated__band", CalculatedColumns: ticketSpecs})
	if err != nil || stats.Rows != RowCount || stats.Distinct != 2 {
		t.Fatalf("statistics = %+v, %v", stats, err)
	}
	values, err := Provider{}.DistinctValues(ctx, model.DistinctValueSpec{Column: "__calculated__band", CalculatedColumns: ticketSpecs})
	if err != nil || len(values.Values) != 2 {
		t.Fatalf("distinct values = %+v, %v", values, err)
	}
}

func TestADemoCalculationThatReadsTheOrderIDIsSummarizedLikeTheOrderID(t *testing.T) {
	ctx := context.Background()
	specs := []model.CalculatedColumnSpec{
		{Key: "__calculated__number", Name: "Number", Expression: `=VALUE(TEXTAFTER([Order ID], "-"))`, Type: "number"},
		{Key: "__calculated__even", Name: "Even", Expression: `=IF(MOD([Number], 2) = 0, "Even", "Odd")`, Type: "text"},
	}
	table, err := tableFor(specs)
	if err != nil {
		t.Fatal(err)
	}
	if row := table.row(41); row["__calculated__number"] != 42.0 || row["__calculated__even"] != "Even" {
		t.Fatalf("row 41 = %#v", row)
	}
	if !table.readsOrderID("__calculated__even") || table.readsOrderID("region") {
		t.Fatal("a calculation reading one that reads the order ID depends on it too")
	}
	filters := []model.Filter{{Column: "__calculated__even", Operator: "equals", Value: "Even"}}
	page, err := Provider{}.QueryAt(ctx, model.QuerySpec{Limit: 10, Filters: filters, CalculatedColumns: specs}, 0)
	if err != nil || len(page.Rows) != 10 || page.Rows[0]["__calculated__even"] != "Even" {
		t.Fatalf("page = %#v, %v", page.Rows, err)
	}
	totals, err := Provider{}.Totals(ctx, model.QuerySpec{CalculatedColumns: specs}, model.TotalsRequest{Columns: []string{"__calculated__number"}})
	if err != nil || !totals.Unavailable {
		t.Fatalf("totals of a column read from the order ID need every row: %+v, %v", totals, err)
	}
}

func TestADemoPageSortsACalculatedNumberAsANumber(t *testing.T) {
	// Sorted as text, $9.97 would come before $45.32.
	page, err := Provider{}.QueryAt(context.Background(), model.QuerySpec{Limit: 200, Sort: "__calculated__ticket", Direction: "desc", CalculatedColumns: ticketSpecs}, 0)
	if err != nil {
		t.Fatal(err)
	}
	for index := 1; index < len(page.Rows); index++ {
		if page.Rows[index-1]["__calculated__ticket"].(float64) < page.Rows[index]["__calculated__ticket"].(float64) {
			t.Fatalf("row %d (%v) sorts above a larger ticket (%v)", index-1, page.Rows[index-1]["__calculated__ticket"], page.Rows[index]["__calculated__ticket"])
		}
	}
}

func TestADemoCalculatedColumnLooksUpOnTwoJoinedColumns(t *testing.T) {
	// Row 0 is Central.
	table, err := tableFor([]model.CalculatedColumnSpec{{
		Key: "__calculated__t", Name: "Target", Type: "currency",
		Expression: `=XLOOKUP(UPPER([Region])&"|"&"x", Targets!A2:A3&"|"&Targets!B2:B3, Targets!C2:C3)`,
		Ranges:     map[string][]any{"targets!A2:A3": {"Central", "Central"}, "targets!B2:B3": {"y", "x"}, "targets!C2:C3": {1.0, 2.0}},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if got := table.row(0)["__calculated__t"]; got != 2.0 {
		t.Fatalf("Central|x = %#v, want 2", got)
	}
}

func TestADemoCalculatedColumnLooksUpABlankSheetRange(t *testing.T) {
	// Row 0 is Central.
	spec := model.CalculatedColumnSpec{
		Key: "__calculated__q", Name: "Quota", Type: "currency",
		Expression: `=XLOOKUP([Region], Quotas!A2:A3, Quotas!B2:B3, 0)`,
		Ranges:     map[string][]any{"quotas!A2:A3": {"central", "West"}, "quotas!B2:B3": {120000.0, 95000.0}},
	}
	table, err := tableFor([]model.CalculatedColumnSpec{spec})
	if err != nil {
		t.Fatal(err)
	}
	if got := table.row(0)["__calculated__q"]; got != 120000.0 {
		t.Fatalf("Central's quota = %#v", got)
	}
	spec.Ranges["quotas!A2:A3"] = []any{"East", "West"}
	if table, err = tableFor([]model.CalculatedColumnSpec{spec}); err != nil {
		t.Fatal(err)
	}
	if got := table.row(0)["__calculated__q"]; got != 0.0 {
		t.Fatalf("a region not in the range = %#v, want the if-not-found 0", got)
	}
}
