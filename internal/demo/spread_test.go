package demo

import (
	"context"
	"math"
	"sort"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestSpreadAndNthNumberOfADemoColumn(t *testing.T) {
	near := func(got *float64, want float64) bool {
		return got != nil && math.Abs(*got-want) <= 1e-9*math.Abs(want)
	}
	// A stretch short enough to add up here.
	rows := &model.RowRange{From: 1_001, To: 9_000}
	var numbers []float64
	sum := 0.0
	for index := rows.From - 1; index < rows.To; index++ {
		number := demoNumber(Row(index)["net_sales"])
		numbers = append(numbers, number)
		sum += number
	}
	average, deviations := sum/float64(len(numbers)), 0.0
	for _, number := range numbers {
		deviations += (number - average) * (number - average)
	}
	totals, err := Provider{}.Totals(context.Background(), model.QuerySpec{}, model.TotalsRequest{Columns: []string{"net_sales"}, Rows: rows, Spread: true})
	if err != nil || totals.Numbers != 8_000 || !near(totals.Deviations, deviations) {
		t.Fatalf("%+v %v, want %v", totals, err, deviations)
	}
	sort.Float64s(numbers)
	for _, test := range []struct {
		nth  model.NthNumber
		want float64
	}{{model.NthNumber{Count: 3, Largest: true}, numbers[len(numbers)-3]}, {model.NthNumber{Count: 2}, numbers[1]}} {
		totals, err := Provider{}.Totals(context.Background(), model.QuerySpec{}, model.TotalsRequest{Columns: []string{"net_sales"}, Rows: rows, Nth: &test.nth})
		if err != nil || !near(totals.NthNumber, test.want) {
			t.Fatalf("%+v: %+v %v, want %v", test.nth, totals, err, test.want)
		}
	}
	// Over the whole table every value is held by thousands of rows, so the
	// 100th largest is still the largest.
	all, err := Provider{}.Totals(context.Background(), model.QuerySpec{}, model.TotalsRequest{Columns: []string{"net_sales"}})
	if err != nil {
		t.Fatal(err)
	}
	top, err := Provider{}.Totals(context.Background(), model.QuerySpec{Sort: "region"}, model.TotalsRequest{Columns: []string{"net_sales"}, Nth: &model.NthNumber{Count: 100, Largest: true}})
	if err != nil || !near(top.NthNumber, *all.Maximum) {
		t.Fatalf("%+v %v", top, err)
	}
	// Fewer numbers than asked for, and none at all.
	few, err := Provider{}.Totals(context.Background(), model.QuerySpec{Search: "ORD-0000000042"}, model.TotalsRequest{Columns: []string{"net_sales"}, Nth: &model.NthNumber{Count: 2}})
	if err != nil || few.NthNumber != nil {
		t.Fatalf("%+v %v", few, err)
	}
}
