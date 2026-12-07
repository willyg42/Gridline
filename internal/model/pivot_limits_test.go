package model

import (
	"fmt"
	"strings"
	"testing"
)

func TestPivotLeafCapCanBeRaisedButIsBounded(t *testing.T) {
	for limit, wantOK := range map[int]bool{0: true, 500: true, 1000: true, maximumPivotLeafCells: true, maximumPivotLeafCells + 1: false, -1: false} {
		spec := PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: limit}
		err := ValidatePivotSpec(&spec)
		if (err == nil) != wantOK {
			t.Fatalf("limit %d: err = %v, want ok = %v", limit, err, wantOK)
		}
	}
}

func TestAggregateRequestsShareThePivotCellCap(t *testing.T) {
	within := AggregateSpec{Dimensions: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: maximumPivotLeafCells}
	if err := ValidateAggregateSpec(&within); err != nil {
		t.Fatalf("a pivot's largest cell limit should be accepted: %v", err)
	}
	beyond := AggregateSpec{Dimensions: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: maximumPivotLeafCells + 1}
	if err := ValidateAggregateSpec(&beyond); err == nil {
		t.Fatal("no aggregate request may exceed the pivot cell cap")
	}
}

func TestPivotAllowsEightValuesAndNoMore(t *testing.T) {
	build := func(count int) error {
		measures := make([]AggregateMeasure, 0, count)
		for index := 0; index < count; index++ {
			measures = append(measures, AggregateMeasure{Function: "sum", Column: fmt.Sprintf("net_sales%d", index)})
		}
		spec := PivotSpec{Rows: []string{"region"}, Measures: measures}
		return ValidatePivotSpec(&spec)
	}
	if err := build(8); err != nil && strings.Contains(err.Error(), "measures") {
		t.Fatalf("eight values should be accepted: %v", err)
	}
	if err := build(9); err == nil || !strings.Contains(err.Error(), "between one and 8 measures") {
		t.Fatalf("nine values should be refused, got %v", err)
	}
}
