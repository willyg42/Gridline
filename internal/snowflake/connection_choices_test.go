package snowflake

import (
	"context"
	"database/sql/driver"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
)

func TestConnectionChoicesListsWarehousesAndRolesSorted(t *testing.T) {
	db, _ := fakesql.New(t,
		fakesql.Response{Match: "CURRENT_AVAILABLE_ROLES", Columns: []string{"R"}, Rows: [][]driver.Value{{`["SYSADMIN","ANALYST"]`}}},
		fakesql.Response{Match: "SHOW TERSE WAREHOUSES", Columns: []string{"name", "state"}, Rows: [][]driver.Value{{"ZED_WH", "STARTED"}, {"COMPUTE_WH", "SUSPENDED"}}},
	)
	choices, err := (&Provider{db: db}).ConnectionChoices(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(choices.Roles) != 2 || choices.Roles[0] != "ANALYST" || len(choices.Warehouses) != 2 || choices.Warehouses[0] != "COMPUTE_WH" {
		t.Fatalf("choices = %+v", choices)
	}
}

func TestConnectionChoicesAreEmptyWhenSnowflakeReportsNothing(t *testing.T) {
	db, _ := fakesql.New(t)
	choices, err := (&Provider{db: db}).ConnectionChoices(context.Background())
	if err != nil || choices.Roles == nil || choices.Warehouses == nil || len(choices.Roles)+len(choices.Warehouses) != 0 {
		t.Fatalf("a missing answer should leave empty lists the form can still use: %+v err = %v", choices, err)
	}
}
