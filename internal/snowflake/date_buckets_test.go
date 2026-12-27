package snowflake

import (
	"context"
	"regexp"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

func TestDemoGroupsByDateBucket(t *testing.T) {
	result, err := demo.Provider{}.Aggregate(context.Background(), model.AggregateSpec{
		Dimensions: []string{"business_date@month"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 500,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Rows) == 0 || len(result.Rows) > 40 {
		t.Fatalf("a month grouping should have a few dozen rows at most, got %d", len(result.Rows))
	}
	for _, row := range result.Rows {
		if value, _ := row["business_date@month"].(string); !strings.HasSuffix(value, "-01") {
			t.Fatalf("month buckets start on the first: %v", row)
		}
	}
	if result.Columns[0].Label != "Business date (month)" || result.Columns[0].Type != "date" {
		t.Fatalf("column = %+v", result.Columns[0])
	}
	if _, err := (demo.Provider{}).Aggregate(context.Background(), model.AggregateSpec{Dimensions: []string{"region@month"}, Measures: []model.AggregateMeasure{{Function: "count"}}}); err == nil {
		t.Fatal("a text column cannot be bucketed by date")
	}
}

func TestSnowflakeBucketedDimensionUsesDateTrunc(t *testing.T) {
	provider := seekTestProvider()
	provider.columns = append(provider.columns, snowflakeColumn{name: "OrderDate", databaseType: "DATE", ui: model.Column{Key: "OrderDate", Label: "Order date", Type: "date"}})
	plan, err := provider.buildAggregateQueryPlan(model.AggregateSpec{Dimensions: []string{"orderdate@quarter"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.SQL, `DATE_TRUNC('QUARTER', TO_DATE("OrderDate"))`) || !strings.Contains(plan.SQL, "GROUP BY DATE_TRUNC('QUARTER'") {
		t.Fatalf("sql = %s", plan.SQL)
	}
	if plan.ResultColumns[0].Key != "orderdate@quarter" || plan.ResultColumns[0].Label != "Order date (quarter)" {
		t.Fatalf("column = %+v", plan.ResultColumns[0])
	}
	if _, err := provider.buildAggregateQueryPlan(model.AggregateSpec{Dimensions: []string{"Region@month"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 10}); err == nil {
		t.Fatal("a text column cannot be bucketed")
	}
}

func TestSnowflakeFiscalBucketsAreTextLabelsWithAValidatedStartMonth(t *testing.T) {
	provider := seekTestProvider()
	provider.columns = append(provider.columns, snowflakeColumn{name: "OrderDate", databaseType: "DATE", ui: model.Column{Key: "OrderDate", Label: "Order date", Type: "date"}})
	for dimension, expected := range map[string]string{
		"orderdate@fy4": `('FY' || TO_VARCHAR((YEAR(TO_DATE("OrderDate")) + IFF(MONTH(TO_DATE("OrderDate")) >= 4, 1, 0))))`,
		"orderdate@fy1": `('FY' || TO_VARCHAR(YEAR(TO_DATE("OrderDate"))))`,
		"orderdate@fq4": `' Q' || TO_VARCHAR(FLOOR(((MOD(MONTH(TO_DATE("OrderDate")) - 4 + 12, 12) + 1) - 1) / 3) + 1)`,
		"orderdate@fp4": `' P' || LPAD(TO_VARCHAR((MOD(MONTH(TO_DATE("OrderDate")) - 4 + 12, 12) + 1)), 2, '0')`,
	} {
		plan, err := provider.buildAggregateQueryPlan(model.AggregateSpec{Dimensions: []string{dimension}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 10})
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("%s: query missing %q:\n%s", dimension, expected, plan.SQL)
		}
		if plan.ResultColumns[0].Type != "text" {
			t.Fatalf("%s: a fiscal label is text, got %q", dimension, plan.ResultColumns[0].Type)
		}
	}
	if _, err := provider.buildAggregateQueryPlan(model.AggregateSpec{Dimensions: []string{"orderdate@fy13"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 10}); err == nil {
		t.Fatal("a start month of 13 is not a bucket, so the column is unknown")
	}
}

func TestDemoGroupsByFiscalQuarter(t *testing.T) {
	result, err := demo.Provider{}.Aggregate(context.Background(), model.AggregateSpec{
		Dimensions: []string{"business_date@fq4"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 500,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Rows) < 2 {
		t.Fatalf("rows = %d", len(result.Rows))
	}
	for _, row := range result.Rows {
		if value, _ := row["business_date@fq4"].(string); !regexp.MustCompile(`^FY\d{4} Q[1-4]$`).MatchString(value) {
			t.Fatalf("fiscal quarter label = %v", row)
		}
	}
}

func TestDayOfWeekAndMonthOfYearGroupInCalendarOrder(t *testing.T) {
	provider := seekTestProvider()
	provider.columns = append(provider.columns, snowflakeColumn{name: "OrderDate", databaseType: "DATE", ui: model.Column{Key: "OrderDate", Label: "Order date", Type: "date"}})
	for bucket, expected := range map[string]string{
		"weekday":     `TO_VARCHAR(DAYOFWEEKISO(TO_DATE("OrderDate")))`,
		"monthofyear": `LPAD(TO_VARCHAR(MONTH(TO_DATE("OrderDate"))), 2, '0')`,
	} {
		plan, err := provider.buildPivotQueryPlan(model.PivotSpec{Rows: []string{"orderdate@" + bucket}, Columns: []string{"orderdate@year"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100})
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(plan.SQL, expected+` AS "__dimension_0"`) || !strings.Contains(plan.SQL, `ORDER BY "__grouping_id", "__dimension_0"`) {
			t.Fatalf("%s: sql = %s", bucket, plan.SQL)
		}
		if _, err := provider.buildAggregateQueryPlan(model.AggregateSpec{Dimensions: []string{"Region@" + bucket}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 10}); err == nil {
			t.Fatalf("%s: a text column has no days", bucket)
		}
	}
	for operator, test := range map[string]struct {
		value, sql string
		place      int
	}{
		"on_weekday": {"Sunday", `DAYOFWEEKISO(TO_DATE("OrderDate")) = ?`, 7},
		"in_month":   {"oct", `MONTH(TO_DATE("OrderDate")) = ?`, 10},
	} {
		sql, args, err := provider.buildFilterPredicatesWithCalculations([]model.Filter{{Column: "OrderDate", Operator: operator, Value: test.value}}, nil)
		if err != nil || !strings.Contains(sql, test.sql) || len(args) != 1 || args[0] != test.place {
			t.Errorf("%s: %s %v %v", operator, sql, args, err)
		}
	}
}

func TestDemoGroupsAndFiltersByDayOfWeek(t *testing.T) {
	provider := demo.Provider{}
	pivot := func(filters ...model.Filter) []map[string]any {
		t.Helper()
		result, err := provider.Aggregate(context.Background(), model.AggregateSpec{Dimensions: []string{"business_date@weekday"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Filters: filters, Limit: 500})
		if err != nil {
			t.Fatal(err)
		}
		return result.Rows
	}
	rows := pivot()
	if len(rows) != 7 || rows[0]["business_date@weekday"] != "1" || rows[6]["business_date@weekday"] != "7" {
		t.Fatalf("Monday to Sunday: %v", rows)
	}
	only := pivot(model.Filter{Column: "business_date", Operator: "on_weekday", Value: "Sunday"})
	if len(only) != 1 || only[0]["business_date@weekday"] != "7" || only[0]["__aggregate__count__rows"] != rows[6]["__aggregate__count__rows"] {
		t.Fatalf("the rows behind Sunday are Sunday's: %v, of %v", only, rows[6])
	}
}
