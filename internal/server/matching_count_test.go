package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
)

const demoSource = "DEMO.PUBLIC.RESTAURANT_PERFORMANCE"

func matchingCount(t *testing.T, handler http.Handler, person, body string) (int, matchingCountResponse, string) {
	t.Helper()
	recorder := do(handler, person, http.MethodPost, "/api/v1/matching-count", body)
	var response matchingCountResponse
	_ = json.Unmarshal(recorder.Body.Bytes(), &response)
	return recorder.Code, response, recorder.Body.String()
}

func TestMatchingCountEqualsTheRowsTheFilterSelects(t *testing.T) {
	handler := identityApp().routes()
	// West is every sixth demo row, from the sixth, across the whole table.
	want := demo.RowCount / 6
	if demo.RowCount%6 > 5 {
		want++
	}
	code, response, body := matchingCount(t, handler, "ana", `{"source":"`+demoSource+`","filters":[{"column":"region","operator":"equals","value":"West"}]}`)
	if code != http.StatusOK || response.Rows != want || !response.Exact {
		t.Fatalf("expected %d exact rows, got %d: %s", want, code, body)
	}
}

func TestMatchingCountOfNothingIsZero(t *testing.T) {
	handler := identityApp().routes()
	code, response, body := matchingCount(t, handler, "ana", `{"source":"`+demoSource+`","filters":[{"column":"region","operator":"equals","value":"Nowhere"}]}`)
	if code != http.StatusOK || response.Rows != 0 {
		t.Fatalf("expected zero rows, got %d: %s", code, body)
	}
}

func TestMatchingCountNeedsASearchOrFilter(t *testing.T) {
	handler := identityApp().routes()
	for _, body := range []string{`{"source":"` + demoSource + `"}`, `{"source":"` + demoSource + `","filters":[]}`} {
		code, _, text := matchingCount(t, handler, "ana", body)
		if code != http.StatusBadRequest || !strings.Contains(text, "search or a filter") {
			t.Errorf("an unfiltered request must not be answered as a table count: %d %s", code, text)
		}
	}
}

func TestMatchingCountRejectsUnknownColumnsAndBadJSON(t *testing.T) {
	handler := identityApp().routes()
	if code, _, _ := matchingCount(t, handler, "ana", `{"source":"`+demoSource+`","filters":[{"column":"nope","operator":"equals","value":"x"}]}`); code == http.StatusOK {
		t.Error("an unknown filter column must be refused")
	}
	if code, _, _ := matchingCount(t, handler, "ana", `{not json`); code != http.StatusBadRequest {
		t.Errorf("bad JSON should be 400, got %d", code)
	}
	if recorder := do(handler, "", http.MethodPost, "/api/v1/matching-count", `{}`); recorder.Code != http.StatusUnauthorized {
		t.Errorf("an unidentified request must be refused, got %d", recorder.Code)
	}
}

func TestMatchingCountIsComputedOncePerPerson(t *testing.T) {
	provider := &countingAggregator{}
	app := identityApp()
	app.provider = provider
	handler := app.routes()
	body := `{"source":"` + demoSource + `","search":"west"}`
	for _, person := range []string{"ana", "ana", "ben"} {
		if code, _, text := matchingCount(t, handler, person, body); code != http.StatusOK {
			t.Fatalf("%s: %d %s", person, code, text)
		}
	}
	if provider.calls != 2 {
		t.Fatalf("expected one warehouse count per person, got %d", provider.calls)
	}
	if _, response, _ := matchingCount(t, handler, "ana", body); !response.Cached {
		t.Error("a repeat by the same person should be marked cached")
	}
}

func TestACachedOnlyMatchingCountNeverReachesTheWarehouse(t *testing.T) {
	provider := &countingAggregator{}
	app := identityApp()
	app.provider = provider
	handler := app.routes()
	definition := `"source":"` + demoSource + `","search":"west"`
	code, response, body := matchingCount(t, handler, "ana", `{`+definition+`,"cachedOnly":true}`)
	if code != http.StatusOK || response.Found == nil || *response.Found || response.Rows != 0 || provider.calls != 0 {
		t.Fatalf("an uncounted definition is not found and not run: %d %s (calls %d)", code, body, provider.calls)
	}
	_, counted, _ := matchingCount(t, handler, "ana", `{`+definition+`}`)
	code, response, body = matchingCount(t, handler, "ana", `{`+definition+`,"cachedOnly":true}`)
	if code != http.StatusOK || response.Found == nil || !*response.Found || response.Rows != counted.Rows || !response.Cached || provider.calls != 1 {
		t.Fatalf("a counted definition comes from the cache: %d %s (calls %d)", code, body, provider.calls)
	}
	if _, other, _ := matchingCount(t, handler, "ben", `{`+definition+`,"cachedOnly":true}`); other.Found == nil || *other.Found {
		t.Error("another person's count is not theirs to read")
	}
}

// scale (round 23): Recount answered from the cache, not the warehouse.
func TestAFreshMatchingCountAsksTheWarehouseAgain(t *testing.T) {
	provider := &countingAggregator{}
	app := identityApp()
	app.provider = provider
	handler := app.routes()
	definition := `"source":"` + demoSource + `","search":"west"`
	matchingCount(t, handler, "ana", `{`+definition+`}`)
	if code, response, body := matchingCount(t, handler, "ana", `{`+definition+`,"fresh":true}`); code != http.StatusOK || response.Cached || provider.calls != 2 {
		t.Fatalf("a fresh count runs again: %d %s (calls %d)", code, body, provider.calls)
	}
	if _, response, _ := matchingCount(t, handler, "ana", `{`+definition+`}`); !response.Cached || provider.calls != 2 {
		t.Errorf("the new count is kept for the next ordinary request (calls %d)", provider.calls)
	}
}
