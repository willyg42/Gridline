package main

import (
	"context"
	"database/sql/driver"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"
)

func TestPivotMayHaveOnlyRowsOrOnlyColumnsButNotNeither(t *testing.T) {
	count := []AggregateMeasure{{Function: "count"}}
	for name, spec := range map[string]PivotSpec{
		"rows only":    {Rows: []string{"region"}, Measures: count},
		"columns only": {Columns: []string{"status"}, Measures: count},
	} {
		if err := validatePivotSpec(&spec); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	empty := PivotSpec{Measures: count}
	if err := validatePivotSpec(&empty); err == nil {
		t.Error("a pivot with no fields at all must be refused")
	}
	ranked := PivotSpec{Columns: []string{"status"}, Measures: count, RowRule: &PivotRowRule{Direction: "desc"}}
	if err := validatePivotSpec(&ranked); err == nil || !strings.Contains(err.Error(), "row field") {
		t.Errorf("a row ranking without row fields must be refused, got %v", err)
	}
}

func TestRowsOnlyPivotListsEachGroupingSetOnce(t *testing.T) {
	plan, err := pivotTestProvider(nil).buildPivotQueryPlan(PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.SQL, `GROUPING SETS (("REGION"), ())`) {
		t.Fatalf("the leaf and row totals coincide, as do the column totals and the grand total: %s", plan.SQL)
	}
	both, err := pivotTestProvider(nil).buildPivotQueryPlan(PivotSpec{Rows: []string{"region"}, Columns: []string{"status"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(both.SQL, `GROUPING SETS (("REGION", "STATUS"), ("REGION"), ("STATUS"), ())`) {
		t.Fatalf("a full pivot keeps all four sets: %s", both.SQL)
	}
}

func TestRowsOnlyPivotReadsLeafRowsAndTotals(t *testing.T) {
	db, _ := newFakeDatabase(t, fakeResponse{
		match: "GROUPING SETS", columns: []string{"REGION", "__measure_0", "__grouping_id"},
		rows: [][]driver.Value{{"Central", int64(10), int64(0)}, {"East", int64(5), int64(0)}, {nil, int64(15), int64(1)}},
	})
	result, err := pivotTestProvider(db).Pivot(context.Background(), PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Leaf.Rows) != 2 || len(result.RowTotals.Rows) != 2 || len(result.GrandTotal.Rows) != 1 || len(result.Columns) != 0 {
		t.Fatalf("result = %+v", result)
	}
	if len(result.ColumnTotals.Rows) != 1 {
		t.Fatalf("with no column fields the column totals are the grand total: %+v", result.ColumnTotals)
	}
}

func TestColumnsOnlyPivotReadsLeafColumnsAndTotals(t *testing.T) {
	db, _ := newFakeDatabase(t, fakeResponse{
		match: "GROUPING SETS", columns: []string{"STATUS", "__measure_0", "__grouping_id"},
		rows: [][]driver.Value{{"Strong", int64(7), int64(0)}, {"Watch", int64(3), int64(0)}, {nil, int64(10), int64(1)}},
	})
	result, err := pivotTestProvider(db).Pivot(context.Background(), PivotSpec{Columns: []string{"status"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Leaf.Rows) != 2 || len(result.ColumnTotals.Rows) != 2 || len(result.RowTotals.Rows) != 1 || len(result.GrandTotal.Rows) != 1 {
		t.Fatalf("result = %+v", result)
	}
}

func TestDemoPivotWithRowsOnlyAnswersThroughTheHandler(t *testing.T) {
	handler := application{provider: DemoProvider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}.routes()
	response := do(handler, "", http.MethodPost, "/api/v1/pivot", `{"rows":["region"],"measures":[{"function":"count"}],"limit":500}`)
	if response.Code != http.StatusOK {
		t.Fatalf("status %d: %s", response.Code, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), `"columns":[]`) && !strings.Contains(response.Body.String(), `"columns":null`) {
		t.Fatalf("body = %s", response.Body.String())
	}
}
