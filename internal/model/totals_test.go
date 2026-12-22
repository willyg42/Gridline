package model

import "testing"

func TestCombineTotalsAddsColumnsTogether(t *testing.T) {
	number := func(value float64) *float64 { return &value }
	totals := CombineTotals(10, []ColumnTotals{
		{Count: 10, Numbers: 10, Sum: number(100), Minimum: number(1), Maximum: number(30)},
		{Count: 8},
		{Count: 9, Numbers: 9, Sum: number(80), Minimum: number(-2), Maximum: number(12)},
	})
	if totals.Rows != 10 || totals.Count != 27 || totals.Numbers != 19 || *totals.Sum != 180 || *totals.Minimum != -2 || *totals.Maximum != 30 {
		t.Fatalf("totals = %+v", totals)
	}
	if *totals.Average != 180.0/19 {
		t.Fatalf("average = %v", *totals.Average)
	}
	text := CombineTotals(5, []ColumnTotals{{Count: 4}})
	if text.Sum != nil || text.Average != nil || text.Count != 4 {
		t.Fatalf("text only = %+v", text)
	}
}

func TestTotalsRequestValidation(t *testing.T) {
	if (&TotalsRequest{}).Validate() == nil || (&TotalsRequest{Columns: []string{" "}}).Validate() == nil {
		t.Fatal("an empty request should be refused")
	}
	many := make([]string, maximumTotalsColumns+1)
	for index := range many {
		many[index] = "c"
	}
	if (&TotalsRequest{Columns: many}).Validate() == nil {
		t.Fatal("too many columns should be refused")
	}
}
