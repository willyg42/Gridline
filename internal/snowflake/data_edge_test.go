package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func TestDataEdgeSettlesAColumnWithoutBlanksFromOneCount(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match: "COUNT_IF", Columns: []string{"ROWS", "BLANKS"}, Rows: [][]driver.Value{{int64(5_000_000), int64(0)}},
	})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 100, Sort: "net_sales", Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "Central"}}}
	result, err := provider.DataEdge(context.Background(), spec, model.DataEdgeRequest{Column: "status", Row: 40, Direction: "down"})
	if err != nil {
		t.Fatal(err)
	}
	if result.Row != 5_000_000 || !result.Exact || result.Rows != 5_000_000 {
		t.Fatalf("result = %+v", result)
	}
	calls := fake.Calls
	if len(calls) != 1 {
		t.Fatalf("one count and nothing else: %d calls", len(calls))
	}
	query := calls[0].Query
	for _, expected := range []string{`COUNT_IF(COALESCE(TO_VARCHAR("STATUS"), '') = '')`, `FROM "DB"."PUBLIC"."SALES"`} {
		if !strings.Contains(query, expected) {
			t.Fatalf("count query missing %q:\n%s", expected, query)
		}
	}
	if strings.Contains(query, "ORDER BY") {
		t.Fatalf("the count needs no ordering:\n%s", query)
	}
	// The search argument is bound first, empty when nothing is searched.
	if args := calls[0].ArgValues(); len(args) != 2 || args[1] != "Central" {
		t.Fatalf("the filter is bound: %#v", args)
	}
}

func TestDataEdgeReadsTheColumnInPageOrderWhenItHasBlanks(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "COUNT_IF", Columns: []string{"ROWS", "BLANKS"}, Rows: [][]driver.Value{{int64(1000), int64(3)}}},
		// Rows 300 onward: filled, filled, blank, ...
		fakesql.Response{Match: "LIMIT", Columns: []string{"STATUS"}, Rows: [][]driver.Value{{"Open"}, {"Open"}, {nil}, {"Late"}}},
	)
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 100, Sort: "net_sales", Direction: "desc"}
	result, err := provider.DataEdge(context.Background(), spec, model.DataEdgeRequest{Column: "status", Row: 300, Direction: "down"})
	if err != nil {
		t.Fatal(err)
	}
	if result.Row != 301 || !result.Exact {
		t.Fatalf("result = %+v", result)
	}
	page := fake.LastCall()
	if !strings.Contains(page.Query, `ORDER BY "NET_SALES" DESC NULLS LAST`) || !strings.Contains(page.Query, `SELECT "STATUS"`) {
		t.Fatalf("the column is read alone, in the pages' order:\n%s", page.Query)
	}
	args := page.ArgValues()
	if len(args) < 2 || args[len(args)-1] != int64(299) {
		t.Fatalf("read from the current row: %#v", args)
	}
}

func TestDataEdgeRefusesASearchWhereSearchIsOff(t *testing.T) {
	provider := pivotTestProvider(nil)
	_, err := provider.DataEdge(context.Background(), model.QuerySpec{Limit: 100, Search: "late"}, model.DataEdgeRequest{Column: "status", Row: 1, Direction: "down"})
	if err != model.ErrSearchDisabled {
		t.Fatalf("err = %v", err)
	}
}
