package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func TestLookupReadsTheFirstMatchingRowInTheSessionsOrder(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "LIMIT 1",
		Columns: []string{"C0", "C1"},
		Rows:    [][]driver.Value{{"West", "1234.5"}},
	})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Sort: "net_sales", Direction: "desc",
		Filters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}}
	request := model.LookupRequest{Column: "region", Value: " west ", Returns: []string{"region", "net_sales"}}
	result, err := provider.Lookup(context.Background(), spec, request)
	if err != nil || !result.Found || len(result.Values) != 2 || result.Values[0] != "West" {
		t.Fatalf("%+v %v", result, err)
	}
	call := fake.LastCall()
	for _, want := range []string{
		`SELECT "REGION" AS C0, "NET_SALES" AS C1`,
		`AND LOWER(TRIM(COALESCE(TO_VARCHAR("REGION"), ''))) = LOWER(?)`,
		"ORDER BY ", "\nLIMIT 1",
	} {
		if !strings.Contains(call.Query, want) {
			t.Fatalf("missing %q in:\n%s", want, call.Query)
		}
	}
	if strings.Index(call.Query, "LOWER(?)") > strings.Index(call.Query, "ORDER BY") {
		t.Fatalf("the match belongs to the WHERE clause:\n%s", call.Query)
	}
	args := call.ArgValues()
	// The status filter binds before the looked-up value, trimmed.
	if args[len(args)-1] != "west" || args[len(args)-2] != "Open" {
		t.Fatalf("arguments: %#v", args)
	}
}

func TestLookupMatchesNumbersAsNumbersAndReportsNoMatch(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{Match: "LIMIT 1", Columns: []string{"C0"}})
	provider := pivotTestProvider(db)
	result, err := provider.Lookup(context.Background(), model.QuerySpec{Limit: 250}, model.LookupRequest{Column: "net_sales", Value: float64(42), Returns: []string{"region"}})
	if err != nil || result.Found {
		t.Fatalf("%+v %v", result, err)
	}
	call := fake.LastCall()
	if !strings.Contains(call.Query, `COALESCE(TRY_TO_DOUBLE(TRIM(COALESCE(TO_VARCHAR("NET_SALES"), ''))) = ?, FALSE)`) || strings.Contains(call.Query, "ORDER BY") {
		t.Fatalf("an unsorted lookup takes any match:\n%s", call.Query)
	}
	if args := call.ArgValues(); args[len(args)-1] != float64(42) {
		t.Fatalf("arguments: %#v", args)
	}
}

func TestALookupForAPositionNumbersTheRowsInTheOrderOfThePages(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "LIMIT 1",
		Columns: []string{"C0", "GRIDLINE_ROW"},
		Rows:    [][]driver.Value{{"West", "7"}},
	})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Sort: "net_sales", Direction: "desc", Filters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}}
	request := model.LookupRequest{Column: "region", Value: "West", Returns: []string{"region"}, Position: true, Last: true}
	result, err := provider.Lookup(context.Background(), spec, request)
	if err != nil || !result.Found || result.Position != 7 || len(result.Values) != 1 {
		t.Fatalf("%+v %v", result, err)
	}
	call := fake.LastCall()
	for _, want := range []string{"ROW_NUMBER() OVER (ORDER BY ", `"REGION" AS GRIDLINE_KEY`, "WHERE LOWER(TRIM(COALESCE(TO_VARCHAR(GRIDLINE_KEY), ''))) = LOWER(?)", "ORDER BY GRIDLINE_ROW DESC"} {
		if !strings.Contains(call.Query, want) {
			t.Fatalf("missing %q in:\n%s", want, call.Query)
		}
	}
	// The filter of the view binds before the value looked up.
	args := call.ArgValues()
	if args[len(args)-1] != "West" || args[len(args)-2] != "Open" {
		t.Fatalf("arguments: %#v", args)
	}
	// A table in no order has no places: nothing is read, and it says why.
	none, err := provider.Lookup(context.Background(), model.QuerySpec{Limit: 250}, model.LookupRequest{Column: "region", Value: "West", Returns: []string{"region"}, Position: true})
	if err != nil || !none.Unavailable || !strings.Contains(none.Reason, "no fixed order") {
		t.Fatalf("%+v %v", none, err)
	}
}

// Rows with equal sort values come in the order the pages settle them in, so
// the first match is the first one the grid shows.
func TestLookupTakesTheFirstMatchInTheOrderOfThePages(t *testing.T) {
	filters := []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}
	request := model.LookupRequest{Column: "region", Value: "West", Returns: []string{"net_sales"}}
	for name, test := range map[string]struct {
		key  bool
		spec model.QuerySpec
	}{
		"sorted":             {spec: model.QuerySpec{Sort: "net_sales", Direction: "desc"}},
		"filtered":           {spec: model.QuerySpec{Filters: filters}},
		"searched":           {spec: model.QuerySpec{Search: "west"}},
		"sorted, with a key": {key: true, spec: model.QuerySpec{Sort: "net_sales", Direction: "desc", Filters: filters}},
		"plain, with a key":  {key: true, spec: model.QuerySpec{}},
	} {
		provider := pivotTestProvider(nil)
		if test.key {
			provider.cursorColumns = provider.columns[:2]
		}
		test.spec.Limit = 250
		spec := provider.inKeyOrder(test.spec)
		page, err := provider.buildOffsetQueryPlan(spec)
		if err != nil {
			t.Fatal(err)
		}
		_, pageOrder, _ := strings.Cut(provider.stablePageSQL(page.SQL, spec), "ORDER BY ")
		pageOrder, _, _ = strings.Cut(pageOrder, "\n")
		query, _, err := provider.lookupQuery(spec, request)
		if err != nil {
			t.Fatal(err)
		}
		if pageOrder == "" || !strings.HasSuffix(query, "ORDER BY "+pageOrder+"\nLIMIT 1") {
			t.Fatalf("%s: the pages are in the order %q, the lookup is\n%s", name, pageOrder, query)
		}
	}
}
