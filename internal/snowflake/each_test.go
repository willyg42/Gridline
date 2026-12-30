package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func TestLookupFindsAListOfValuesInOneQuery(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "QUALIFY",
		Columns: []string{"GRIDLINE_MATCH", "C0"},
		Rows:    [][]driver.Value{{"west", "12"}, {"east", "7"}},
	})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Sort: "net_sales", Direction: "desc", Filters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}}
	result, err := provider.Lookup(context.Background(), spec, model.LookupRequest{Column: "region", Values: []any{" West", "nowhere", "EAST", "west"}, Returns: []string{"net_sales"}})
	if err != nil || len(result.Each) != 4 {
		t.Fatalf("%+v %v", result, err)
	}
	for at, want := range []any{"12", nil, "7", "12"} {
		if one := result.Each[at]; one.Found != (want != nil) || (one.Found && one.Values[0] != want) {
			t.Fatalf("value %d is %+v, want %v", at, one, want)
		}
	}
	if calls := fake.CallCount(); calls != 1 {
		t.Fatalf("%d queries", calls)
	}
	call := fake.LastCall()
	key := `LOWER(TRIM(COALESCE(TO_VARCHAR("REGION"), '')))`
	for _, want := range []string{"SELECT " + key + ` AS GRIDLINE_MATCH, "NET_SALES" AS C0`, "AND " + key + " IN (LOWER(?), LOWER(?), LOWER(?), LOWER(?))", "QUALIFY ROW_NUMBER() OVER (PARTITION BY " + key + " ORDER BY "} {
		if !strings.Contains(call.Query, want) {
			t.Fatalf("missing %q in:\n%s", want, call.Query)
		}
	}
	if args := call.ArgValues(); strings.Count(call.Query, "?") != len(args) || args[len(args)-4] != "West" || args[len(args)-5] != "Open" {
		t.Fatalf("arguments: %#v", args)
	}
}

// A row for a letter that only Snowflake folds is not lost: the values
// without a row are then looked up one at a time.
func TestLookupOfAListAsksAgainForAValueItCannotPlace(t *testing.T) {
	db, _ := fakesql.New(t,
		fakesql.Response{Match: "QUALIFY", Columns: []string{"GRIDLINE_MATCH", "C0"}, Rows: [][]driver.Value{{"folded otherwise", "12"}}},
		fakesql.Response{Match: "LIMIT 1", Columns: []string{"C0"}, Rows: [][]driver.Value{{"12"}}},
	)
	result, err := pivotTestProvider(db).Lookup(context.Background(), model.QuerySpec{Limit: 250}, model.LookupRequest{Column: "region", Values: []any{"İ"}, Returns: []string{"net_sales"}})
	if err != nil || !result.Each[0].Found || result.Each[0].Values[0] != "12" {
		t.Fatalf("%+v %v", result, err)
	}
}

func TestTotalsUnderSeveralConditionsAreOneScan(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "COUNT_IF",
		Columns: []string{"R0", "C0", "N0", "S0", "L0", "H0", "R1", "C1", "N1", "S1", "L1", "H1"},
		Rows:    [][]driver.Value{{int64(3), int64(3), int64(2), float64(30), float64(10), float64(20), int64(0), int64(0), int64(0), nil, nil, nil}},
	})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Sort: "net_sales", Filters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}}
	open := model.TotalsCondition{Column: "status", Criterion: "Open"}
	totals, err := provider.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{"net_sales"}, Each: [][]model.TotalsCondition{
		{{Column: "region", Criterion: "West"}, open}, {{Column: "region", Criterion: "Nowhere"}, open},
	}})
	if err != nil || len(totals.Each) != 2 || totals.Each[0].Rows != 3 || *totals.Each[0].Sum != 30 || totals.Each[1].Rows != 0 || totals.Each[1].Sum != nil {
		t.Fatalf("%+v %v", totals, err)
	}
	call := fake.LastCall()
	for _, want := range []string{"(D0 AND D1) AS K0", "(D2 AND D1) AS K1", "WHERE K0 OR K1", "SUM(IFF(K1, V0, NULL))"} {
		if !strings.Contains(call.Query, want) {
			t.Fatalf("missing %q in:\n%s", want, call.Query)
		}
	}
	if strings.Contains(call.Query, "D3") || strings.Contains(call.Query, "ORDER BY") || strings.Count(call.Query, "?") != len(call.ArgValues()) {
		t.Fatalf("a shared condition is worked out once:\n%s\n%#v", call.Query, call.ArgValues())
	}
}

func TestDifferentValuesAreCountedInTheScanOfTheTotals(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{Match: "COUNT(DISTINCT", Columns: []string{"ROWS", "COUNT", "DISTINCT"}, Rows: [][]driver.Value{{int64(10), int64(9), int64(4)}}})
	totals, err := pivotTestProvider(db).Totals(context.Background(), model.QuerySpec{Limit: 250}, model.TotalsRequest{Columns: []string{"region"}, Distinct: true})
	if err != nil || totals.Distinct == nil || *totals.Distinct != 4 {
		t.Fatalf("%+v %v\n%s", totals, err, fake.LastCall().Query)
	}
}
