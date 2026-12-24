package snowflake

import (
	"context"
	"database/sql/driver"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
)

// The user and role are asked for once: they hold for the connection's life.
func TestWarehouseIdentityIsReadOnceFromSnowflake(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{Match: "CURRENT_USER(), CURRENT_ROLE()", Columns: []string{"U", "R"}, Rows: [][]driver.Value{{"ANA", "SALES_ANALYST"}}})
	provider := &Provider{db: db}
	for range 2 {
		identity, err := provider.WarehouseIdentity(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		if identity.User != "ANA" || identity.Role != "SALES_ANALYST" {
			t.Fatalf("identity = %+v", identity)
		}
	}
	if fake.CallCount() != 1 {
		t.Fatalf("asked %d times, want once", fake.CallCount())
	}
}
