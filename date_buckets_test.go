package main

import (
	"context"
	"strings"
	"testing"
)

func TestSplitDimensionOnlyRecognizesKnownBuckets(t *testing.T) {
	if c, b := splitDimension("business_date@month"); c != "business_date" || b != "month" {
		t.Fatalf("got %q %q", c, b)
	}
	if c, b := splitDimension("owner@home"); c != "owner@home" || b != "" {
		t.Fatalf("an unknown suffix stays part of the column name: %q %q", c, b)
	}
	if c, b := splitDimension("@month"); c != "@month" || b != "" {
		t.Fatalf("got %q %q", c, b)
	}
}

func TestBucketDateTextStartsEachBucket(t *testing.T) {
	cases := map[string]string{"day": "2026-10-28", "week": "2026-10-26", "month": "2026-10-01", "quarter": "2026-10-01", "year": "2026-01-01"}
	for bucket, want := range cases {
		if got, ok := bucketDateText("2026-10-28 13:45:00", bucket); !ok || got != want {
			t.Errorf("%s: got %q want %q", bucket, got, want)
		}
	}
	if _, ok := bucketDateText("soon", "month"); ok {
		t.Fatal("non-dates are not bucketed")
	}
}

func TestDemoGroupsByDateBucket(t *testing.T) {
	result, err := DemoProvider{}.Aggregate(context.Background(), AggregateSpec{
		Dimensions: []string{"business_date@month"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: 500,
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
	if _, err := (DemoProvider{}).Aggregate(context.Background(), AggregateSpec{Dimensions: []string{"region@month"}, Measures: []AggregateMeasure{{Function: "count"}}}); err == nil {
		t.Fatal("a text column cannot be bucketed by date")
	}
}

func TestSnowflakeBucketedDimensionUsesDateTrunc(t *testing.T) {
	provider := seekTestProvider()
	provider.columns = append(provider.columns, snowflakeColumn{name: "OrderDate", databaseType: "DATE", ui: Column{Key: "OrderDate", Label: "Order date", Type: "date"}})
	plan, err := provider.buildAggregateQueryPlan(AggregateSpec{Dimensions: []string{"orderdate@quarter"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.SQL, `DATE_TRUNC('QUARTER', TO_DATE("OrderDate"))`) || !strings.Contains(plan.SQL, "GROUP BY DATE_TRUNC('QUARTER'") {
		t.Fatalf("sql = %s", plan.SQL)
	}
	if plan.ResultColumns[0].Key != "orderdate@quarter" || plan.ResultColumns[0].Label != "Order date (quarter)" {
		t.Fatalf("column = %+v", plan.ResultColumns[0])
	}
	if _, err := provider.buildAggregateQueryPlan(AggregateSpec{Dimensions: []string{"Region@month"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: 10}); err == nil {
		t.Fatal("a text column cannot be bucketed")
	}
}
