package snowflake

import (
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestOffsetPagesEndInAStableOrder(t *testing.T) {
	filter := []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}
	for _, test := range []struct {
		name  string
		keyed bool
		spec  model.QuerySpec
		want  string // the end of the query before LIMIT; empty means unchanged
	}{
		{name: "plain browsing is not ordered", spec: model.QuerySpec{}},
		{name: "a sort ties broken by every column", spec: model.QuerySpec{Sort: "region"}, want: `"REGION" ASC NULLS LAST, HASH(`},
		{name: "a filter is ordered", spec: model.QuerySpec{Filters: filter}, want: "\nORDER BY HASH("},
		{name: "a keyed sort already ends with the key", keyed: true, spec: model.QuerySpec{Sort: "region"}},
		{name: "a keyed filter is ordered by the key", keyed: true, spec: model.QuerySpec{Filters: filter}, want: "\nORDER BY \"REGION\""},
	} {
		provider := pivotTestProvider(nil)
		if test.keyed {
			provider.cursorColumns = []snowflakeColumn{provider.columns[0]}
		}
		test.spec.Limit = 100
		plan, err := provider.buildOffsetQueryPlan(test.spec)
		if err != nil {
			t.Fatalf("%s: %v", test.name, err)
		}
		query := provider.stablePageSQL(plan.SQL, test.spec)
		if test.want == "" {
			if query != plan.SQL {
				t.Errorf("%s: %s", test.name, query)
			}
			continue
		}
		if !strings.Contains(query, test.want) || !strings.HasSuffix(query, "\nLIMIT ? OFFSET ?") {
			t.Errorf("%s: %s", test.name, query)
		}
		if strings.Count(query, "?") != len(plan.Args) {
			t.Errorf("%s: placeholders and arguments differ: %s", test.name, query)
		}
		if !test.keyed {
			for _, column := range provider.columns {
				if !strings.Contains(query[strings.Index(query, "HASH("):], quoteSnowflakeIdentifier(column.name)) {
					t.Errorf("%s: %s is missing from the tie-breaker", test.name, column.name)
				}
			}
		}
	}
}

func TestOffsetPlanOrdersByEveryKeyThenTheRowKey(t *testing.T) {
	provider := pivotTestProvider(nil)
	provider.cursorColumns = []snowflakeColumn{provider.columns[0]}
	spec := model.QuerySpec{Limit: 100, Sort: "region", Direction: "asc", ThenBy: []model.SortKey{{Column: "net_sales", Direction: "desc"}}}
	plan, err := provider.buildOffsetQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	want := `ORDER BY "REGION" ASC NULLS LAST, "NET_SALES" DESC NULLS LAST`
	if !strings.Contains(plan.SQL, want) {
		t.Fatalf("expected %q in %s", want, plan.SQL)
	}
	spec.ThenBy = []model.SortKey{{Column: "no_such_column", Direction: "asc"}}
	if _, err := provider.buildOffsetQueryPlan(spec); err == nil {
		t.Fatal("expected an unknown further sort column to be refused")
	}
}
