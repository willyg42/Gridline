package snowflake

import (
	"context"
	"database/sql/driver"
	"fmt"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func TestUniqueRowsGroupTheVisibleColumnsInSnowflake(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "GROUP BY ALL",
		Columns: []string{"REGION", "STATUS", "GRIDLINE_ROWS"},
		Rows:    [][]driver.Value{{"West", "Open", int64(9)}, {"East", "Open", int64(4)}},
	})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{
		Limit: 250, Unique: true, Columns: []string{"region", "status"}, Sort: model.UniqueRowsColumn, Direction: "desc",
		Filters: []model.Filter{
			{Column: "net_sales", Operator: "greater_than", Value: "100"},
			{Column: model.UniqueRowsColumn, Operator: "greater_than", Value: "1"},
		},
	}
	page, err := provider.Query(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Rows) != 2 || page.Columns[2].Label != "Rows" || page.Columns[2].Type != "number" || page.Columns[0].Key != "region" {
		t.Fatalf("page %+v", page)
	}
	call := fake.LastCall()
	for _, want := range []string{
		`FROM (SELECT "REGION", "STATUS", COUNT(*) AS "GRIDLINE_ROWS"` + "\nFROM \"DB\".\"PUBLIC\".\"SALES\"",
		"GROUP BY ALL)",
		`ORDER BY "GRIDLINE_ROWS" DESC NULLS LAST`,
	} {
		if !strings.Contains(call.Query, want) {
			t.Fatalf("missing %q in:\n%s", want, call.Query)
		}
	}
	inner, outer := strings.Index(call.Query, `"NET_SALES"`), strings.LastIndex(call.Query, `"GRIDLINE_ROWS" >`)
	if inner < 0 || outer < 0 || inner > strings.Index(call.Query, "GROUP BY ALL") || outer < strings.Index(call.Query, "GROUP BY ALL") {
		t.Fatalf("the sales filter applies to rows and the count filter to groups:\n%s", call.Query)
	}
	args := call.ArgValues()
	// The grouping's search and filter values bind first, then the groups' own.
	if len(args) != 6 || args[1] != "100" || args[3] != "1" || fmt.Sprint(args[4]) != "251" {
		t.Fatalf("args %#v", args)
	}
	if spec.Unique != true || len(spec.Filters) != 2 {
		t.Fatal("the caller's definition is left as it was")
	}
}

func TestFindReadsAUniqueRowsViewSortedByItsCount(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "COUNT_IF", Columns: []string{"ROWS", "MATCHING"}, Rows: [][]driver.Value{{int64(12), int64(2)}}},
		fakesql.Response{Match: "LIMIT", Columns: []string{"FIND"}, Rows: [][]driver.Value{{false}, {true}}},
	)
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Unique: true, Columns: []string{"region", "status"}, Sort: model.UniqueRowsColumn, Direction: "desc"}
	result, err := provider.FindNext(context.Background(), spec, model.FindRequest{Text: "West", Columns: []string{"REGION"}, Row: 1, Direction: "down"})
	if err != nil || !result.Found || result.Row != 3 {
		t.Fatalf("%+v %v", result, err)
	}
	if page := fake.LastCall(); !strings.Contains(page.Query, "GROUP BY ALL") || !strings.Contains(page.Query, `ORDER BY "GRIDLINE_ROWS" DESC`) {
		t.Fatalf("read onward from the grouped rows, in their order:\n%s", page.Query)
	}
}

func TestUniqueRowsPagesListTheTablesOwnColumns(t *testing.T) {
	db, _ := fakesql.New(t, fakesql.Response{Match: "GROUP BY ALL", Columns: []string{"REGION", "GRIDLINE_ROWS"}, Rows: [][]driver.Value{{"West", int64(9)}}})
	page, err := pivotTestProvider(db).Query(context.Background(), model.QuerySpec{Limit: 250, Unique: true, Columns: []string{"region"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.AvailableColumns) != 3 || page.AvailableColumns[2].Key != "net_sales" {
		t.Fatalf("available %+v", page.AvailableColumns)
	}
}
