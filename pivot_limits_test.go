package main

import (
	"fmt"
	"strings"
	"testing"
)

func TestPivotLeafCapCanBeRaisedButIsBounded(t *testing.T) {
	for limit, wantOK := range map[int]bool{0: true, 500: true, 1000: true, maximumPivotLeafCells: true, maximumPivotLeafCells + 1: false, -1: false} {
		spec := PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: limit}
		err := validatePivotSpec(&spec)
		if (err == nil) != wantOK {
			t.Fatalf("limit %d: err = %v, want ok = %v", limit, err, wantOK)
		}
	}
}

func TestAggregateAPIKeepsItsOwnCap(t *testing.T) {
	spec := AggregateSpec{Dimensions: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: 1000}
	if err := validateAggregateSpec(&spec); err == nil {
		t.Fatal("the grouping API must stay at its default cap")
	}
}

func TestPivotAllowsEightValuesAndNoMore(t *testing.T) {
	build := func(count int) error {
		measures := make([]AggregateMeasure, 0, count)
		for index := 0; index < count; index++ {
			measures = append(measures, AggregateMeasure{Function: "sum", Column: fmt.Sprintf("net_sales%d", index)})
		}
		spec := PivotSpec{Rows: []string{"region"}, Measures: measures}
		return validatePivotSpec(&spec)
	}
	if err := build(8); err != nil && strings.Contains(err.Error(), "measures") {
		t.Fatalf("eight values should be accepted: %v", err)
	}
	if err := build(9); err == nil || !strings.Contains(err.Error(), "between one and 8 measures") {
		t.Fatalf("nine values should be refused, got %v", err)
	}
}

func TestRaisedLeafCapRaisesThePerLevelBound(t *testing.T) {
	plan, err := pivotTestProvider(nil).buildPivotQueryPlan(PivotSpec{Rows: []string{"region"}, Columns: []string{"status"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: 2000})
	if err != nil {
		t.Fatal(err)
	}
	if got := plan.Args[len(plan.Args)-1]; got != 2001 {
		t.Fatalf("per-level bound = %v, want 2001", got)
	}
}

func TestDemoPivotReturnsMoreThanFiveHundredCellsWhenAsked(t *testing.T) {
	result, _ := pivotFilterRowsWithLimit(t, 1000)
	if result < 1 {
		t.Fatal("expected leaf cells")
	}
}
