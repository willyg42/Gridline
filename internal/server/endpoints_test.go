package server

import (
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

// catalogStub lists fixed databases, standing in for a warehouse catalog.
type catalogStub struct{ demo.Provider }

func (catalogStub) Databases(context.Context) ([]string, error) { return []string{"SALES"}, nil }

func (catalogStub) SourcesIn(context.Context, string) ([]model.DataSource, error) { return nil, nil }

func TestDatabasesEndpoint(t *testing.T) {
	manager, _, _ := testManager(t, false)
	manager.provider = catalogStub{}
	app := application{connections: manager, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/v1/databases", nil))
	if recorder.Code != 200 || !strings.Contains(recorder.Body.String(), `"SALES"`) {
		t.Fatalf("%d %s", recorder.Code, recorder.Body.String())
	}

	// The demo provider exposes one database, and only that one.
	demoApp := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	listed := httptest.NewRecorder()
	demoApp.routes().ServeHTTP(listed, httptest.NewRequest(http.MethodGet, "/api/v1/databases", nil))
	if listed.Code != 200 || !strings.Contains(listed.Body.String(), `"DEMO"`) {
		t.Fatalf("demo databases = %d %s", listed.Code, listed.Body.String())
	}
	tables := httptest.NewRecorder()
	demoApp.routes().ServeHTTP(tables, httptest.NewRequest(http.MethodGet, "/api/v1/sources?database=DEMO", nil))
	if tables.Code != 200 || !strings.Contains(tables.Body.String(), "RESTAURANT_PERFORMANCE") {
		t.Fatalf("demo tables = %d %s", tables.Code, tables.Body.String())
	}
	other := httptest.NewRecorder()
	demoApp.routes().ServeHTTP(other, httptest.NewRequest(http.MethodGet, "/api/v1/sources?database=OTHER", nil))
	if other.Code == 200 {
		t.Fatal("the demo must not list tables for other databases")
	}
}

func TestConnectionProfileEndpoint(t *testing.T) {
	manager, _, _ := testManager(t, false)
	if err := manager.profiles.Save(connectionRequest{Name: "prod", Account: "org-acct", User: "ada", AuthMethod: "password", Password: "pw", Database: "D"}); err != nil {
		t.Fatal(err)
	}
	app := application{connections: manager, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := app.routes()

	get := httptest.NewRecorder()
	handler.ServeHTTP(get, httptest.NewRequest(http.MethodGet, "/api/v1/connection/profiles/prod", nil))
	if get.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET = %d", get.Code)
	}
	unknown := httptest.NewRecorder()
	handler.ServeHTTP(unknown, httptest.NewRequest(http.MethodDelete, "/api/v1/connection/profiles/nope", nil))
	if unknown.Code != http.StatusBadRequest {
		t.Fatalf("unknown DELETE = %d", unknown.Code)
	}
	deleted := httptest.NewRecorder()
	handler.ServeHTTP(deleted, httptest.NewRequest(http.MethodDelete, "/api/v1/connection/profiles/prod", nil))
	var payload struct {
		Profiles []profileSummary `json:"profiles"`
	}
	if err := json.Unmarshal(deleted.Body.Bytes(), &payload); err != nil || deleted.Code != 200 || len(payload.Profiles) != 0 {
		t.Fatalf("DELETE = %d %s", deleted.Code, deleted.Body.String())
	}
}

type countStub struct{ demo.Provider }

func (countStub) RequestExactRowCount(context.Context, string) (model.ExactCountStatus, error) {
	return model.ExactCountStatus{State: model.ExactCountQueued}, nil
}

func (countStub) ExactRowCountStatus(_ context.Context, source string) (model.ExactCountStatus, error) {
	rows := int64(42)
	return model.ExactCountStatus{State: model.ExactCountReady, Rows: &rows, Message: source}, nil
}

func TestCountStatusEndpoint(t *testing.T) {
	app := application{provider: countStub{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/v1/counts?source=S", nil))
	if recorder.Code != 200 || !strings.Contains(recorder.Body.String(), `"rows":42`) {
		t.Fatalf("%d %s", recorder.Code, recorder.Body.String())
	}
	queued := httptest.NewRecorder()
	app.routes().ServeHTTP(queued, httptest.NewRequest(http.MethodPost, "/api/v1/counts?source=S", nil))
	if queued.Code != http.StatusAccepted {
		t.Fatalf("queued POST = %d", queued.Code)
	}
}

type freshCatalogStub struct {
	demo.Provider
	fresh *[]bool
}

func (freshCatalogStub) Databases(context.Context) ([]string, error) { return []string{"SALES"}, nil }

func (stub freshCatalogStub) SourcesIn(ctx context.Context, _ string) ([]model.DataSource, error) {
	*stub.fresh = append(*stub.fresh, model.FreshCatalog(ctx))
	return nil, nil
}

func TestSourcesEndpointPassesRefreshToTheCatalog(t *testing.T) {
	var fresh []bool
	app := application{provider: freshCatalogStub{fresh: &fresh}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	for _, target := range []string{"/api/v1/sources?database=SALES", "/api/v1/sources?database=SALES&refresh=1"} {
		recorder := httptest.NewRecorder()
		app.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, target, nil))
		if recorder.Code != 200 {
			t.Fatalf("%s: %d %s", target, recorder.Code, recorder.Body.String())
		}
	}
	if len(fresh) != 2 || fresh[0] || !fresh[1] {
		t.Fatalf("only the refresh request should ask for a fresh list: %v", fresh)
	}
}

type choicesStub struct{ demo.Provider }

func (choicesStub) ConnectionChoices(context.Context) (model.ConnectionChoices, error) {
	return model.ConnectionChoices{Warehouses: []string{"WH"}, Roles: []string{"ANALYST"}}, nil
}

func TestConnectionChoicesEndpointListsForLocalConnectionsOnly(t *testing.T) {
	manager, _, _ := testManager(t, false)
	manager.provider = choicesStub{}
	app := application{connections: manager, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	local := httptest.NewRecorder()
	app.routes().ServeHTTP(local, httptest.NewRequest(http.MethodGet, "/api/v1/connection-choices", nil))
	if local.Code != 200 || !strings.Contains(local.Body.String(), `"WH"`) || !strings.Contains(local.Body.String(), `"ANALYST"`) {
		t.Fatalf("local: %d %s", local.Code, local.Body.String())
	}
	hostedManager, _, _ := testManager(t, true)
	hostedManager.provider = choicesStub{}
	hosted := application{connections: hostedManager, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	managed := httptest.NewRecorder()
	hosted.routes().ServeHTTP(managed, httptest.NewRequest(http.MethodGet, "/api/v1/connection-choices", nil))
	if managed.Code != 200 || strings.Contains(managed.Body.String(), "WH") || strings.Contains(managed.Body.String(), "ANALYST") {
		t.Fatalf("a hosted deployment must not list names: %d %s", managed.Code, managed.Body.String())
	}
}

type failingSampleStub struct{ demo.Provider }

func (failingSampleStub) SourceSample(context.Context, string) (map[string]string, error) {
	return nil, errors.New("Snowflake said no")
}

func TestSourceSampleEndpointGivesValuesAndNeverFailsThePicker(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	manager, _, _ := testManager(t, false)
	manager.provider = demo.Provider{}
	app := application{connections: manager, logger: logger}
	ok := httptest.NewRecorder()
	app.routes().ServeHTTP(ok, httptest.NewRequest(http.MethodGet, "/api/v1/source-sample?source=DEMO.PUBLIC.RESTAURANT_PERFORMANCE", nil))
	if ok.Code != 200 || !strings.Contains(ok.Body.String(), `"samples":{"`) || strings.Contains(ok.Body.String(), `"samples":{}`) {
		t.Fatalf("demo sample: %d %s", ok.Code, ok.Body.String())
	}
	manager.provider = failingSampleStub{}
	failed := httptest.NewRecorder()
	app.routes().ServeHTTP(failed, httptest.NewRequest(http.MethodGet, "/api/v1/source-sample?source=x", nil))
	if failed.Code != 200 || !strings.Contains(failed.Body.String(), `"samples":{}`) || strings.Contains(failed.Body.String(), "said no") {
		t.Fatalf("a failed sample must be an empty, quiet answer: %d %s", failed.Code, failed.Body.String())
	}
}
