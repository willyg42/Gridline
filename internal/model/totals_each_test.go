package model

import "testing"

func TestTotalsRequestValidatesSeveralSetsOfConditions(t *testing.T) {
	when := []TotalsCondition{{Column: " region ", Criterion: "West"}}
	good := TotalsRequest{Columns: []string{"a"}, Each: [][]TotalsCondition{when, {}}}
	if err := good.Validate(); err != nil || when[0].Column != "region" {
		t.Fatalf("%+v %v", good, err)
	}
	for _, bad := range []TotalsRequest{
		{Columns: []string{"a"}, Each: [][]TotalsCondition{when}, When: when},
		{Columns: []string{"a"}, Each: [][]TotalsCondition{when}, Distinct: true},
		{Columns: []string{"a"}, Each: [][]TotalsCondition{when}, Rows: &RowRange{From: 1, To: 2}},
		{Columns: []string{"a"}, Each: [][]TotalsCondition{{{Criterion: "x"}}}},
		{Columns: []string{"a"}, Each: make([][]TotalsCondition, MaximumTotalsEach+1)},
		{Columns: []string{"a", "b"}, Distinct: true},
	} {
		if err := bad.Validate(); err == nil {
			t.Fatalf("%+v should be refused", bad)
		}
	}
}
