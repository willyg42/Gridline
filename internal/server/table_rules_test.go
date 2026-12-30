package server

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestOnlyAStewardSetsARuleAndItHoldsForEveryoneAfterARestart(t *testing.T) {
	dir := t.TempDir()
	open := func() Runtime {
		options, err := DemoHostedOptions(dir)
		if err != nil {
			t.Fatal(err)
		}
		return NewDemoHostedRuntime(slog.New(slog.NewTextHandler(io.Discard, nil)), options...)
	}
	runtime := open()
	as := func(person, method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		request.AddCookie(&http.Cookie{Name: demoPersonCookie, Value: person})
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	const source = "DEMO.PUBLIC.RESTAURANT_PERFORMANCE"
	rule := func(restricted string) string {
		return `{"source":"` + source + `","column":"net_sales","restricted":` + restricted + `}`
	}
	pivot := `{"source":"` + source + `","rows":["region"],"measures":[{"function":"sum","column":"net_sales"}],"limit":10}`
	if response := as("BEN_COLE", http.MethodPost, "/api/v1/pivot", pivot); response.Code != http.StatusOK {
		t.Fatalf("before the rule: %d %s", response.Code, response.Body.String())
	}
	if response := as("BEN_COLE", http.MethodPost, "/api/v1/table-rules", rule("true")); response.Code != http.StatusForbidden {
		t.Fatalf("not a steward: %d %s", response.Code, response.Body.String())
	}
	if response := as(DemoReviewer, http.MethodPost, "/api/v1/table-rules", rule("true")); response.Code != http.StatusOK {
		t.Fatalf("restrict: %d %s", response.Code, response.Body.String())
	}
	check := func() {
		t.Helper()
		for _, person := range []string{"ANA_RUIZ", "BEN_COLE", DemoReviewer} {
			// The pivot that was answered before is not answered from the cache.
			if response := as(person, http.MethodPost, "/api/v1/pivot", pivot); response.Code == http.StatusOK || !strings.Contains(response.Body.String(), "restricted") {
				t.Fatalf("%s pivot: %d %s", person, response.Code, response.Body.String())
			}
			columns := as(person, http.MethodGet, "/api/v1/source-columns?source="+source, "")
			if columns.Code != http.StatusOK || strings.Contains(columns.Body.String(), "net_sales") {
				t.Fatalf("%s columns: %d %s", person, columns.Code, columns.Body.String())
			}
		}
	}
	check()
	runtime.Close()
	runtime = open()
	defer func() { runtime.Close() }()
	check()
	list := as("BEN_COLE", http.MethodGet, "/api/v1/table-rules?source="+source, "").Body.String()
	if !strings.Contains(list, `"mayChange":false`) || !strings.Contains(list, "net_sales") {
		t.Fatalf("list: %s", list)
	}
	if response := as("BEN_COLE", http.MethodPost, "/api/v1/table-rules", rule("false")); response.Code != http.StatusForbidden {
		t.Fatalf("lift by another: %d", response.Code)
	}
	if response := as(DemoReviewer, http.MethodPost, "/api/v1/table-rules", rule("false")); response.Code != http.StatusOK {
		t.Fatalf("lift: %d %s", response.Code, response.Body.String())
	}
	if response := as("BEN_COLE", http.MethodPost, "/api/v1/pivot", pivot); response.Code != http.StatusOK {
		t.Fatalf("after lifting: %d %s", response.Code, response.Body.String())
	}
	if log := as(DemoReviewer, http.MethodGet, "/api/v1/audit", "").Body.String(); strings.Count(log, "table rule") != 2 {
		t.Fatalf("the two changes are not both in the log: %s", log)
	}
}
