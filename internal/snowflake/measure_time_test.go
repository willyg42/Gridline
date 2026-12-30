package snowflake

import (
	"fmt"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func balanceTestProvider() *Provider {
	provider := pivotTestProvider(nil)
	provider.columns = append(provider.columns,
		snowflakeColumn{name: "BUSINESS_DATE", databaseType: "DATE", ui: model.Column{Key: "business_date", Label: "Business date", Type: "date"}},
		snowflakeColumn{name: "TRANSACTIONS", databaseType: "NUMBER", ui: model.Column{Key: "transactions", Label: "Transactions", Type: "number"}},
	)
	return provider
}

func TestPivotLastDateSumPicksEachGroupingSetsOwnLatestDate(t *testing.T) {
	provider := balanceTestProvider()
	spec := model.PivotSpec{
		Rows: []string{"region"}, Columns: []string{"business_date@month"}, Limit: 100,
		Filters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}},
		Measures: []model.AggregateMeasure{
			{Function: "sum", Column: "net_sales", TimeRule: "last", TimeColumn: "business_date", When: &model.Filter{Column: "net_sales", Operator: "greater_than", Value: "5"}},
			{Function: "sum", Column: "net_sales", TimeRule: "average", TimeColumn: "business_date"},
			{Function: "ratio", Column: "net_sales", Denominator: "transactions"},
		},
	}
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	month := `DATE_TRUNC('MONTH', TO_DATE("BUSINESS_DATE"))`
	for _, expected := range []string{
		// One latest date per grouping set, over the filtered rows.
		`MAX(TO_DATE("BUSINESS_DATE")) OVER (PARTITION BY "REGION", ` + month + `) AS "__time_0"`,
		`MAX(TO_DATE("BUSINESS_DATE")) OVER (PARTITION BY "REGION") AS "__time_1"`,
		`MAX(TO_DATE("BUSINESS_DATE")) OVER (PARTITION BY ` + month + `) AS "__time_2"`,
		`MAX(TO_DATE("BUSINESS_DATE")) OVER () AS "__time_3"`,
		`FROM "DB"."PUBLIC"."SALES" WHERE`,
		`) AS windowed_source`,
		// The leaf (0), row totals (1), column totals (2) and grand total (3).
		`CASE GROUPING_ID("REGION", ` + month + `) WHEN 0 THEN SUM(CASE WHEN TO_DATE("BUSINESS_DATE") = "__time_0" AND "NET_SALES" > TO_DOUBLE(?) THEN TO_DOUBLE("NET_SALES") END) WHEN 1 THEN SUM(CASE WHEN TO_DATE("BUSINESS_DATE") = "__time_1"`,
		`WHEN 3 THEN SUM(CASE WHEN TO_DATE("BUSINESS_DATE") = "__time_3"`,
		`SUM(TO_DOUBLE("NET_SALES")) / NULLIF(COUNT(DISTINCT TO_DATE("BUSINESS_DATE")), 0) AS "__measure_1"`,
		`SUM(TO_DOUBLE("NET_SALES")) / NULLIF(SUM(TO_DOUBLE("TRANSACTIONS")), 0) AS "__measure_2"`,
	} {
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("pivot query missing %q:\n%s", expected, plan.SQL)
		}
	}
	// The condition's argument appears once per grouping set, then the search, filter and bound.
	want := []any{"5", "5", "5", "5", "", "Open", model.MaximumAggregateRows + 1}
	if fmt.Sprint(plan.Args) != fmt.Sprint(want) {
		t.Fatalf("args = %#v, want %#v", plan.Args, want)
	}
	if plan.MeasureColumns[0].Label != "Sum of Net sales (last date) where Net sales is greater than 5" && !strings.Contains(plan.MeasureColumns[0].Label, "(last date)") {
		t.Fatalf("label = %q", plan.MeasureColumns[0].Label)
	}
	if plan.MeasureColumns[2].Label != "Net sales per Transactions" || plan.MeasureColumns[2].Type != "currency" {
		t.Fatalf("ratio column = %#v", plan.MeasureColumns[2])
	}
}

func TestPivotWithoutTimeMeasuresKeepsThePlainSource(t *testing.T) {
	plan, err := balanceTestProvider().buildPivotQueryPlan(model.PivotSpec{Rows: []string{"region"}, Limit: 100, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(plan.SQL, "__time_") || strings.Contains(plan.SQL, "windowed_source") {
		t.Fatalf("a plain pivot should not add windows:\n%s", plan.SQL)
	}
}

func TestGroupedFirstDateSumAndConditionalRatio(t *testing.T) {
	provider := balanceTestProvider()
	plan, err := provider.buildAggregateQueryPlan(model.AggregateSpec{
		Dimensions: []string{"region"}, Limit: 100,
		Measures: []model.AggregateMeasure{
			{Function: "sum", Column: "net_sales", TimeRule: "first", TimeColumn: "business_date"},
			{Function: "ratio", Column: "net_sales", Denominator: "transactions", When: &model.Filter{Column: "status", Operator: "equals", Value: "Open"}},
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{
		`MIN(TO_DATE("BUSINESS_DATE")) OVER (PARTITION BY "REGION") AS "__time_0"`,
		`SUM(CASE WHEN TO_DATE("BUSINESS_DATE") = "__time_0" THEN TO_DOUBLE("NET_SALES") END) AS "__measure_0"`,
		`SUM(CASE WHEN TO_VARCHAR("STATUS") ILIKE (?) ESCAPE '!' THEN TO_DOUBLE("NET_SALES") END) / NULLIF(SUM(CASE WHEN TO_VARCHAR("STATUS") ILIKE (?) ESCAPE '!' THEN TO_DOUBLE("TRANSACTIONS") END), 0)`,
	} {
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("grouped query missing %q:\n%s", expected, plan.SQL)
		}
	}
	if fmt.Sprint(plan.Args[:2]) != "[Open Open]" {
		t.Fatalf("args = %#v", plan.Args)
	}
}

func TestTimeMeasureRefusesANonDateColumn(t *testing.T) {
	_, err := balanceTestProvider().buildPivotQueryPlan(model.PivotSpec{Rows: []string{"region"}, Limit: 100, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales", TimeRule: "last", TimeColumn: "region"}}})
	if err == nil || !strings.Contains(err.Error(), "not a date") {
		t.Fatalf("err = %v", err)
	}
}

// The rows behind a balance, counted to hide small groups, are those on its
// date that hold a value, not every row of the period.
func TestARowCountBehindABalanceCountsItsDateAlone(t *testing.T) {
	plan, err := balanceTestProvider().buildPivotQueryPlan(model.PivotSpec{Rows: []string{"region"}, Limit: 100, Measures: []model.AggregateMeasure{
		{Function: "count", Column: "net_sales", TimeRule: "last", TimeColumn: "business_date", Support: true},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.SQL, `THEN IFF("NET_SALES" IS NULL, 0, 1) END)`) {
		t.Fatalf("pivot query does not count the date's rows:\n%s", plan.SQL)
	}
}
