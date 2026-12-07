package snowflake

import (
	"context"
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
