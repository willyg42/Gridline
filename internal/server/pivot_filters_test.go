package server

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

func pivotFilterRows(t *testing.T, extra string) (int, int) {
	t.Helper()
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	handler := app.routes()
	response := do(handler, "", "POST", "/api/v1/pivot", `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["region"],"measures":[{"function":"count"}],"limit":500`+extra+`}`)
	if response.Code != 200 {
		t.Fatalf("expected 200, got %d: %s", response.Code, response.Body.String())
	}
	var result model.PivotResult
	if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	return len(result.Leaf.Rows), len(result.GrandTotal.Rows)
}

func TestPivotFiltersNarrowThePivot(t *testing.T) {
	if all, _ := pivotFilterRows(t, ""); all < 3 {
		t.Fatalf("expected several regions without a filter, got %d", all)
	}
	one, grand := pivotFilterRows(t, `,"pivotFilters":[{"column":"region","operator":"equals","value":"Central"}]`)
	if one != 1 || grand != 1 {
		t.Fatalf("a pivot filter should keep one region, got %d rows", one)
	}
	// two filters in one group with OR keep both regions.
	two, _ := pivotFilterRows(t, `,"pivotFilters":[{"column":"region","operator":"equals","value":"Central","group":"g","groupLogic":"or"},{"column":"region","operator":"equals","value":"West","group":"g","groupLogic":"or"}]`)
	if two != 2 {
		t.Fatalf("an OR group should keep two regions, got %d", two)
	}
}

func TestPivotFiltersAreCombinedWithTheWorksheetFiltersByAnd(t *testing.T) {
	// Same group name on both sides must not merge into one OR group.
	rows, _ := pivotFilterRows(t, `,"filters":[{"column":"region","operator":"equals","value":"West","group":"group-1","groupLogic":"or"}],"pivotFilters":[{"column":"region","operator":"equals","value":"Central","group":"group-1","groupLogic":"or"}]`)
	if rows != 0 {
		t.Fatalf("West AND Central should match nothing, got %d rows", rows)
	}
}

func TestPivotFiltersAreValidatedAndBounded(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	handler := app.routes()
	bad := do(handler, "", "POST", "/api/v1/pivot", `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["region"],"measures":[{"function":"count"}],"limit":500,"pivotFilters":[{"column":"no_such_column","operator":"equals","value":"x"}]}`)
	if bad.Code != 400 {
		t.Fatalf("an unknown filter column should be refused, got %d", bad.Code)
	}
	many := strings.Repeat(`{"column":"region","operator":"equals","value":"Central"},`, model.MaximumPivotFilters+1)
	tooMany := do(handler, "", "POST", "/api/v1/pivot", `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["region"],"measures":[{"function":"count"}],"limit":500,"pivotFilters":[`+strings.TrimSuffix(many, ",")+`]}`)
	if tooMany.Code != 400 {
		t.Fatalf("too many pivot filters should be refused, got %d", tooMany.Code)
	}
}

func pivotFilterRowsWithLimit(t *testing.T, limit int) (int, int) {
	t.Helper()
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	response := do(app.routes(), "", "POST", "/api/v1/pivot", fmt.Sprintf(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["restaurant"],"columns":["status"],"measures":[{"function":"count"}],"limit":%d}`, limit))
	if response.Code != 200 {
		t.Fatalf("expected 200, got %d: %s", response.Code, response.Body.String())
	}
	var result model.PivotResult
	if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	return len(result.Leaf.Rows), len(result.RowTotals.Rows)
}
