package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// steward (round 30): Refresh returned the held answer, and nothing said how old it was.
func TestAPivotSaysHowOldAHeldAnswerIsAndAFreshOneIsReadAgain(t *testing.T) {
	provider := &countingAggregator{}
	app := application{provider: provider, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	handler := app.routes()
	ask := func(extra string) model.PivotResult {
		t.Helper()
		response := do(handler, "", "POST", "/api/v1/pivot", `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["region","status"],"measures":[{"function":"count"}],"limit":500`+extra+`}`)
		if response.Code != 200 {
			t.Fatalf("expected 200, got %d: %s", response.Code, response.Body.String())
		}
		var result model.PivotResult
		if err := json.NewDecoder(response.Body).Decode(&result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	first := ask("")
	reads := provider.calls
	if first.GrandTotal.Cached || first.GrandTotal.AgeMS != 0 || reads == 0 {
		t.Fatalf("the first pivot is read now: %+v after %d reads", first.GrandTotal, reads)
	}
	// A minute and a half passes.
	app.aggregates.mu.Lock()
	for key, entry := range app.aggregates.entries {
		entry.createdAt = entry.createdAt.Add(-90 * time.Second)
		app.aggregates.entries[key] = entry
	}
	app.aggregates.mu.Unlock()
	again := ask("")
	if provider.calls != reads {
		t.Fatalf("an ordinary update uses the held answer: %d reads, then %d", reads, provider.calls)
	}
	for name, part := range map[string]model.AggregateResult{"cells": again.Leaf, "row totals": again.RowTotals, "grand total": again.GrandTotal, "subtotals": again.LevelTotals[0].Rows} {
		if !part.Cached || part.AgeMS < 90_000 || part.AgeMS > 120_000 {
			t.Errorf("the %s were read a minute and a half ago: cached %v, %d ms", name, part.Cached, part.AgeMS)
		}
	}
	fresh := ask(`,"fresh":true`)
	if provider.calls != 2*reads {
		t.Fatalf("a fresh pivot reads again, each grouping once: %d reads, then %d", reads, provider.calls)
	}
	if fresh.GrandTotal.Cached || fresh.GrandTotal.AgeMS != 0 {
		t.Fatalf("a fresh answer is read now: %+v", fresh.GrandTotal)
	}
	if held := ask(""); !held.Leaf.Cached || held.Leaf.AgeMS > 60_000 || provider.calls != 2*reads {
		t.Fatalf("and it takes the held one's place: %d ms, %d reads", held.Leaf.AgeMS, provider.calls)
	}
}
