package main

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

// demoSessionPage creates a query session on the demo provider from a JSON
// body and fetches its first page. It returns the HTTP status of the step that
// ended the exchange: creation if that failed, otherwise the page request.
func demoSessionPage(t *testing.T, body string) (int, QueryPage) {
	t.Helper()
	app := application{provider: DemoProvider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := app.routes()
	create := httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions", strings.NewReader(body))
	create.Header.Set("Content-Type", "application/json")
	created := httptest.NewRecorder()
	handler.ServeHTTP(created, create)
	if created.Code != http.StatusCreated {
		return created.Code, QueryPage{}
	}
	var session createQuerySessionResponse
	if err := json.NewDecoder(created.Body).Decode(&session); err != nil {
		t.Fatal(err)
	}
	pageRequest := httptest.NewRequest(http.MethodGet, "/api/v1/query-sessions/"+url.PathEscape(session.ID)+"/pages", nil)
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, pageRequest)
	var page QueryPage
	if recorder.Code == http.StatusOK {
		if err := json.NewDecoder(recorder.Body).Decode(&page); err != nil {
			t.Fatal(err)
		}
	}
	return recorder.Code, page
}

// normalizedFilters decodes filters the way a query session does, filling in
// default groups and rejecting malformed ones.
func normalizedFilters(t *testing.T, raw string) []Filter {
	t.Helper()
	var spec QuerySpec
	if err := json.Unmarshal([]byte(`{"filters":`+raw+`}`), &spec); err != nil {
		t.Fatal(err)
	}
	if err := validateQuerySpec(&spec); err != nil {
		t.Fatal(err)
	}
	return spec.Filters
}

func TestQuerySessionPagesWithOpaqueCursors(t *testing.T) {
	status, page := demoSessionPage(t, `{"limit":25}`)
	if status != http.StatusOK {
		t.Fatalf("expected 200, got %d", status)
	}
	if len(page.Rows) != 25 || page.NextCursor == "" {
		t.Fatalf("expected 25 rows and a cursor, got %d and %q", len(page.Rows), page.NextCursor)
	}
	if len(page.RowIDs) != len(page.Rows) || page.RowIDs[0] != page.Rows[0]["order_id"] {
		t.Fatalf("row identities do not match returned rows: %#v", page.RowIDs)
	}
	if page.Source.Database != "DEMO" || page.Source.Schema != "PUBLIC" || page.Source.Table != "RESTAURANT_PERFORMANCE" {
		t.Fatalf("unexpected source metadata: %#v", page.Source)
	}
}

func TestQuerySessionAppliesTypedFilters(t *testing.T) {
	status, page := demoSessionPage(t, `{"limit":25,"filters":[{"column":"region","operator":"equals","value":"Central"},{"column":"transactions","operator":"greater_than","value":"1000"}]}`)
	if status != http.StatusOK {
		t.Fatalf("expected 200, got %d", status)
	}
	if len(page.Rows) == 0 {
		t.Fatal("expected matching rows")
	}
	for _, row := range page.Rows {
		if row["region"] != "Central" || row["transactions"].(float64) <= 1000 {
			t.Fatalf("row did not satisfy filters: %#v", row)
		}
	}
}

func TestBlankFilterDoesNotRequireAValue(t *testing.T) {
	filters := normalizedFilters(t, `[{"column":"region","operator":"is_blank","value":""}]`)
	if len(filters) != 1 || filters[0].Operator != "is_blank" {
		t.Fatalf("unexpected blank filter: %#v", filters)
	}
	column := Column{Key: "region", Type: "text"}
	if err := validateFilter(column, filters[0]); err != nil {
		t.Fatalf("validate blank filter: %v", err)
	}
	if !matchesDemoFilter(nil, filters[0]) || matchesDemoFilter("Central", filters[0]) {
		t.Fatal("blank filter did not distinguish blank and populated values")
	}
}

func TestAdvancedFiltersAndGroups(t *testing.T) {
	filters := normalizedFilters(t, `[
		{"column":"region","operator":"starts_with","value":"Cent","group":"location","groupLogic":"or"},
		{"column":"region","operator":"equals","value":"West","group":"location","groupLogic":"or"},
		{"column":"net_sales","operator":"greater_than_or_equal","value":"100","group":"sales","groupLogic":"and"},
		{"column":"status","operator":"is_not_blank","value":"","group":"sales","groupLogic":"and"}
	]`)
	row := map[string]any{"region": "Central", "net_sales": 150.0, "status": "On plan"}
	if !rowMatchesFilters(row, filters) {
		t.Fatal("expected grouped filters to match")
	}
	row["net_sales"] = 50.0
	if rowMatchesFilters(row, filters) {
		t.Fatal("expected the AND group to reject the row")
	}
}

func TestQuerySessionProjectsOnlyRequestedColumns(t *testing.T) {
	status, page := demoSessionPage(t, `{"limit":25,"columns":["region","net_sales"]}`)
	if status != http.StatusOK {
		t.Fatalf("expected 200, got %d", status)
	}
	if len(page.Columns) != 2 || page.Columns[0].Key != "region" || len(page.AvailableColumns) != len(columns) {
		t.Fatalf("unexpected projected columns: %#v (available %d)", page.Columns, len(page.AvailableColumns))
	}
	if len(page.Rows[0]) != 2 {
		t.Fatalf("projected row contains hidden values: %#v", page.Rows[0])
	}
	if _, ok := page.Rows[0]["order_id"]; ok {
		t.Fatal("hidden order_id was exposed in projected row")
	}
}

func TestQuerySessionRejectsInvalidFilterOperator(t *testing.T) {
	status, _ := demoSessionPage(t, `{"limit":25,"filters":[{"column":"region","operator":"greater_than","value":"Central"}]}`)
	if status != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", status)
	}
}

func TestQuerySessionRejectsUnboundedPageSizes(t *testing.T) {
	status, _ := demoSessionPage(t, `{"limit":10000}`)
	if status != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", status)
	}
}

func TestLegacyQueryEndpointIsGone(t *testing.T) {
	app := application{provider: DemoProvider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/v1/query?limit=25", nil))
	if recorder.Code == http.StatusOK {
		t.Fatal("the query-string endpoint was replaced by query sessions and must not return data")
	}
}
