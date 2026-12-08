package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// headerIdentity is a test-only resolver: the person is named by a header.
// Real deployments must never trust a header like this; they verify identity
// with Snowflake.
func headerIdentity(r *http.Request) (Principal, error) {
	if name := r.Header.Get("X-Test-Person"); name != "" {
		return Principal{ID: name}, nil
	}
	return Principal{}, errors.New("no person")
}

func identityApp() application {
	return application{
		provider:   demo.Provider{},
		logger:     slog.New(slog.NewTextHandler(io.Discard, nil)),
		aggregates: newAggregateResultCache(),
		identify:   headerIdentity,
	}
}

func do(handler http.Handler, person, method, path, body string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	if person != "" {
		request.Header.Set("X-Test-Person", person)
	}
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	return recorder
}

func TestPrincipalDefaultsToLocal(t *testing.T) {
	if got := principalFrom(context.Background()); got != localPrincipal {
		t.Fatalf("a bare context should run as the local principal, got %+v", got)
	}
	if got := principalFrom(withPrincipal(context.Background(), Principal{ID: "ana"})); got.ID != "ana" {
		t.Fatalf("expected ana, got %+v", got)
	}
	if got := principalFrom(withPrincipal(context.Background(), Principal{})); got != localPrincipal {
		t.Fatalf("an empty principal must not become an identity, got %+v", got)
	}
}

func TestRequestsWithoutAResolverRunAsTheLocalPrincipal(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	created := do(app.routes(), "", http.MethodPost, "/api/v1/query-sessions", `{"limit":25}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", created.Code, created.Body.String())
	}
}

func TestAnUnidentifiedRequestIsRefused(t *testing.T) {
	recorder := do(identityApp().routes(), "", http.MethodGet, "/api/v1/sources", "")
	if recorder.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", recorder.Code)
	}
	if strings.Contains(recorder.Body.String(), "no person") {
		t.Fatalf("the response should not expose why identification failed: %s", recorder.Body.String())
	}
}

func TestOnlyTheOwnerCanUseAQuerySession(t *testing.T) {
	handler := identityApp().routes()
	created := do(handler, "ana", http.MethodPost, "/api/v1/query-sessions", `{"limit":25}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("expected 201, got %d: %s", created.Code, created.Body.String())
	}
	var session createQuerySessionResponse
	if err := json.NewDecoder(created.Body).Decode(&session); err != nil {
		t.Fatal(err)
	}
	base := "/api/v1/query-sessions/" + session.ID
	if got := do(handler, "ana", http.MethodGet, base+"/pages", "").Code; got != http.StatusOK {
		t.Fatalf("the owner should read the page, got %d", got)
	}
	for name, request := range map[string][2]string{
		"status": {http.MethodGet, base},
		"pages":  {http.MethodGet, base + "/pages"},
		"cancel": {http.MethodPost, base + "/cancel"},
	} {
		if got := do(handler, "ben", request[0], request[1], "").Code; got != http.StatusGone {
			t.Errorf("%s: another person should get the same answer as for an unknown session (410), got %d", name, got)
		}
	}
	if got := do(handler, "ben", http.MethodDelete, base, "").Code; got != http.StatusNoContent {
		t.Fatalf("delete answers 204 whether or not it removed anything, got %d", got)
	}
	if got := do(handler, "ana", http.MethodGet, base, "").Code; got != http.StatusOK {
		t.Fatalf("another person's delete must not remove the owner's session, got %d", got)
	}
	do(handler, "ana", http.MethodDelete, base, "")
	if got := do(handler, "ana", http.MethodGet, base, "").Code; got != http.StatusGone {
		t.Fatalf("the owner's delete should remove it, got %d", got)
	}
}

func TestAggregateCacheKeysSeparatePeople(t *testing.T) {
	spec := model.AggregateSpec{Source: "T", Dimensions: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 20}
	ana1, err := aggregateCacheKey(Principal{ID: "ana"}, spec)
	if err != nil {
		t.Fatal(err)
	}
	ana2, _ := aggregateCacheKey(Principal{ID: "ana"}, spec)
	ben, _ := aggregateCacheKey(Principal{ID: "ben"}, spec)
	if ana1 != ana2 {
		t.Fatal("the same person asking the same question should share a key")
	}
	if ana1 == ben {
		t.Fatal("different people must not share a cache key")
	}
}

// countingAggregator counts how often Snowflake would have been asked.
type countingAggregator struct {
	demo.Provider
	calls int
}

func (c *countingAggregator) Aggregate(ctx context.Context, spec model.AggregateSpec) (model.AggregateResult, error) {
	c.calls++
	return demo.Provider{}.Aggregate(ctx, spec)
}

func TestAnAggregateComputedForOnePersonIsNotServedToAnother(t *testing.T) {
	provider := &countingAggregator{}
	app := identityApp()
	app.provider = provider
	handler := app.routes()
	body := `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","rows":["region"],"measures":[{"function":"count"}],"limit":20}`
	post := func(person string) model.AggregateResult {
		recorder := do(handler, person, http.MethodPost, "/api/v1/pivot", body)
		if recorder.Code != http.StatusOK {
			t.Fatalf("expected 200, got %d: %s", recorder.Code, recorder.Body.String())
		}
		var result model.PivotResult
		if err := json.NewDecoder(bytes.NewReader(recorder.Body.Bytes())).Decode(&result); err != nil {
			t.Fatal(err)
		}
		return result.Leaf
	}
	if post("ana").Cached {
		t.Fatal("the first request cannot be cached")
	}
	perPerson := provider.calls
	if !post("ana").Cached {
		t.Fatal("the same person's repeat should be served from the cache")
	}
	if post("ben").Cached {
		t.Fatal("another person must not be served a result computed for ana")
	}
	if perPerson == 0 || provider.calls != 2*perPerson {
		t.Fatalf("Snowflake should have been asked the same number of times for each person (%d), was asked %d times in all", perPerson, provider.calls)
	}
}
