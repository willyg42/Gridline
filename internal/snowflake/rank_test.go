package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func TestRankAnswersEveryRuleInOneQuery(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "UNION ALL",
		Columns: []string{"I", "LOW", "HIGH"},
		Rows:    [][]driver.Value{{int64(0), "2", "5000"}, {int64(1), "4990.5", nil}, {int64(2), nil, nil}},
	})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Filters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}}
	result, err := provider.Rank(context.Background(), spec, model.RankRequest{Rules: []model.RankRule{
		{Column: "net_sales", Kind: "range"}, {Column: "net_sales", Kind: "top", Count: 10}, {Column: "region", Kind: "bottom", Count: 3},
	}})
	if err != nil {
		t.Fatal(err)
	}
	want := []model.RankAnswer{{Available: true, Low: "2", High: "5000"}, {Available: true, Low: "4990.5"}, {}}
	for index, answer := range want {
		if result.Rules[index] != answer {
			t.Fatalf("rule %d = %+v, want %+v", index, result.Rules[index], answer)
		}
	}
	call := fake.LastCall()
	for _, part := range []string{"TO_VARCHAR(MIN(V)), TO_VARCHAR(MAX(V))", "ORDER BY V DESC LIMIT 10", "ORDER BY V ASC LIMIT 3", `TRY_TO_DOUBLE(TO_VARCHAR("NET_SALES"))`} {
		if !strings.Contains(call.Query, part) {
			t.Fatalf("missing %q in:\n%s", part, call.Query)
		}
	}
	if strings.Count(call.Query, "UNION ALL") != 2 {
		t.Fatalf("one query, a part per rule:\n%s", call.Query)
	}
	if args := call.ArgValues(); len(args) != 6 || args[1] != "Open" || args[5] != "Open" {
		t.Fatalf("the filter is bound for each part: %#v", args)
	}
}
