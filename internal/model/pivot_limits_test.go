package model

import (
	"fmt"
	"strings"
	"testing"
)

func TestPivotLeafCapCanBeRaisedButIsBounded(t *testing.T) {
	for limit, wantOK := range map[int]bool{0: true, 500: true, 1000: true, 10_000: true, 25_000: true, maximumPivotLeafCells: true, maximumPivotLeafCells + 1: false, -1: false} {
		spec := PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: limit}
		err := ValidatePivotSpec(&spec)
		if (err == nil) != wantOK {
			t.Fatalf("limit %d: err = %v, want ok = %v", limit, err, wantOK)
		}
	}
}

func TestPivotLeafCapCountsTheValuesInEachCell(t *testing.T) {
	for values, want := range map[int]int{0: 100_000, 1: 100_000, 2: 100_000, 3: 100_000, 4: 100_000, 5: 80_000, 8: 50_000} {
		if got := PivotLeafLimit(values); got != want {
			t.Fatalf("%d values: limit %d, want %d", values, got, want)
		}
	}
	measures := make([]AggregateMeasure, 8)
	for index := range measures {
		measures[index] = AggregateMeasure{Function: "sum", Column: fmt.Sprintf("value%d", index)}
	}
	for limit, wantOK := range map[int]bool{50_000: true, 50_001: false, 100_000: false} {
		spec := PivotSpec{Rows: []string{"region"}, Measures: measures, Limit: limit}
		if err := ValidatePivotSpec(&spec); (err == nil) != wantOK {
			t.Fatalf("eight values, limit %d: err = %v, want ok = %v", limit, err, wantOK)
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

func TestPivotAllowsFourRowsThreeColumnsAndSixFieldsAndNoMore(t *testing.T) {
	fields := func(prefix string, count int) []string {
		names := make([]string, count)
		for index := range names {
			names[index] = fmt.Sprintf("%s%d", prefix, index)
		}
		return names
	}
	for _, test := range []struct {
		rows, columns int
		ok            bool
	}{{4, 2, true}, {3, 3, true}, {4, 0, true}, {0, 3, true}, {5, 0, false}, {0, 4, false}, {4, 3, false}} {
		spec := PivotSpec{Rows: fields("r", test.rows), Columns: fields("c", test.columns), Measures: []AggregateMeasure{{Function: "count"}}}
		if err := ValidatePivotSpec(&spec); (err == nil) != test.ok {
			t.Fatalf("%d rows and %d columns: err = %v, want ok = %v", test.rows, test.columns, err, test.ok)
		}
	}
}
