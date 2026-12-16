package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
)

func TestColumnNamesInGroupsColumnsByTableAndCaches(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match: "INFORMATION_SCHEMA.COLUMNS", Columns: []string{"TABLE_CATALOG", "TABLE_SCHEMA", "TABLE_NAME", "COLUMN_NAME"},
		Rows: [][]driver.Value{{"SALES", "PUBLIC", "ORDERS", "ORDER_ID"}, {"SALES", "PUBLIC", "ORDERS", "REGION"}, {"SALES", "PUBLIC", "ITEMS", "SKU"}},
	})
	provider := &Provider{db: db}
	names, err := provider.ColumnNamesIn(context.Background(), "SALES")
	if err != nil || len(names) != 2 || len(names[`"SALES"."PUBLIC"."ORDERS"`]) != 2 || names[`"SALES"."PUBLIC"."ORDERS"`][1] != "REGION" {
		t.Fatalf("names = %+v err = %v", names, err)
	}
	if _, err := provider.ColumnNamesIn(context.Background(), "SALES"); err != nil || fake.CallCount() != 1 {
		t.Fatalf("the list must be cached, queries = %d err = %v", fake.CallCount(), err)
	}
	if !strings.Contains(fake.LastCall().Query, `"SALES".INFORMATION_SCHEMA.COLUMNS`) || !strings.Contains(fake.LastCall().Query, "LIMIT 50000") {
		t.Fatalf("query = %s", fake.LastCall().Query)
	}
}

func TestColumnNamesInStaysWithinTheConnectionsDatabase(t *testing.T) {
	provider := &Provider{database: "SALES"}
	if _, err := provider.ColumnNamesIn(context.Background(), "OTHER"); err == nil {
		t.Fatal("a database outside the connection's scope must be refused")
	}
}
