package snowflake

import (
	"reflect"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func seekTestProvider() *Provider {
	region := snowflakeColumn{name: "Region", databaseType: "TEXT", ui: model.Column{Key: "Region", Label: "Region", Type: "text"}}
	orderID := snowflakeColumn{name: "OrderId", databaseType: "TEXT", ui: model.Column{Key: "OrderId", Label: "Order", Type: "text"}}
	sales := snowflakeColumn{name: "NetSales", databaseType: "NUMBER", ui: model.Column{Key: "NetSales", Label: "Sales", Type: "number"}}
	return &Provider{
		source:        `"DB"."S"."ORDERS"`,
		columns:       []snowflakeColumn{region, orderID, sales},
		cursorColumns: []snowflakeColumn{orderID},
		searchColumns: []snowflakeColumn{region},
	}
}

func TestBuildSeekQueryPlanOrdersByKeyAndBindsInSqlOrder(t *testing.T) {
	provider := seekTestProvider()
	plan, err := provider.buildSeekQueryPlan(model.QuerySpec{
		Columns: []string{"Region"}, Limit: 50, Search: "a_b",
		Filters: []model.Filter{{Column: "NetSales", Operator: "greater_than", Value: "10"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	// With no sort requested the first key column drives the order, ascending.
	if !strings.Contains(plan.SQL, `ORDER BY "OrderId" ASC NULLS LAST`) {
		t.Fatalf("unexpected ordering: %s", plan.SQL)
	}
	if !strings.HasPrefix(plan.SQL, `SELECT "Region", "OrderId"`+"\nFROM "+`"DB"."S"."ORDERS"`) {
		t.Fatalf("projection must be the selected columns plus the key: %s", plan.SQL)
	}
	if !strings.HasSuffix(plan.SQL, "\nLIMIT ?") {
		t.Fatalf("page must be bounded: %s", plan.SQL)
	}
	if got, want := strings.Count(plan.SQL, "?"), len(plan.Args); got != want {
		t.Fatalf("%d placeholders but %d args", got, want)
	}
	// Placeholder order: cursor predicate, search (check + one per column), filters, limit.
	last := plan.Args[len(plan.Args)-1]
	if last != 51 {
		t.Fatalf("limit must be requested plus one look-ahead row, got %#v", last)
	}
	if len(plan.QueryColumns) != 2 || plan.QueryColumns[1].name != "OrderId" {
		t.Fatalf("query columns = %#v", plan.QueryColumns)
	}
	var searchArgsSeen int
	for _, arg := range plan.Args {
		if arg == "a!_b" {
			searchArgsSeen++
		}
	}
	if searchArgsSeen != 2 {
		t.Fatalf("search value must be escaped and bound once per placeholder, args = %#v", plan.Args)
	}
}

func TestBuildSeekQueryPlanDescendingUsesLessThan(t *testing.T) {
	provider := seekTestProvider()
	plan, err := provider.buildSeekQueryPlan(model.QuerySpec{Columns: []string{"Region"}, Sort: "NetSales", Direction: "desc", Limit: 25})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.SQL, `ORDER BY "NetSales" DESC NULLS LAST, "OrderId" DESC`) {
		t.Fatalf("sort column must lead with the key as tie-breaker: %s", plan.SQL)
	}
	if plan.SortColumn.name != "NetSales" || len(plan.TieColumns) != 1 {
		t.Fatalf("sort=%v ties=%v", plan.SortColumn, plan.TieColumns)
	}
}

func TestBuildSeekQueryPlanRejectsBadRequests(t *testing.T) {
	provider := seekTestProvider()
	cases := map[string]model.QuerySpec{
		"unknown sort column": {Sort: "Nope", Limit: 25},
		"unknown column":      {Columns: []string{"Nope"}, Limit: 25},
		"bad cursor":          {Cursor: "!!!not-a-cursor", Limit: 25},
		"bad filter":          {Filters: []model.Filter{{Column: "Nope", Operator: "equals", Value: "x"}}, Limit: 25},
	}
	for name, spec := range cases {
		if _, err := provider.buildSeekQueryPlan(spec); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}

func TestSeekRowLayoutFindsRolesOnce(t *testing.T) {
	provider := seekTestProvider()
	plan, err := provider.buildSeekQueryPlan(model.QuerySpec{Columns: []string{"Region"}, Sort: "NetSales", Limit: 25})
	if err != nil {
		t.Fatal(err)
	}
	layout := newSeekRowLayout(plan, provider.cursorColumns)
	// Result columns: Region (selected), NetSales (sort), OrderId (key and tie-break).
	names := []string{}
	for _, column := range plan.QueryColumns {
		names = append(names, column.name)
	}
	if !reflect.DeepEqual(names, []string{"Region", "NetSales", "OrderId"}) {
		t.Fatalf("columns = %v", names)
	}
	if layout.selectedCount != 1 || layout.sortIndex != 1 {
		t.Fatalf("layout = %+v", layout)
	}
	if !reflect.DeepEqual(layout.keyPositions[2], []int{0}) || len(layout.keyPositions[0]) != 0 {
		t.Fatalf("key positions = %v", layout.keyPositions)
	}
	if !reflect.DeepEqual(layout.tiePositions[2], []int{0}) {
		t.Fatalf("tie positions = %v", layout.tiePositions)
	}
}

func TestReceivedQueryID(t *testing.T) {
	ids := make(chan string, 1)
	if got := receivedQueryID(ids); got != "unavailable" {
		t.Fatalf("empty channel = %q", got)
	}
	ids <- "01abc"
	if got := receivedQueryID(ids); got != "01abc" {
		t.Fatalf("got %q", got)
	}
	ids <- ""
	if got := receivedQueryID(ids); got != "unavailable" {
		t.Fatalf("blank id = %q", got)
	}
}

func TestPagesNameTheVerifiedKeyOnlyForTheTablesOwnRows(t *testing.T) {
	provider := seekTestProvider()
	if got := provider.uniqueKey(model.QuerySpec{}); len(got) != 1 || got[0] != "OrderId" {
		t.Fatalf("unique key = %v, want [OrderId]", got)
	}
	if got := provider.uniqueKey(model.QuerySpec{Unique: true}); got != nil {
		t.Fatalf("a unique-rows page's rows are combinations, got key %v", got)
	}
	provider.cursorColumns = nil
	if got := provider.uniqueKey(model.QuerySpec{}); got != nil {
		t.Fatalf("no verified key, got %v", got)
	}
}
