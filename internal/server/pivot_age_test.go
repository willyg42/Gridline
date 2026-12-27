package server

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// slowAggregates takes a moment over each grouped query, as a warehouse does.
type slowAggregates struct{ demo.Provider }

func (provider slowAggregates) Aggregate(ctx context.Context, spec model.AggregateSpec) (model.AggregateResult, error) {
	time.Sleep(15 * time.Millisecond)
	return provider.Provider.Aggregate(ctx, spec)
}

func TestAPartReadForTheSamePivotHasNoAge(t *testing.T) {
	app := application{provider: slowAggregates{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	ask := func(more string) model.PivotResult {
		t.Helper()
		body := bytes.NewBufferString(`{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["region"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":500` + more + `}`)
		recorder := httptest.NewRecorder()
		app.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/pivot", body))
		if recorder.Code != http.StatusOK {
			t.Fatalf("got %d: %s", recorder.Code, recorder.Body.String())
		}
		var result model.PivotResult
		if err := json.NewDecoder(recorder.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	ages := func(result model.PivotResult) []int64 {
		return []int64{result.Leaf.AgeMS, result.RowTotals.AgeMS, result.ColumnTotals.AgeMS, result.GrandTotal.AgeMS}
	}
	for _, more := range []string{"", `,"fresh":true`} {
		result := ask(more)
		if parts := []bool{result.Leaf.Cached, result.RowTotals.Cached, result.ColumnTotals.Cached, result.GrandTotal.Cached}; !slices.Contains(parts, true) {
			t.Fatal("one grouping should answer two parts of this pivot")
		}
		for part, age := range ages(result) {
			if age != 0 {
				t.Errorf("fresh %q: part %d read for this request says it is %d ms old", more, part, age)
			}
		}
	}
	time.Sleep(20 * time.Millisecond)
	for part, age := range ages(ask("")) {
		if age < 20 {
			t.Errorf("part %d was held from before, but says it is %d ms old", part, age)
		}
	}
}
