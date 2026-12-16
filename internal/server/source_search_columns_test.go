package server

import (
	"reflect"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestRankByColumnsFindsTablesByTheirColumns(t *testing.T) {
	sources := []model.DataSource{
		{Identifier: "D.S.ORDERS", Database: "D", Schema: "S", Table: "ORDERS"},
		{Identifier: "D.S.CUSTOMERS", Database: "D", Schema: "S", Table: "CUSTOMERS"},
		{Identifier: "D.S.REGION_MAP", Database: "D", Schema: "S", Table: "REGION_MAP"},
		{Identifier: "D.S.LOGS", Database: "D", Schema: "S", Table: "LOGS"},
	}
	columns := map[string][]string{
		"D.S.ORDERS":     {"ORDER_ID", "REGION", "SUB_REGION", "NET_SALES"},
		"D.S.CUSTOMERS":  {"CUSTOMER_ID", "REGION_CODE"},
		"D.S.REGION_MAP": {"REGION", "NAME"},
		"D.S.LOGS":       {"MESSAGE"},
	}
	got := rankByColumns(sources, columns, "region", map[string]bool{"D.S.REGION_MAP": true}, 10)
	if len(got) != 2 || got[0].Identifier != "D.S.ORDERS" || got[1].Identifier != "D.S.CUSTOMERS" {
		t.Fatalf("tables found by name are skipped and the rest listed shortest name first: %+v", got)
	}
	if !reflect.DeepEqual(got[0].MatchedColumns, []string{"REGION", "SUB_REGION"}) || !reflect.DeepEqual(got[1].MatchedColumns, []string{"REGION_CODE"}) {
		t.Fatalf("matching columns should be listed in table order: %+v %+v", got[0].MatchedColumns, got[1].MatchedColumns)
	}
	// Every word must match: a word in the table path plus one in a column works, a stray word does not.
	if got := rankByColumns(sources, columns, "orders net", nil, 10); len(got) != 1 || got[0].Identifier != "D.S.ORDERS" {
		t.Fatalf("path word plus column word: %+v", got)
	}
	if got := rankByColumns(sources, columns, "region zzz", nil, 10); len(got) != 0 {
		t.Fatalf("an unmatched word excludes the table: %+v", got)
	}
	// A name-only match (no column involved) is the ordinary ranking's job.
	if got := rankByColumns(sources, columns, "logs", nil, 10); len(got) != 0 {
		t.Fatalf("found by name only: %+v", got)
	}
}
