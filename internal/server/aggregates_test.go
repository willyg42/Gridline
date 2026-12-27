package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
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

func TestPivotEndpointRanksAnyRowFieldWithinItsParent(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	pivot := func(field string, limit int) model.PivotResult {
		t.Helper()
		body := bytes.NewBufferString(fmt.Sprintf(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["status","region"],"measures":[{"function":"sum","column":"net_sales"}],"rowRule":{"measureIndex":0,"direction":"desc","limit":%d,"field":%q},"limit":100}`, limit, field))
		recorder := httptest.NewRecorder()
		app.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/pivot", body))
		if recorder.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d: %s", recorder.Code, recorder.Body.String())
		}
		var result model.PivotResult
		if err := json.NewDecoder(recorder.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	sales := func(row map[string]any) float64 { return row["__aggregate__sum__net_sales"].(float64) }

	// In the demo each status appears in two regions. Top 1 region in each
	// status keeps every status, with its larger region.
	inner := pivot("region", 1)
	everything := pivot("", 0)
	if len(inner.RowTotals.Rows) != 3 || len(everything.RowTotals.Rows) != 6 {
		t.Fatalf("expected one region in each of three statuses, got %d of %d rows", len(inner.RowTotals.Rows), len(everything.RowTotals.Rows))
	}
	for _, kept := range inner.RowTotals.Rows {
		for _, other := range everything.RowTotals.Rows {
			if other["status"] == kept["status"] && sales(other) > sales(kept) {
				t.Fatalf("%v kept %v although %v is larger", kept["status"], kept["region"], other["region"])
			}
		}
	}
	if len(inner.Leaf.Rows) != 3 {
		t.Fatalf("leaf cells follow the kept rows: %d", len(inner.Leaf.Rows))
	}

	// Top 2 statuses (the outer field) keeps both regions of each.
	outer := pivot("status", 2)
	statuses := map[any]int{}
	for _, row := range outer.RowTotals.Rows {
		statuses[row["status"]]++
	}
	if len(statuses) != 2 || len(outer.RowTotals.Rows) != 4 {
		t.Fatalf("expected both regions of two statuses, got %v", statuses)
	}
	if len(outer.GrandTotal.Rows) != 1 {
		t.Fatal("the grand total still covers the whole source")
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

func TestPivotEndpointWorksOutTheSubtotalsOfOuterRowFields(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	pivot := func(body string) model.PivotResult {
		t.Helper()
		recorder := httptest.NewRecorder()
		app.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/pivot", bytes.NewBufferString(body)))
		if recorder.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d: %s", recorder.Code, recorder.Body.String())
		}
		var result model.PivotResult
		if err := json.NewDecoder(recorder.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	// Status by business date has far more rows than the pivot shows, so
	// adding up the rows shown would be wrong; the statuses' own counts come
	// from the warehouse.
	result := pivot(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["status","business_date"],"columns":["region"],"measures":[{"function":"count"},{"function":"average","column":"labor_pct"},{"function":"sum","column":"net_sales","timeRule":"last","timeColumn":"business_date"}],"limit":50}`)
	if !result.Leaf.Truncated {
		t.Fatal("the pivot is cut short")
	}
	if len(result.LevelTotals) != 1 || result.LevelTotals[0].Depth != 1 {
		t.Fatalf("one outer level: %+v", result.LevelTotals)
	}
	level := result.LevelTotals[0]
	var count float64
	for _, row := range level.Rows.Rows {
		count += row["__aggregate__count__rows"].(float64)
		if _, found := row["__aggregate__average__labor_pct"]; !found {
			t.Fatalf("an average has a subtotal: %v", row)
		}
		if _, found := row["__aggregate__sum__net_sales__over__last__business_date"]; found {
			t.Fatal("a balance at its last date is not subtotalled")
		}
	}
	if len(level.Rows.Rows) != 3 || count != float64(demo.RowCount) {
		t.Fatalf("three statuses of every row: %d rows, %v counted", len(level.Rows.Rows), count)
	}
	if len(level.Cells.Rows) != 6 || level.Cells.Rows[0]["region"] == nil {
		t.Fatalf("each status by each region: %+v", level.Cells.Rows)
	}
	// A ranking within each status changes what a status adds up to: left to the browser.
	ranked := pivot(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["status","region"],"measures":[{"function":"count"}],"rowRule":{"measureIndex":0,"direction":"desc","limit":1,"field":"region"},"limit":50}`)
	if len(ranked.LevelTotals) != 0 {
		t.Fatalf("no warehouse subtotals under an inner ranking: %+v", ranked.LevelTotals)
	}
}

// scale (round 26): a Top 10 of 9,300 restaurants by month read the cells of
// every restaurant up to the ranking cap, so the kept rows came back cut
// short ("cell limit reached"), with no Other row. Its cells are now read for
// the kept rows alone.
func TestATopNOfManyRowsReadsEveryCellOfTheRowsItKeeps(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	body := bytes.NewBufferString(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["restaurant"],"columns":["business_date@month"],"measures":[{"function":"sum","column":"net_sales"}],"rowRule":{"measureIndex":0,"direction":"desc","limit":10},"limit":500}`)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/pivot", body))
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var result model.PivotResult
	if err := json.NewDecoder(recorder.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	if result.Leaf.Truncated || result.RowTotals.Truncated || len(result.RowTotals.Rows) != 10 {
		t.Fatalf("a Top 10 is not cut short: leaf %v, rows %v (%d)", result.Leaf.Truncated, result.RowTotals.Truncated, len(result.RowTotals.Rows))
	}
	kept := map[any]float64{}
	for _, row := range result.RowTotals.Rows {
		kept[row["restaurant"]] = row["__aggregate__sum__net_sales"].(float64)
	}
	sums := map[any]float64{}
	for _, cell := range result.Leaf.Rows {
		if _, found := kept[cell["restaurant"]]; !found {
			t.Fatalf("a cell of a row left out: %v", cell)
		}
		sums[cell["restaurant"]] += cell["__aggregate__sum__net_sales"].(float64)
	}
	for restaurant, total := range kept {
		if diff := sums[restaurant] - total; diff > 0.01 || diff < -0.01 {
			t.Fatalf("%v: cells add up to %v, total %v", restaurant, sums[restaurant], total)
		}
	}
	if result.OtherGroups == nil || *result.OtherGroups == 0 || result.TiedPastLimit == nil {
		t.Fatalf("other %v, ties %v", result.OtherGroups, result.TiedPastLimit)
	}
}
