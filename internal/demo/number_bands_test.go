package demo

import (
	"context"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestDemoBandsHoldEveryRowOnceInOrder(t *testing.T) {
	count := []model.AggregateMeasure{{Function: "count"}}
	group := func(dimensions []string, filters ...model.Filter) model.AggregateResult {
		t.Helper()
		result, err := Provider{}.Aggregate(context.Background(), model.AggregateSpec{Dimensions: dimensions, Measures: count, Filters: filters, Limit: 500})
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	const key, rows = "net_sales@by5000from20000to38000$", "__aggregate__count__rows"
	result := group([]string{key})
	if column := result.Columns[0]; column.Label != "Net sales (by $5,000 from $20,000 to $38,000)" || column.Type != "text" {
		t.Fatalf("column = %+v", column)
	}
	want := []float64{15000, 20000, 25000, 30000, 35000, 38000}
	if len(result.Rows) != len(want) {
		t.Fatalf("bands = %v", result.Rows)
	}
	number := func(value any) float64 {
		found, ok := asNumber(value)
		if !ok {
			t.Fatalf("%v is no number", value)
		}
		return found
	}
	for index, row := range result.Rows {
		if row[key] != want[index] {
			t.Fatalf("band %d starts at %v, want %v", index, row[key], want[index])
		}
	}
	// The rows behind a band are the band's.
	behind := group([]string{"region"}, model.Filter{Column: "net_sales", Operator: "greater_than_or_equal", Value: "35000"}, model.Filter{Column: "net_sales", Operator: "less_than", Value: "38000"})
	sum := 0.0
	for _, row := range behind.Rows {
		sum += number(row[rows])
	}
	if band := number(result.Rows[4][rows]); sum != band {
		t.Fatalf("%v rows behind a band of %v", sum, band)
	}
	if _, err := (Provider{}).Aggregate(context.Background(), model.AggregateSpec{Dimensions: []string{"region@by5"}, Measures: count, Limit: 500}); err == nil {
		t.Fatal("text has no bands")
	}
}
