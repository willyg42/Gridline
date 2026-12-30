package server

import (
	"io"
	"log/slog"
	"strings"
	"testing"
)

// scale (round 32): a page reload ran a pivot that was waiting for Update.
func TestAPivotAskedForAsHeldRunsNothing(t *testing.T) {
	provider := &countingAggregator{}
	app := application{provider: provider, logger: slog.New(slog.NewTextHandler(io.Discard, nil)), aggregates: newAggregateResultCache()}
	handler := app.routes()
	ask := func(extra string) string {
		t.Helper()
		response := do(handler, "", "POST", "/api/v1/pivot", `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["region","status"],"measures":[{"function":"count"}],"limit":500`+extra+`}`)
		if response.Code != 200 {
			t.Fatalf("expected 200, got %d: %s", response.Code, response.Body.String())
		}
		return response.Body.String()
	}
	const held = `,"heldOnly":true`
	if body := ask(held); !strings.Contains(body, `"notHeld":true`) || provider.calls != 0 {
		t.Fatalf("nothing is held yet: %d reads, %s", provider.calls, body)
	}
	ask("")
	reads := provider.calls
	if body := ask(held); strings.Contains(body, "notHeld") || !strings.Contains(body, `"leaf"`) || provider.calls != reads {
		t.Fatalf("the held answer comes back with no read: %d reads, then %d, %s", reads, provider.calls, body)
	}
	const top = `,"rowRule":{"measureIndex":0,"direction":"desc","limit":1}`
	if body := ask(top + held); !strings.Contains(body, `"notHeld":true`) || provider.calls != reads {
		t.Fatalf("a Top N never built is not held, and is not read: %d reads, then %d, %s", reads, provider.calls, body)
	}
	// scale (round 34): a Top N built and then out of date was blank after a reload.
	built := ask(top)
	reads = provider.calls
	body := ask(top + held)
	if strings.Contains(body, "notHeld") || provider.calls != reads {
		t.Fatalf("the Top N comes back with no read: %d reads, then %d, %s", reads, provider.calls, body)
	}
	rows := func(text string) string {
		_, after, _ := strings.Cut(text, `"rows":`)
		first, _, _ := strings.Cut(after, "]")
		return first
	}
	if rows(body) != rows(built) || !strings.Contains(body, `"cached":true`) {
		t.Fatalf("the same rows, marked as reused: %s, then %s", built, body)
	}
}
