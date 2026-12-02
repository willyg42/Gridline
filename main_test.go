package main

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"
)

func TestSecurityHeaders(t *testing.T) {
	app := application{provider: DemoProvider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Header().Get("Content-Security-Policy") == "" || recorder.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatalf("missing browser security headers: %#v", recorder.Header())
	}
}

func TestRelativeDateAndListFilters(t *testing.T) {
	today := time.Now().Format("2006-01-02")
	if !matchesDemoFilter(today, Filter{Operator: "today"}) {
		t.Fatal("today filter should match today's date")
	}
	if !matchesDemoFilter("Central", Filter{Operator: "in_list", Value: "West, Central"}) {
		t.Fatal("in-list filter should match a listed value")
	}
	if err := validateFilter(Column{Key: "sales", Type: "number"}, Filter{Operator: "in_list", Value: "10, 20"}); err != nil {
		t.Fatal(err)
	}
}

func TestDemoProjectionIgnoresWarehouseCalculatedKeys(t *testing.T) {
	selected, err := selectDemoColumns([]string{"region", "__calculated__margin"})
	if err != nil {
		t.Fatal(err)
	}
	if len(selected) != 1 || selected[0].Key != "region" {
		t.Fatalf("unexpected selected columns: %#v", selected)
	}
}

func TestCountReturnsFullSourceCount(t *testing.T) {
	app := application{provider: DemoProvider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/count", nil)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", recorder.Code)
	}
	var result struct {
		Rows int64 `json:"rows"`
	}
	if err := json.NewDecoder(recorder.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	if result.Rows != demoRowCount {
		t.Fatalf("count = %d; want %d", result.Rows, demoRowCount)
	}
}

type asyncCountTestProvider struct {
	DemoProvider
	status ExactCountStatus
}

func (provider asyncCountTestProvider) RequestExactRowCount(context.Context, string) (ExactCountStatus, error) {
	return provider.status, nil
}

func (provider asyncCountTestProvider) ExactRowCountStatus(context.Context, string) (ExactCountStatus, error) {
	return provider.status, nil
}

func TestBackgroundCountRequestReturnsProgress(t *testing.T) {
	provider := asyncCountTestProvider{status: ExactCountStatus{State: exactCountQueued, RetryAfterMS: 2000}}
	app := application{provider: provider, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/counts?source=DEMO.PUBLIC.RESTAURANT_PERFORMANCE", nil)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusAccepted {
		t.Fatalf("expected 202, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var status ExactCountStatus
	if err := json.NewDecoder(recorder.Body).Decode(&status); err != nil {
		t.Fatal(err)
	}
	if status.State != exactCountQueued || status.RetryAfterMS != 2000 {
		t.Fatalf("unexpected count status: %#v", status)
	}
}

func TestSourceCatalogAndColumnDiscovery(t *testing.T) {
	app := application{provider: DemoProvider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/sources", nil)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected catalog 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var catalog struct {
		Sources []DataSource `json:"sources"`
	}
	if err := json.NewDecoder(recorder.Body).Decode(&catalog); err != nil {
		t.Fatal(err)
	}
	if len(catalog.Sources) != 1 || catalog.Sources[0].Identifier == "" {
		t.Fatalf("unexpected source catalog: %#v", catalog.Sources)
	}
	request = httptest.NewRequest(http.MethodGet, "/api/v1/source-columns?source="+url.QueryEscape(catalog.Sources[0].Identifier), nil)
	recorder = httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected columns 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
}

func TestCursorRoundTrip(t *testing.T) {
	want := int64(987654321)
	got, err := decodeCursor(encodeCursor(want))
	if err != nil || got != want {
		t.Fatalf("round trip = %d, %v; want %d", got, err, want)
	}
}

func TestFilteredCursorAdvancesPastScannedRows(t *testing.T) {
	provider := DemoProvider{}
	first, err := provider.Query(context.Background(), QuerySpec{Limit: 25, Sort: "order_id", Direction: "asc", Search: "Central"})
	if err != nil {
		t.Fatal(err)
	}
	second, err := provider.Query(context.Background(), QuerySpec{Cursor: first.NextCursor, Limit: 25, Sort: "order_id", Direction: "asc", Search: "Central"})
	if err != nil {
		t.Fatal(err)
	}
	if first.Rows[len(first.Rows)-1]["order_id"] == second.Rows[0]["order_id"] {
		t.Fatal("filtered cursor repeated the final row from the previous page")
	}
	if got := second.Rows[0]["order_id"]; got != "ORD-0000000151" {
		t.Fatalf("second filtered page starts at %v; want ORD-0000000151", got)
	}
}
