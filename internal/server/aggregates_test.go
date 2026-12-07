package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// The grouping endpoint served the former Group view; grouped views are now
// rows-only pivots, so it is gone.
func TestTheGroupingEndpointIsGone(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/aggregate", bytes.NewBufferString(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","dimensions":["region"],"measures":[{"function":"count"}],"limit":20}`))
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code == http.StatusOK {
		t.Fatalf("expected the grouping endpoint to be removed, got %d", recorder.Code)
	}
}

func TestPivotEndpointReturnsLeafAndAccurateTotals(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	body := bytes.NewBufferString(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["region"],"columns":["status"],"measures":[{"function":"count"},{"function":"sum","column":"net_sales"}],"limit":100}`)
	request := httptest.NewRequest(http.MethodPost, "/api/v1/pivot", body)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var result model.PivotResult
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
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	body := bytes.NewBufferString(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["region"],"columns":["status"],"measures":[{"function":"sum","column":"net_sales","format":"currency","decimals":0}],"rowRule":{"measureIndex":0,"direction":"desc","limit":5,"operator":"greater_than","value":0},"limit":100}`)
	request := httptest.NewRequest(http.MethodPost, "/api/v1/pivot", body)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var result model.PivotResult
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
	result, err := (demo.Provider{}).Aggregate(context.Background(), model.AggregateSpec{
		Source:     "DEMO.PUBLIC.RESTAURANT_PERFORMANCE",
		Dimensions: []string{"region", "business_date"},
		Measures: []model.AggregateMeasure{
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
