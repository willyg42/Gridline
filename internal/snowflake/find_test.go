package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func TestFindNextReadsWhetherRowsMatchInPageOrder(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "COUNT_IF", Columns: []string{"ROWS", "MATCHING"}, Rows: [][]driver.Value{{int64(1000), int64(4)}}},
		// Rows 251 onward: no, no, yes.
		fakesql.Response{Match: "LIMIT", Columns: []string{"FIND"}, Rows: [][]driver.Value{{false}, {nil}, {true}}},
	)
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Sort: "net_sales", Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}}
	result, err := provider.FindNext(context.Background(), spec, model.FindRequest{Text: "Late", Columns: []string{"REGION", "STATUS"}, Row: 250, Direction: "down"})
	if err != nil {
		t.Fatal(err)
	}
	if result.Row != 253 || !result.Found {
		t.Fatalf("result = %+v", result)
	}
	count := fake.Calls[0]
	for _, expected := range []string{`LOWER(TO_VARCHAR("REGION"))`, `LOWER(TO_VARCHAR("STATUS"))`, "COUNT_IF(COALESCE("} {
		if !strings.Contains(count.Query, expected) {
			t.Fatalf("count query missing %q:\n%s", expected, count.Query)
		}
	}
	if strings.Contains(count.Query, "ORDER BY") || strings.Contains(count.Query, "Late") {
		t.Fatalf("the count is unordered and the text is bound, not written in:\n%s", count.Query)
	}
	page := fake.LastCall()
	if !strings.Contains(page.Query, `ORDER BY "NET_SALES" ASC NULLS LAST`) {
		t.Fatalf("read in the pages' order:\n%s", page.Query)
	}
	if args := page.ArgValues(); args[len(args)-1] != int64(250) {
		t.Fatalf("read after the starting row: %#v", args)
	}
}

func TestFindNextStopsAtOneCountWhenNothingMatches(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{Match: "COUNT_IF", Columns: []string{"ROWS", "MATCHING"}, Rows: [][]driver.Value{{int64(5_000_000), int64(0)}}})
	provider := pivotTestProvider(db)
	result, err := provider.FindNext(context.Background(), model.QuerySpec{Limit: 250}, model.FindRequest{Text: "zzz", Columns: []string{"REGION"}, Row: 250, Direction: "down"})
	if err != nil {
		t.Fatal(err)
	}
	if result.Found || !result.Exact || len(fake.Calls) != 1 {
		t.Fatalf("result = %+v after %d calls", result, len(fake.Calls))
	}
}
