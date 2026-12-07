package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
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
	filters := []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}
	var want int64
	for index := int64(0); index < 100_000; index++ {
		if demo.RowMatchesFilters(demo.Row(index), filters) {
			want++
		}
	}
	if want == 0 {
		t.Fatal("the fixture should select some rows")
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
