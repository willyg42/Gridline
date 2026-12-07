package server

import (
	"context"
	"errors"
	"github.com/willyg42/gridline/internal/demo"
	"net/http"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func src(database, schema, table, kind string) model.DataSource {
	return model.DataSource{Identifier: `"` + database + `"."` + schema + `"."` + table + `"`, Database: database, Schema: schema, Table: table, Type: kind}
}

func names(sources []model.DataSource) string {
	out := make([]string, len(sources))
	for index, source := range sources {
		out[index] = source.Table
	}
	return strings.Join(out, ",")
}

func TestRankSourcesPutsExactThenPrefixThenContains(t *testing.T) {
	sources := []model.DataSource{
		src("SALES", "PUBLIC", "ARCHIVED_ORDERS_2020", "TABLE"),
		src("SALES", "PUBLIC", "ORDERS_DAILY", "VIEW"),
		src("SALES", "ORDERS", "CUSTOMERS", "TABLE"),
		src("SALES", "PUBLIC", "ORDERS", "TABLE"),
		src("HR", "PUBLIC", "PEOPLE", "TABLE"),
	}
	if got := names(rankSources(sources, "orders", 10)); got != "ORDERS,ORDERS_DAILY,ARCHIVED_ORDERS_2020,CUSTOMERS" {
		t.Errorf("ranking = %s", got)
	}
}

func TestRankSourcesNeedsEveryWordAndIgnoresCase(t *testing.T) {
	sources := []model.DataSource{src("SALES", "PUBLIC", "ORDERS", "TABLE"), src("SALES", "ARCHIVE", "ORDERS", "TABLE"), src("HR", "PUBLIC", "ORDERS", "TABLE")}
	got := rankSources(sources, "  sales   archive ", 10)
	if len(got) != 1 || got[0].Schema != "ARCHIVE" {
		t.Errorf("both words must match somewhere in the full name: %+v", got)
	}
	if len(rankSources(sources, "nothing", 10)) != 0 || len(rankSources(sources, "   ", 10)) != 0 {
		t.Error("no match, or a blank query, returns nothing")
	}
}

func TestRankSourcesRespectsTheLimitAndBreaksTiesByLength(t *testing.T) {
	sources := []model.DataSource{src("D", "S", "ORDER_ITEMS", "TABLE"), src("D", "S", "ORDER_X", "TABLE"), src("D", "S", "ORDER_LINES_ARCHIVE", "TABLE")}
	if got := names(rankSources(sources, "order", 2)); got != "ORDER_X,ORDER_ITEMS" {
		t.Errorf("got %s", got)
	}
}

type catalogFake struct {
	demo.Provider
	databases []string
	sources   map[string][]model.DataSource
	failing   map[string]bool
}

func (fake catalogFake) Databases(context.Context) ([]string, error) { return fake.databases, nil }

func (fake catalogFake) SourcesIn(_ context.Context, database string) ([]model.DataSource, error) {
	if fake.failing[database] {
		return nil, errors.New("insufficient privileges")
	}
	return fake.sources[database], nil
}

func TestSourceSearchSpansDatabasesAndSkipsOnesItCannotList(t *testing.T) {
	app := identityApp()
	app.provider = catalogFake{
		databases: []string{"HR", "LOCKED", "SALES"},
		sources:   map[string][]model.DataSource{"SALES": {src("SALES", "PUBLIC", "ORDERS", "TABLE")}, "HR": {src("HR", "PUBLIC", "ORDERS_HISTORY", "VIEW")}},
		failing:   map[string]bool{"LOCKED": true},
	}
	recorder := do(app.routes(), "ana", http.MethodGet, "/api/v1/source-search?q=orders", "")
	body := recorder.Body.String()
	if recorder.Code != http.StatusOK || !strings.Contains(body, `"ORDERS"`) || !strings.Contains(body, `"ORDERS_HISTORY"`) {
		t.Fatalf("%d %s", recorder.Code, body)
	}
	if !strings.Contains(body, `"databases":2`) || !strings.Contains(body, `"totalDatabases":3`) {
		t.Errorf("it should report that it searched 2 of 3 databases: %s", body)
	}
}

func TestSourceSearchOnTheDemoAndItsInputRules(t *testing.T) {
	handler := identityApp().routes()
	ok := do(handler, "ana", http.MethodGet, "/api/v1/source-search?q=restaurant", "")
	if ok.Code != http.StatusOK || !strings.Contains(ok.Body.String(), "RESTAURANT_PERFORMANCE") {
		t.Errorf("%d %s", ok.Code, ok.Body.String())
	}
	if short := do(handler, "ana", http.MethodGet, "/api/v1/source-search?q=a", ""); short.Code != http.StatusBadRequest {
		t.Errorf("one character is too short: %d", short.Code)
	}
	none := do(handler, "ana", http.MethodGet, "/api/v1/source-search?q=zzzz", "")
	if none.Code != http.StatusOK || !strings.Contains(none.Body.String(), `"sources":[]`) {
		t.Errorf("no match should be an empty list, not null: %s", none.Body.String())
	}
}
