package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func TestWholeColumnFunctionsReadTheTableAsAWindowOverEveryRow(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "__GRIDLINE_WHOLE_",
		Columns: []string{"REGION", "pay_rank", "share"},
		Rows:    [][]driver.Value{{"West", int64(1), 0.4}},
	})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{
		Limit: 250, Columns: []string{"region", "pay_rank", "share"}, Sort: "pay_rank", Direction: "asc",
		Filters: []model.Filter{{Column: "pay_rank", Operator: "less_than_or_equal", Value: "10"}},
		CalculatedColumns: []model.CalculatedColumnSpec{
			{Key: "pay_rank", Name: "Pay rank", Expression: "=WITHIN(RANK.EQ([NET_SALES], [NET_SALES]), [REGION])", Type: "number"},
			{Key: "share", Name: "Share", Expression: "=[NET_SALES] / SUM([NET_SALES])", Type: "percent"},
			{Key: "p90", Name: "P90", Expression: "=PERCENTILE([NET_SALES], 0.9)", Type: "number"},
		},
	}
	if _, err := provider.Query(context.Background(), spec); err != nil {
		t.Fatal(err)
	}
	query := fake.LastCall().Query
	for _, want := range []string{
		`FROM (SELECT *, IFF("NET_SALES" IS NULL, NULL, RANK() OVER (PARTITION BY "REGION", ("NET_SALES" IS NULL) ORDER BY "NET_SALES" DESC)) AS "__GRIDLINE_WHOLE_1", SUM("NET_SALES") OVER () AS "__GRIDLINE_WHOLE_2", PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY "NET_SALES") OVER () AS "__GRIDLINE_WHOLE_3"` + "\nFROM \"DB\".\"PUBLIC\".\"SALES\")",
		`"__GRIDLINE_WHOLE_1" AS "pay_rank"`,
		`("NET_SALES" / NULLIF("__GRIDLINE_WHOLE_2", 0)) AS "share"`,
		`(("__GRIDLINE_WHOLE_1") <= TO_DOUBLE(?))`,
		`ORDER BY "pay_rank" ASC`,
	} {
		if !strings.Contains(query, want) {
			t.Fatalf("missing %q in:\n%s", want, query)
		}
	}
	if strings.Contains(query, `AS "p90"`) {
		t.Fatalf("a column the sheet does not show is not projected:\n%s", query)
	}
}

func TestWholeColumnFunctionsSayWhatTheyRead(t *testing.T) {
	provider := pivotTestProvider(nil)
	for expression, want := range map[string]string{
		"=RANK([NET_SALES] * 2)":                                "reads a column of the table",
		"=RANK([NET_SALES], [REGION])":                          "ranks a column among its own values",
		"=RANK([NET_SALES], 2)":                                 "0 for largest first or 1 for smallest first",
		"=PERCENTILE([NET_SALES], 1.5)":                         "from 0 to 1",
		"=QUARTILE([NET_SALES], 5)":                             "0 to 4",
		"=NTILE([NET_SALES], 0)":                                "from 1 to 1000",
		"=NTILE([NET_SALES], 2.5)":                              "from 1 to 1000",
		"=WITHIN([NET_SALES], [REGION])":                        "works out a whole-column function by group",
		"=WITHIN(SUM([NET_SALES]), 1)":                          "groups by columns",
		"=SUM([Missing])":                                       "unknown column [Missing]",
		"=SUM([Flag])":                                          "with no text or number in its formula",
		"=WITHIN(WITHIN(SUM([NET_SALES]), [REGION]), [STATUS])": "inside another WITHIN",
	} {
		specs := []model.CalculatedColumnSpec{
			{Key: "flag", Name: "Flag", Expression: `=IF([NET_SALES] > 10, 1, 0)`, Type: "number"},
			{Key: "x", Name: "X", Expression: expression, Type: "number"},
		}
		_, err := provider.withWholeColumns(specs)
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Fatalf("%s: got %v, want %q", expression, err, want)
		}
	}
	plain, err := provider.withWholeColumns([]model.CalculatedColumnSpec{{Key: "double", Name: "Double", Expression: "=[NET_SALES] * 2", Type: "number"}})
	if err != nil || plain != provider {
		t.Fatalf("a sheet without whole-column functions reads the table itself: %v", err)
	}
}

func TestNtileGroupsRowsByRankSoTiesShareAGroup(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{Match: "__GRIDLINE_WHOLE_", Columns: []string{"REGION", "band"}, Rows: [][]driver.Value{{"West", int64(4)}}})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Columns: []string{"region", "band"}, CalculatedColumns: []model.CalculatedColumnSpec{
		{Key: "band", Name: "Band", Expression: "=WITHIN(NTILE([NET_SALES], 4), [REGION])", Type: "number"},
	}}
	if _, err := provider.Query(context.Background(), spec); err != nil {
		t.Fatal(err)
	}
	want := `IFF("NET_SALES" IS NULL, NULL, FLOOR((RANK() OVER (PARTITION BY "REGION", ("NET_SALES" IS NULL) ORDER BY "NET_SALES" ASC) - 1) * 4 / COUNT("NET_SALES") OVER (PARTITION BY "REGION", ("NET_SALES" IS NULL))) + 1)`
	if query := fake.LastCall().Query; !strings.Contains(query, want) {
		t.Fatalf("missing %q in:\n%s", want, query)
	}
}

func TestSumifAddsUpOnlyTheRowsThatMeetItsCriterionWithTheValueBound(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{Match: "__GRIDLINE_WHOLE_", Columns: []string{"REGION", "west", "big", "open"}, Rows: [][]driver.Value{{"West", 10.0, int64(3), 4.0}}})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Columns: []string{"region", "west", "big", "open"}, CalculatedColumns: []model.CalculatedColumnSpec{
		{Key: "west", Name: "West", Expression: `=SUMIF([REGION], "west", [NET_SALES])`, Type: "number"},
		{Key: "big", Name: "Big", Expression: `=WITHIN(COUNTIF([NET_SALES], ">=1000"), [REGION])`, Type: "number"},
		{Key: "open", Name: "Open", Expression: `=AVERAGEIF([STATUS], "<>Closed", [NET_SALES])`, Type: "number"},
	}}
	if _, err := provider.Query(context.Background(), spec); err != nil {
		t.Fatal(err)
	}
	call := fake.LastCall()
	for _, want := range []string{
		`COALESCE(SUM(IFF(LOWER(TRIM(TO_VARCHAR("REGION"))) = LOWER(?), "NET_SALES", NULL)) OVER (), 0) AS "__GRIDLINE_WHOLE_1"`,
		`COUNT(IFF(TRY_TO_DOUBLE(TRIM(TO_VARCHAR("NET_SALES"))) >= ?, 1, NULL)) OVER (PARTITION BY "REGION") AS "__GRIDLINE_WHOLE_2"`,
		`AVG(IFF(("STATUS" IS NULL OR LOWER(TRIM(TO_VARCHAR("STATUS"))) <> LOWER(?)), "NET_SALES", NULL)) OVER () AS "__GRIDLINE_WHOLE_3"`,
	} {
		if !strings.Contains(call.Query, want) {
			t.Fatalf("missing %q in:\n%s", want, call.Query)
		}
	}
	// The criteria's values come first, in the order of the windows, before any
	// the source binds; none is written into the SQL.
	args := call.ArgValues()
	if len(args) < 3 || args[0] != "west" || args[1] != 1000.0 || args[2] != "Closed" {
		t.Fatalf("the criteria are bound in order: %v", args)
	}
	if strings.Contains(call.Query, "'west'") || strings.Contains(call.Query, "Closed") {
		t.Fatalf("a criterion's text is never in the SQL:\n%s", call.Query)
	}
}

func TestSumifCriteriaSayWhatTheyTake(t *testing.T) {
	provider := pivotTestProvider(nil)
	for expression, want := range map[string]string{
		`=SUMIF([REGION], [STATUS], [NET_SALES])`: "the column it tests",
		`=SUMIF([REGION], "W*", [NET_SALES])`:     "not wildcards",
		`=SUMIF([REGION], "West", 3)`:             "adds up a column of the table",
		`=COUNTIF([REGION])`:                      "expects 2 arguments",
	} {
		_, err := provider.withWholeColumns([]model.CalculatedColumnSpec{{Key: "x", Name: "X", Expression: expression, Type: "number"}})
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Fatalf("%s: got %v, want %q", expression, err, want)
		}
	}
}

func TestCountifsIsOneWindowOverTheRowsMeetingEveryCondition(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{Match: "LIMIT", Columns: []string{"REGION", "n"}})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Columns: []string{"region", "n"}, CalculatedColumns: []model.CalculatedColumnSpec{
		{Key: "n", Name: "N", Expression: `=COUNTIFS([REGION], [REGION], [NET_SALES], ">=1000")`, Type: "number"},
	}}
	if _, err := provider.Query(context.Background(), spec); err != nil {
		t.Fatal(err)
	}
	call := fake.LastCall()
	want := `COUNT(IFF((NOT ("REGION" IS NULL OR TRIM(TO_VARCHAR("REGION")) = '')) AND (TRY_TO_DOUBLE(TRIM(TO_VARCHAR("NET_SALES"))) >= ?), 1, NULL)) OVER (PARTITION BY "REGION")`
	if !strings.Contains(call.Query, want) {
		t.Fatalf("missing %q in:\n%s", want, call.Query)
	}
	if args := call.ArgValues(); len(args) == 0 || args[0] != 1000.0 {
		t.Fatalf("arguments: %v", args)
	}
}
