package server

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

func TestSecurityHeaders(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Header().Get("Content-Security-Policy") == "" || recorder.Header().Get("X-Frame-Options") != "DENY" {
		t.Fatalf("missing browser security headers: %#v", recorder.Header())
	}
}

func TestCountReturnsFullSourceCount(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/count", nil)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", recorder.Code)
	}
	var result struct {
		Rows  int64  `json:"rows"`
		Basis string `json:"basis"`
	}
	if err := json.NewDecoder(recorder.Body).Decode(&result); err != nil {
		t.Fatal(err)
	}
	if result.Rows != demo.RowCount {
		t.Fatalf("count = %d; want %d", result.Rows, demo.RowCount)
	}
	// The Query history says where the count came from: the demo's is fixed.
	if result.Basis != model.CountFromMetadata {
		t.Fatalf("basis = %q; want %q", result.Basis, model.CountFromMetadata)
	}
}

type asyncCountTestProvider struct {
	demo.Provider
	status model.ExactCountStatus
}

func (provider asyncCountTestProvider) RequestExactRowCount(context.Context, string) (model.ExactCountStatus, error) {
	return provider.status, nil
}

func (provider asyncCountTestProvider) ExactRowCountStatus(context.Context, string) (model.ExactCountStatus, error) {
	return provider.status, nil
}

func TestBackgroundCountRequestReturnsProgress(t *testing.T) {
	provider := asyncCountTestProvider{status: model.ExactCountStatus{State: model.ExactCountQueued, RetryAfterMS: 2000}}
	app := application{provider: provider, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/counts?source=DEMO.PUBLIC.RESTAURANT_PERFORMANCE", nil)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusAccepted {
		t.Fatalf("expected 202, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var status model.ExactCountStatus
	if err := json.NewDecoder(recorder.Body).Decode(&status); err != nil {
		t.Fatal(err)
	}
	if status.State != model.ExactCountQueued || status.RetryAfterMS != 2000 {
		t.Fatalf("unexpected count status: %#v", status)
	}
}

func TestSourceCatalogAndColumnDiscovery(t *testing.T) {
	app := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/sources", nil)
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected catalog 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
	var catalog struct {
		Sources []model.DataSource `json:"sources"`
	}
	if err := json.NewDecoder(recorder.Body).Decode(&catalog); err != nil {
		t.Fatal(err)
	}
	// The demo's restaurant table and its small targets table.
	if len(catalog.Sources) != 2 || catalog.Sources[0].Identifier == "" {
		t.Fatalf("unexpected source catalog: %#v", catalog.Sources)
	}
	request = httptest.NewRequest(http.MethodGet, "/api/v1/source-columns?source="+url.QueryEscape(catalog.Sources[0].Identifier), nil)
	recorder = httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, request)
	if recorder.Code != http.StatusOK {
		t.Fatalf("expected columns 200, got %d: %s", recorder.Code, recorder.Body.String())
	}
}

func TestFilteredCursorAdvancesPastScannedRows(t *testing.T) {
	provider := demo.Provider{}
	first, err := provider.Query(context.Background(), model.QuerySpec{Limit: 25, Sort: "order_id", Direction: "asc", Search: "Central"})
	if err != nil {
		t.Fatal(err)
	}
	second, err := provider.Query(context.Background(), model.QuerySpec{Cursor: first.NextCursor, Limit: 25, Sort: "order_id", Direction: "asc", Search: "Central"})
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
