package snowflake

import (
	"context"
	"database/sql/driver"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func infoProvider(t *testing.T, kind string, extra ...fakesql.Response) (*Provider, *fakesql.Database) {
	t.Helper()
	changed := time.Date(2026, 12, 1, 8, 30, 0, 0, time.UTC)
	responses := append([]fakesql.Response{
		{Match: "SELECT LAST_ALTERED FROM", Columns: []string{"LAST_ALTERED"}, Rows: [][]driver.Value{{changed}}},
		{Match: "TABLE_TYPE, ROW_COUNT", Columns: []string{"TABLE_CATALOG", "TABLE_SCHEMA", "TABLE_NAME", "TABLE_TYPE", "ROW_COUNT", "LAST_ALTERED"}, Rows: [][]driver.Value{{"SALES", "PUBLIC", "ORDERS", kind, nil, nil}}},
	}, extra...)
	db, fake := fakesql.New(t, responses...)
	meta := model.DataSource{Identifier: `"SALES"."PUBLIC"."ORDERS"`, Database: "SALES", Schema: "PUBLIC", Table: "ORDERS", Type: kind}
	provider := &Provider{db: db, database: "SALES", warehouse: "WH", sourceMetadata: meta, source: meta.Identifier, columns: []snowflakeColumn{{name: "A"}}}
	return provider, fake
}

func TestSourceInfoForATableHasChangeTimeAndWarehouseCost(t *testing.T) {
	provider, fake := infoProvider(t, "BASE TABLE", fakesql.Response{Match: "SHOW WAREHOUSES", Columns: []string{"name", "state", "size"}, Rows: [][]driver.Value{{"WH_OTHER", "STARTED", "Large"}, {"WH", "STARTED", "Medium"}}})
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
	before := len(fake.Calls)
	if _, err := provider.SourceInfo(context.Background(), `"SALES"."PUBLIC"."ORDERS"`); err != nil || len(fake.Calls) != before {
		t.Errorf("a repeat should come from the cache: %v", err)
	}
}

func TestSourceInfoForAViewHasNoChangeTime(t *testing.T) {
	provider, _ := infoProvider(t, "VIEW", fakesql.Response{Match: "SHOW WAREHOUSES", Columns: []string{"name", "size"}, Rows: [][]driver.Value{{"WH", "X-Small"}}})
	info, err := provider.SourceInfo(context.Background(), `"SALES"."PUBLIC"."ORDERS"`)
	if err != nil || info.LastChangedAt != nil || info.CreditsPerHour != 1 {
		t.Errorf("%+v %v", info, err)
	}
}

func TestSourceInfoWithoutWarehouseVisibilityStillAnswers(t *testing.T) {
	provider, _ := infoProvider(t, "BASE TABLE", fakesql.Response{Match: "SHOW WAREHOUSES", Err: context.DeadlineExceeded})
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
