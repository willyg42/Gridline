package snowflake

import (
	"context"
	"database/sql/driver"
	"fmt"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func TestTotalsSumWholeColumnsInOneUnorderedScan(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "COUNT_IF",
		Columns: []string{"ROWS", "REGION_COUNT", "SALES_COUNT", "SALES_NUMBERS", "SUM", "MIN", "MAX"},
		Rows:    [][]driver.Value{{int64(5_000_000), int64(5_000_000), int64(4_999_990), int64(4_999_990), float64(12_500_000_000), float64(2), float64(5000)}},
	})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Sort: "net_sales", Filters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}}
	totals, err := provider.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{"region", "net_sales"}})
	if err != nil {
		t.Fatal(err)
	}
	if totals.Rows != 5_000_000 || totals.Count != 9_999_990 || totals.Numbers != 4_999_990 || *totals.Sum != 12_500_000_000 || *totals.Minimum != 2 || *totals.Maximum != 5000 {
		t.Fatalf("totals = %+v", totals)
	}
	call := fake.LastCall()
	if strings.Contains(call.Query, "ORDER BY") || !strings.Contains(call.Query, `"REGION" AS C0, "NET_SALES" AS C1`) || !strings.Contains(call.Query, "SUM(TRY_TO_DOUBLE(TO_VARCHAR(C1)))") {
		t.Fatalf("query:\n%s", call.Query)
	}
	if strings.Contains(call.Query, "SUM(TRY_TO_DOUBLE(TO_VARCHAR(C0)))") {
		t.Fatalf("a text column is counted, not summed:\n%s", call.Query)
	}
	if args := call.ArgValues(); args[len(args)-1] != "Open" {
		t.Fatalf("the filter is bound: %#v", args)
	}
}

func TestAMedianIsEstimatedInTheSameScanAsTheTotals(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "APPROX_PERCENTILE",
		Columns: []string{"ROWS", "SALES_COUNT", "SALES_NUMBERS", "SUM", "MIN", "MAX", "P50", "P25"},
		Rows:    [][]driver.Value{{int64(5_000_000), int64(5_000_000), int64(5_000_000), float64(100), float64(2), float64(5000), float64(29500.5), nil}},
	})
	provider := pivotTestProvider(db)
	request := model.TotalsRequest{Columns: []string{"net_sales"}, Percentiles: []float64{0.5, 0.25}}
	totals, err := provider.Totals(context.Background(), model.QuerySpec{Limit: 250}, request)
	if err != nil || !totals.PercentilesApproximate || len(totals.Percentiles) != 2 || *totals.Percentiles[0] != 29500.5 || totals.Percentiles[1] != nil {
		t.Fatalf("totals = %+v, %v", totals, err)
	}
	if query := fake.LastCall().Query; !strings.Contains(query, "MAX(TRY_TO_DOUBLE(TO_VARCHAR(C0))), APPROX_PERCENTILE(TRY_TO_DOUBLE(TO_VARCHAR(C0)), 0.5), APPROX_PERCENTILE(TRY_TO_DOUBLE(TO_VARCHAR(C0)), 0.25)") || strings.Contains(query, "ORDER BY") {
		t.Fatalf("query:\n%s", query)
	}
	// A stretch of rows is numbered first, as its total is.
	query, _, _, err := provider.totalsQuery(model.QuerySpec{Limit: 250, Sort: "net_sales"}, model.TotalsRequest{Columns: []string{"net_sales"}, Percentiles: []float64{0.5}, Rows: &model.RowRange{From: 2, To: 100_001}})
	if err != nil || !strings.Contains(query, "APPROX_PERCENTILE") || !strings.Contains(query, "LIMIT ? OFFSET ?") {
		t.Fatalf("%v\n%s", err, query)
	}
	// Text has no median.
	if query, _, _, err = provider.totalsQuery(model.QuerySpec{Limit: 250}, model.TotalsRequest{Columns: []string{"region"}, Percentiles: []float64{0.5}}); err != nil || strings.Contains(query, "APPROX_PERCENTILE") {
		t.Fatalf("%v\n%s", err, query)
	}
}

func TestTotalsKeepOnlyTheRowsThatMeetACriterion(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "GRIDLINE_KEEP",
		Columns: []string{"ROWS", "SALES_COUNT", "SALES_NUMBERS", "SUM", "MIN", "MAX"},
		Rows:    [][]driver.Value{{int64(800), int64(800), int64(800), float64(1000), float64(1), float64(9)}},
	})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Filters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}}
	totals, err := provider.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{"net_sales"}, When: []model.TotalsCondition{{Column: "region", Criterion: "North*"}}})
	if err != nil || totals.Rows != 800 || *totals.Sum != 1000 {
		t.Fatalf("%+v %v", totals, err)
	}
	call := fake.LastCall()
	if !strings.Contains(call.Query, `((LOWER(COALESCE(TO_VARCHAR("REGION"), '')) LIKE ? ESCAPE '\\')) AS GRIDLINE_KEEP`) || !strings.HasSuffix(strings.TrimSpace(strings.Split(call.Query, "WHERE GRIDLINE_KEEP")[0]), ")") {
		t.Fatalf("query:\n%s", call.Query)
	}
	if args := call.ArgValues(); args[0] != "north%" || args[len(args)-1] != "Open" {
		t.Fatalf("the pattern comes first, then the view's filter: %#v", args)
	}
	for criterion, want := range map[string]string{
		">1000": `COALESCE(TRY_TO_DOUBLE(TRIM(COALESCE(TO_VARCHAR(X), ''))) > ?, FALSE)`,
		"<>5":   `COALESCE(TRY_TO_DOUBLE(TRIM(COALESCE(TO_VARCHAR(X), ''))) <> ?, TRUE)`,
		"West":  `(LOWER(COALESCE(TO_VARCHAR(X), '')) = LOWER(?))`,
		"<>":    `NOT (LOWER(COALESCE(TO_VARCHAR(X), '')) = LOWER(?))`,
		">m":    `(COALESCE(TO_VARCHAR(X), '') <> '' AND LOWER(COALESCE(TO_VARCHAR(X), '')) > LOWER(?))`,
	} {
		parsed, _ := model.ParseCriterion(criterion)
		if got, _ := criterionSQL("X", parsed); got != want {
			t.Fatalf("%q: %s", criterion, got)
		}
	}
}

func TestTotalsKeepOnlyTheRowsThatMeetEveryCriterion(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "GRIDLINE_KEEP",
		Columns: []string{"ROWS", "SALES_COUNT", "SALES_NUMBERS", "SUM", "MIN", "MAX"},
		Rows:    [][]driver.Value{{int64(5), int64(5), int64(5), float64(50), float64(1), float64(20)}},
	})
	provider := pivotTestProvider(db)
	request := model.TotalsRequest{Columns: []string{"net_sales"}, When: []model.TotalsCondition{{Column: "region", Criterion: "West"}, {Column: "net_sales", Criterion: ">100"}}}
	if totals, err := provider.Totals(context.Background(), model.QuerySpec{Limit: 250}, request); err != nil || totals.Rows != 5 {
		t.Fatalf("%+v %v", totals, err)
	}
	call := fake.LastCall()
	want := `((LOWER(COALESCE(TO_VARCHAR("REGION"), '')) = LOWER(?)) AND COALESCE(TRY_TO_DOUBLE(TRIM(COALESCE(TO_VARCHAR("NET_SALES"), ''))) > ?, FALSE)) AS GRIDLINE_KEEP`
	if !strings.Contains(call.Query, want) {
		t.Fatalf("query:\n%s", call.Query)
	}
	if !strings.Contains(call.Query, "COALESCE(COUNT_IF(") {
		t.Fatalf("a count over no matching rows is NULL in Snowflake, so it reads as zero:\n%s", call.Query)
	}
	if args := call.ArgValues(); args[0] != "West" || args[1] != float64(100) {
		t.Fatalf("the criteria bind in order: %#v", args)
	}
}

func TestTotalsOverAStretchOfRowsInTheSessionsOrder(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "LIMIT ? OFFSET ?",
		Columns: []string{"ROWS", "SALES_COUNT", "SALES_NUMBERS", "SUM", "MIN", "MAX"},
		Rows:    [][]driver.Value{{int64(91), int64(91), int64(91), float64(910), float64(1), float64(20)}},
	})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Sort: "net_sales", Direction: "desc", Filters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}}
	request := model.TotalsRequest{Columns: []string{"net_sales"}, Rows: &model.RowRange{From: 10, To: 100}}
	if totals, err := provider.Totals(context.Background(), spec, request); err != nil || totals.Rows != 91 {
		t.Fatalf("%+v %v", totals, err)
	}
	call := fake.LastCall()
	for _, want := range []string{"FROM (SELECT *\nFROM ", "ORDER BY ", "\nLIMIT ? OFFSET ?)"} {
		if !strings.Contains(call.Query, want) {
			t.Fatalf("missing %q in:\n%s", want, call.Query)
		}
	}
	args := call.ArgValues()
	if fmt.Sprint(args[len(args)-2:]) != "[91 9]" || args[len(args)-3] != "Open" {
		t.Fatalf("the filter, then rows 10 to 100 as 91 rows after 9: %#v", args)
	}
}

// The stretch ends on the very rows the grid shows only if rows with equal
// sort values are settled as the pages settle them.
func TestAStretchIsReadInTheOrderOfThePages(t *testing.T) {
	filters := []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}
	for name, test := range map[string]struct {
		key  bool
		spec model.QuerySpec
	}{
		"sorted":             {spec: model.QuerySpec{Sort: "net_sales", Direction: "desc"}},
		"filtered":           {spec: model.QuerySpec{Filters: filters}},
		"sorted, with a key": {key: true, spec: model.QuerySpec{Sort: "net_sales", Direction: "desc"}},
		"plain, with a key":  {key: true, spec: model.QuerySpec{}},
	} {
		provider := pivotTestProvider(nil)
		if test.key {
			provider.cursorColumns = provider.columns[:2]
		}
		test.spec.Limit = 250
		spec := provider.inKeyOrder(test.spec)
		page, err := provider.buildOffsetQueryPlan(spec)
		if err != nil {
			t.Fatal(err)
		}
		_, pageOrder, _ := strings.Cut(provider.stablePageSQL(page.SQL, spec), "ORDER BY ")
		query, _, _, err := provider.totalsQuery(spec, model.TotalsRequest{Columns: []string{"net_sales"}, Rows: &model.RowRange{From: 10, To: 100}})
		if err != nil {
			t.Fatal(err)
		}
		if pageOrder == "" || !strings.Contains(query, "ORDER BY "+pageOrder+")") {
			t.Fatalf("%s: the pages are in the order %q, the stretch is\n%s", name, pageOrder, query)
		}
	}
}

// Nothing says which rows an unsorted table without a key shows at 500 to 900,
// so a total of them would be of rows picked anew: it is not given.
func TestAStretchOfUnorderedRowsIsNotTotalled(t *testing.T) {
	db, fake := fakesql.New(t)
	provider := pivotTestProvider(db)
	request := model.TotalsRequest{Columns: []string{"net_sales"}, Rows: &model.RowRange{From: 500, To: 900}}
	totals, err := provider.Totals(context.Background(), model.QuerySpec{Limit: 250}, request)
	if err != nil || !totals.Unavailable || totals.Reason != model.UnfixedOrderReason {
		t.Fatalf("%+v %v", totals, err)
	}
	if calls := fake.CallCount(); calls != 0 {
		t.Fatalf("nothing is asked of the warehouse: %d queries", calls)
	}
}

func TestAPageSaysWhetherItsRowsHaveAFixedOrder(t *testing.T) {
	for name, test := range map[string]struct {
		spec    model.QuerySpec
		unfixed bool
	}{
		"plain":  {model.QuerySpec{Limit: 10}, true},
		"sorted": {model.QuerySpec{Limit: 10, Sort: "net_sales"}, false},
	} {
		db, _ := fakesql.New(t, fakesql.Response{Match: "SELECT", Columns: []string{"REGION", "STATUS", "NET_SALES"}, Rows: [][]driver.Value{{"West", "Open", int64(1)}}})
		page, err := pivotTestProvider(db).Query(context.Background(), test.spec)
		if err != nil || page.UnfixedOrder != test.unfixed {
			t.Fatalf("%s: %v %v", name, page.UnfixedOrder, err)
		}
	}
}

func TestTheSpreadIsWorkedOutInTheSameScanAsTheTotals(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "VAR_POP",
		Columns: []string{"ROWS", "SALES_COUNT", "SALES_NUMBERS", "SUM", "MIN", "MAX", "VAR"},
		Rows:    [][]driver.Value{{int64(9), int64(8), int64(8), float64(40), float64(2), float64(9), float64(4)}},
	})
	provider := pivotTestProvider(db)
	totals, err := provider.Totals(context.Background(), model.QuerySpec{Limit: 250, Sort: "net_sales"}, model.TotalsRequest{Columns: []string{"net_sales"}, Spread: true})
	if err != nil || totals.Deviations == nil || *totals.Deviations != 32 || totals.Count != 8 {
		t.Fatalf("totals = %+v, %v", totals, err)
	}
	if query := fake.LastCall().Query; !strings.Contains(query, "MAX(TRY_TO_DOUBLE(TO_VARCHAR(C0))), VAR_POP(TRY_TO_DOUBLE(TO_VARCHAR(C0)))") || strings.Contains(query, "ORDER BY") {
		t.Fatalf("query:\n%s", query)
	}
	// Not asked for, it is not worked out.
	query, _, _, err := provider.totalsQuery(model.QuerySpec{Limit: 250}, model.TotalsRequest{Columns: []string{"net_sales"}})
	if err != nil || strings.Contains(query, "VAR_POP") {
		t.Fatalf("%v\n%s", err, query)
	}
}

func TestTheNthNumberKeepsOnlyThatManyRows(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{Match: "SELECT V", Columns: []string{"V"}, Rows: [][]driver.Value{{float64(4999)}}})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Sort: "region", Filters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}}
	totals, err := provider.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{"net_sales"}, Nth: &model.NthNumber{Count: 3, Largest: true}})
	if err != nil || totals.NthNumber == nil || *totals.NthNumber != 4999 {
		t.Fatalf("totals = %+v, %v", totals, err)
	}
	call := fake.LastCall()
	for _, want := range []string{"SELECT V\nFROM (SELECT TRY_TO_DOUBLE(TO_VARCHAR(C0)) AS V\nFROM (SELECT \"NET_SALES\" AS C0\n", "WHERE V IS NOT NULL\nORDER BY V DESC\nLIMIT 1 OFFSET 2"} {
		if !strings.Contains(call.Query, want) {
			t.Fatalf("missing %q in:\n%s", want, call.Query)
		}
	}
	if args := call.ArgValues(); args[len(args)-1] != "Open" {
		t.Fatalf("the filter is bound: %#v", args)
	}
	query, _, _, err := provider.totalsQuery(spec, model.TotalsRequest{Columns: []string{"net_sales"}, Nth: &model.NthNumber{Count: 1}, Rows: &model.RowRange{From: 2, To: 100_001}})
	if err != nil || !strings.HasSuffix(query, "ORDER BY V ASC\nLIMIT 1 OFFSET 0") || !strings.Contains(query, "LIMIT ? OFFSET ?") {
		t.Fatalf("%v\n%s", err, query)
	}
	// Text holds no number, so nothing is asked; and a column may hold fewer.
	before := fake.CallCount()
	if totals, err = provider.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{"region"}, Nth: &model.NthNumber{Count: 1}}); err != nil || totals.NthNumber != nil || fake.CallCount() != before {
		t.Fatalf("totals = %+v, %v", totals, err)
	}
	db, _ = fakesql.New(t, fakesql.Response{Match: "SELECT V", Columns: []string{"V"}})
	if totals, err = pivotTestProvider(db).Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{"net_sales"}, Nth: &model.NthNumber{Count: 9}}); err != nil || totals.NthNumber != nil || totals.Unavailable {
		t.Fatalf("totals = %+v, %v", totals, err)
	}
}
