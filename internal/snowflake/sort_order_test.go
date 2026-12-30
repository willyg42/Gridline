package snowflake

import (
	"fmt"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestCustomOrderSQLBindsValuesAndKeepsUnlistedLast(t *testing.T) {
	sql, args := customOrderSQL(`"BAND"`, []string{"Low", "Mid", "High'); DROP TABLE x;--"}, false)
	if want := `CASE LOWER(TRIM(TO_VARCHAR("BAND"))) WHEN ? THEN 0 WHEN ? THEN 1 WHEN ? THEN 2 ELSE 3 END`; sql != want {
		t.Fatalf("got %s", sql)
	}
	if len(args) != 3 || args[0] != "low" || strings.Contains(sql, "DROP") {
		t.Fatalf("args %v", args)
	}
	descending, _ := customOrderSQL("X", []string{"a", "b"}, true)
	if want := "CASE LOWER(TRIM(TO_VARCHAR(X))) WHEN ? THEN 1 WHEN ? THEN 0 ELSE 2 END"; descending != want {
		t.Fatalf("descending: %s", descending)
	}
	if reversed := reverseOrderTerm(sql + " ASC NULLS LAST"); !strings.HasSuffix(reversed, " DESC NULLS FIRST") {
		t.Fatalf("reversed: %s", reversed)
	}
}

// The values of an order are bound where its CASE stands: after the filters'
// values, before the page's limit and offset, and in the same place when a
// deep page is read from the other end.
func TestOffsetPlanOrdersByTheCustomOrderThenTheColumn(t *testing.T) {
	column := func(name, kind string) snowflakeColumn {
		return snowflakeColumn{name: name, databaseType: "TEXT", ui: model.Column{Key: name, Label: name, Type: kind, Sortable: true}}
	}
	key := column("ID", "text")
	provider := &Provider{source: "T", columns: []snowflakeColumn{key, column("BAND", "text")}, cursorColumns: []snowflakeColumn{key}}
	plan, err := provider.buildOffsetQueryPlan(model.QuerySpec{
		Limit: 25, Sort: "BAND", Direction: "desc", Columns: []string{"ID"},
		SortOrders: []model.ValueOrder{{Column: "band", Values: []string{"Low", "High"}}},
		Filters:    []model.Filter{{Column: "ID", Operator: "equals", Value: "7"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	order := `CASE LOWER(TRIM(TO_VARCHAR("BAND"))) WHEN ? THEN 1 WHEN ? THEN 0 ELSE 2 END ASC NULLS LAST, "BAND" DESC NULLS LAST, "ID" DESC`
	if !strings.Contains(plan.SQL, "ORDER BY "+order) {
		t.Fatalf("SQL:\n%s", plan.SQL)
	}
	got := plan.Args[len(plan.Args)-5:]
	if fmt.Sprint(got) != "[7 low high 26 0]" || strings.Count(plan.SQL, "?") != len(plan.Args) {
		t.Fatalf("args %v for %d marks", plan.Args, strings.Count(plan.SQL, "?"))
	}
	if strings.Contains(plan.countSQL, "CASE") || strings.Count(plan.countSQL, "?") != len(plan.whereArgs) {
		t.Fatalf("count: %s %v", plan.countSQL, plan.whereArgs)
	}
	staged, stagedArgs := stagedQuery(plan, 10, true)
	if strings.Count(staged, "?") != len(stagedArgs) {
		t.Fatalf("staged: %d marks, args %v", strings.Count(staged, "?"), stagedArgs)
	}
}
