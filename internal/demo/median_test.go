package demo

import (
	"context"
	"fmt"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestWeightedMedianIsTheMiddleRow(t *testing.T) {
	cases := []struct {
		numbers []weightedNumber
		want    any
	}{
		{nil, nil},
		{[]weightedNumber{{value: 5, rows: 1}}, 5.0},
		{[]weightedNumber{{value: 9, rows: 1}, {value: 1, rows: 1}, {value: 4, rows: 1}}, 4.0},
		{[]weightedNumber{{value: 1, rows: 1}, {value: 3, rows: 1}}, 2.0},
		// 1 stands for three rows and 10 for one: the rows are 1, 1, 1, 10.
		{[]weightedNumber{{value: 10, rows: 1}, {value: 1, rows: 3}}, 1.0},
		{[]weightedNumber{{value: 10, rows: 2}, {value: 1, rows: 2}}, 5.5},
	}
	for _, c := range cases {
		if got := weightedMedian(c.numbers); got != c.want {
			t.Errorf("weightedMedian(%v) = %v, want %v", c.numbers, got, c.want)
		}
	}
}

func TestWeightedPercentileInterpolatesBetweenRows(t *testing.T) {
	// The rows are 1, 2, 3, 4 and 5 (3 stands for two rows: 1, 2, 3, 3, 5).
	numbers := []weightedNumber{{value: 5, rows: 1}, {value: 1, rows: 1}, {value: 3, rows: 2}, {value: 2, rows: 1}}
	for share, want := range map[float64]float64{0.25: 2, 0.5: 3, 0.75: 3, 0.9: 4.2} {
		if got := weightedPercentile(numbers, share); got != want {
			t.Errorf("weightedPercentile(%v) = %v, want %v", share, got, want)
		}
	}
	if weightedPercentile(nil, 0.9) != nil {
		t.Error("no rows, no percentile")
	}
	if got := weightedPercentile([]weightedNumber{{value: 1, rows: 1}, {value: 3, rows: 1}}, 0.5); got != weightedMedian([]weightedNumber{{value: 1, rows: 1}, {value: 3, rows: 1}}) {
		t.Errorf("the 50th percentile is the median: %v", got)
	}
}

func TestColumnStatisticsHaveTheQuartiles(t *testing.T) {
	statistics, err := (Provider{}).ColumnStatistics(context.Background(), model.ColumnStatisticsSpec{Source: demoSource, Column: "net_sales"})
	if err != nil {
		t.Fatal(err)
	}
	lower, median, upper := statistics.LowerQuartile.(float64), statistics.Median.(float64), statistics.UpperQuartile.(float64)
	if !(lower < median && median < upper) || statistics.MedianApproximate {
		t.Fatalf("quartiles = %v, %v, %v", lower, median, upper)
	}
	// A quarter of the rows are below the lower one, and a quarter above the upper.
	for _, side := range []model.Filter{{Column: "net_sales", Operator: "less_than", Value: fmt.Sprint(lower)}, {Column: "net_sales", Operator: "greater_than", Value: fmt.Sprint(upper)}} {
		part, err := (Provider{}).ColumnStatistics(context.Background(), model.ColumnStatisticsSpec{Source: demoSource, Column: "net_sales", Filters: []model.Filter{side}})
		if err != nil {
			t.Fatal(err)
		}
		if share := float64(part.Rows) / float64(statistics.Rows); share < 0.245 || share > 0.255 {
			t.Errorf("%s holds %.4f of the rows", side.Operator, share)
		}
	}
}
