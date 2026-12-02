package main

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestValidateAggregateSpec(t *testing.T) {
	spec := AggregateSpec{Dimensions: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}}
	if err := validateAggregateSpec(&spec); err != nil {
		t.Fatalf("valid aggregate spec: %v", err)
	}
	if spec.Limit != maximumAggregateRows {
		t.Fatalf("default limit = %d, want %d", spec.Limit, maximumAggregateRows)
	}
	normalized := AggregateSpec{Dimensions: []string{" region "}, Measures: []AggregateMeasure{{Function: " SUM ", Column: " net_sales "}}}
	if err := validateAggregateSpec(&normalized); err != nil {
		t.Fatalf("normalize aggregate spec: %v", err)
	}
	if normalized.Dimensions[0] != "region" || normalized.Measures[0].Function != "sum" || normalized.Measures[0].Column != "net_sales" {
		t.Fatalf("aggregate spec was not normalized: %#v", normalized)
	}

	invalid := AggregateSpec{Dimensions: []string{"region", "region"}, Measures: []AggregateMeasure{{Function: "sum", Column: "net_sales"}}}
	if err := validateAggregateSpec(&invalid); err == nil {
		t.Fatal("expected duplicate dimensions to fail")
	}

	invalid = AggregateSpec{Dimensions: []string{"region"}, Measures: []AggregateMeasure{{Function: "median", Column: "net_sales"}}}
	if err := validateAggregateSpec(&invalid); err == nil {
		t.Fatal("expected unsupported function to fail")
	}
}

func TestValidatePivotSpec(t *testing.T) {
	decimals := 2
	spec := PivotSpec{Rows: []string{" region "}, Columns: []string{" status "}, Measures: []AggregateMeasure{{Function: " SUM ", Column: " net_sales ", Format: "currency", Decimals: &decimals}}, RowRule: &PivotRowRule{MeasureIndex: 0, Direction: " DESC ", Limit: 10, Operator: "greater_than", Value: 100}}
	if err := validatePivotSpec(&spec); err != nil {
		t.Fatalf("valid pivot spec: %v", err)
	}
	if spec.Rows[0] != "region" || spec.Columns[0] != "status" || spec.Measures[0].Function != "sum" || spec.Measures[0].Format != "currency" || spec.RowRule.Direction != "desc" {
		t.Fatalf("pivot spec was not normalized: %#v", spec)
	}
	invalid := PivotSpec{Rows: []string{"region"}, Columns: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}}
	if err := validatePivotSpec(&invalid); err == nil {
		t.Fatal("expected a field repeated across pivot axes to fail")
	}
	invalid = PivotSpec{Rows: []string{"region"}, Columns: []string{"status"}, Measures: []AggregateMeasure{{Function: "count"}}, RowRule: &PivotRowRule{MeasureIndex: 2, Direction: "desc"}}
	if err := validatePivotSpec(&invalid); err == nil {
		t.Fatal("expected an invalid row-rule measure to fail")
	}
}

func TestAggregateEndpoint(t *testing.T) {
	app := application{provider: DemoProvider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	body := bytes.NewBufferString(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","dimensions":["region"],"measures":[{"function":"count"}],"limit":20}`)
	request := httptest.NewRequest(http.MethodPost, "/api/v1/aggregate", body)
	request.Header.Set("Content-Type", "application/json")
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var result AggregateResult
	if err := json.NewDecoder(recorder.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	if len(result.Rows) != 6 || result.Dimensions[0] != "region" {
		t.Fatalf("unexpected grouped result: %#v", result)
	}
	request = httptest.NewRequest(http.MethodPost, "/api/v1/aggregate", bytes.NewBufferString(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","dimensions":["region"],"measures":[{"function":"count"}],"limit":20}`))
	recorder = httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if err := json.NewDecoder(recorder.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	if !result.Cached {
		t.Fatal("expected the repeated aggregate to use the application cache")
	}
}

func TestPivotEndpointReturnsLeafAndAccurateTotals(t *testing.T) {
	app := application{provider: DemoProvider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	body := bytes.NewBufferString(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["region"],"columns":["status"],"measures":[{"function":"count"},{"function":"sum","column":"net_sales"}],"limit":100}`)
	request := httptest.NewRequest(http.MethodPost, "/api/v1/pivot", body)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var result PivotResult
	if err := json.NewDecoder(recorder.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	if len(result.Leaf.Rows) != 6 || len(result.RowTotals.Rows) != 6 || len(result.ColumnTotals.Rows) != 3 || len(result.GrandTotal.Rows) != 1 {
		t.Fatalf("unexpected pivot result sizes: leaf=%d row=%d column=%d grand=%d", len(result.Leaf.Rows), len(result.RowTotals.Rows), len(result.ColumnTotals.Rows), len(result.GrandTotal.Rows))
	}
	if result.Rows[0] != "region" || result.Columns[0] != "status" {
		t.Fatalf("unexpected axes: %#v", result)
	}
}

func TestPivotEndpointAppliesRankedRowRuleBeforeReturningLeafCells(t *testing.T) {
	app := application{provider: DemoProvider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	body := bytes.NewBufferString(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["region"],"columns":["status"],"measures":[{"function":"sum","column":"net_sales","format":"currency","decimals":0}],"rowRule":{"measureIndex":0,"direction":"desc","limit":5,"operator":"greater_than","value":0},"limit":100}`)
	request := httptest.NewRequest(http.MethodPost, "/api/v1/pivot", body)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var result PivotResult
	if err := json.NewDecoder(recorder.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	if len(result.RowTotals.Rows) != 5 || len(result.Leaf.Rows) != 5 {
		t.Fatalf("ranked pivot sizes: leaf=%d row=%d", len(result.Leaf.Rows), len(result.RowTotals.Rows))
	}
	if len(result.GrandTotal.Rows) != 1 || len(result.ColumnTotals.Rows) != 3 {
		t.Fatalf("source totals were not preserved: %#v", result)
	}
}

func TestDemoAggregateReturnsBoundedGroups(t *testing.T) {
	result, err := (DemoProvider{}).Aggregate(context.Background(), AggregateSpec{
		Source:     "DEMO.PUBLIC.RESTAURANT_PERFORMANCE",
		Dimensions: []string{"region", "business_date"},
		Measures: []AggregateMeasure{
			{Function: "count"},
			{Function: "sum", Column: "net_sales"},
		},
		Limit: 10,
	})
	if err != nil {
		t.Fatalf("aggregate demo data: %v", err)
	}
	if len(result.Rows) != 10 || !result.Truncated {
		t.Fatalf("rows = %d, truncated = %v; want 10, true", len(result.Rows), result.Truncated)
	}
	if len(result.Columns) != 4 {
		t.Fatalf("columns = %d, want 4", len(result.Columns))
	}
	if _, ok := result.Rows[0]["__aggregate__count__rows"]; !ok {
		t.Fatal("count measure missing from aggregate row")
	}
	if _, ok := result.Rows[0]["__aggregate__sum__net_sales"]; !ok {
		t.Fatal("sum measure missing from aggregate row")
	}
}
