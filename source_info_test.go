package main

import (
	"context"
	"database/sql/driver"
	"net/http"
	"strings"
	"testing"
	"time"
)

func infoProvider(t *testing.T, kind string, extra ...fakeResponse) (*SnowflakeProvider, *fakeDatabase) {
	t.Helper()
	changed := time.Date(2026, 12, 1, 8, 30, 0, 0, time.UTC)
	responses := append([]fakeResponse{
		{match: "LAST_ALTERED", columns: []string{"LAST_ALTERED"}, rows: [][]driver.Value{{changed}}},
		{match: "INFORMATION_SCHEMA.TABLES", columns: []string{"TABLE_CATALOG", "TABLE_SCHEMA", "TABLE_NAME", "TABLE_TYPE"}, rows: [][]driver.Value{{"SALES", "PUBLIC", "ORDERS", kind}}},
	}, extra...)
	db, fake := newFakeDatabase(t, responses...)
	meta := DataSource{Identifier: `"SALES"."PUBLIC"."ORDERS"`, Database: "SALES", Schema: "PUBLIC", Table: "ORDERS", Type: kind}
	provider := &SnowflakeProvider{db: db, database: "SALES", warehouse: "WH", sourceMetadata: meta, source: meta.Identifier, columns: []snowflakeColumn{{name: "A"}}}
	return provider, fake
}

func TestSourceInfoForATableHasChangeTimeAndWarehouseCost(t *testing.T) {
	provider, fake := infoProvider(t, "BASE TABLE", fakeResponse{match: "SHOW WAREHOUSES", columns: []string{"name", "state", "size"}, rows: [][]driver.Value{{"WH_OTHER", "STARTED", "Large"}, {"WH", "STARTED", "Medium"}}})
	info, err := provider.SourceInfo(context.Background(), `"SALES"."PUBLIC"."ORDERS"`)
	if err != nil {
		t.Fatal(err)
	}
	if info.LastChangedAt == nil || !info.LastChangedAt.Equal(time.Date(2026, 12, 1, 8, 30, 0, 0, time.UTC)) {
		t.Errorf("last changed: %v", info.LastChangedAt)
	}
	if info.WarehouseSize != "Medium" || info.CreditsPerHour != 4 || info.Warehouse != "WH" {
		t.Errorf("warehouse: %+v", info)
	}
	before := len(fake.calls)
	if _, err := provider.SourceInfo(context.Background(), `"SALES"."PUBLIC"."ORDERS"`); err != nil || len(fake.calls) != before {
		t.Errorf("a repeat should come from the cache: %v", err)
	}
}

func TestSourceInfoForAViewHasNoChangeTime(t *testing.T) {
	provider, _ := infoProvider(t, "VIEW", fakeResponse{match: "SHOW WAREHOUSES", columns: []string{"name", "size"}, rows: [][]driver.Value{{"WH", "X-Small"}}})
	info, err := provider.SourceInfo(context.Background(), `"SALES"."PUBLIC"."ORDERS"`)
	if err != nil || info.LastChangedAt != nil || info.CreditsPerHour != 1 {
		t.Errorf("%+v %v", info, err)
	}
}

func TestSourceInfoWithoutWarehouseVisibilityStillAnswers(t *testing.T) {
	provider, _ := infoProvider(t, "BASE TABLE", fakeResponse{match: "SHOW WAREHOUSES", err: context.DeadlineExceeded})
	info, err := provider.SourceInfo(context.Background(), `"SALES"."PUBLIC"."ORDERS"`)
	if err != nil || info.WarehouseSize != "" || info.CreditsPerHour != 0 || info.Warehouse != "WH" {
		t.Errorf("a role that cannot see the size must still get freshness: %+v %v", info, err)
	}
}

func TestCreditsPerHourBySize(t *testing.T) {
	for size, want := range map[string]float64{"X-Small": 1, "small": 2, " Medium ": 4, "2X-Large": 32, "Weird": 0} {
		if got := creditsPerHourFor(size); got != want {
			t.Errorf("%q: %v want %v", size, got, want)
		}
	}
}

func TestSourceInfoEndpointOnDemoData(t *testing.T) {
	recorder := do(identityApp().routes(), "ana", http.MethodGet, "/api/v1/source-info?source="+demoSource, "")
	body := recorder.Body.String()
	if recorder.Code != http.StatusOK || !strings.Contains(body, `"sample":true`) || !strings.Contains(body, `"creditsPerHour":1`) {
		t.Errorf("%d %s", recorder.Code, body)
	}
	if bad := do(identityApp().routes(), "ana", http.MethodGet, "/api/v1/source-info?source=nope", ""); bad.Code == http.StatusOK {
		t.Error("an unknown source must be refused")
	}
}
