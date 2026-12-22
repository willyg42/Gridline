package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func TestTotalsSumWholeColumnsInOneUnorderedScan(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "COUNT_IF",
		Columns: []string{"ROWS", "REGION_COUNT", "SALES_COUNT", "SALES_NUMBERS", "SUM", "MIN", "MAX"},
		Rows:    [][]driver.Value{{int64(5_000_000), int64(5_000_000), int64(4_999_990), int64(4_999_990), float64(12_500_000_000), float64(2), float64(5000)}},
	})
	provider := pivotTestProvider(db)
	spec := model.QuerySpec{Limit: 250, Sort: "net_sales", Filters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}}
	totals, err := provider.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{"region", "net_sales"}})
	if err != nil {
		t.Fatal(err)
	}
	if totals.Rows != 5_000_000 || totals.Count != 9_999_990 || totals.Numbers != 4_999_990 || *totals.Sum != 12_500_000_000 || *totals.Minimum != 2 || *totals.Maximum != 5000 {
		t.Fatalf("totals = %+v", totals)
	}
	call := fake.LastCall()
	if strings.Contains(call.Query, "ORDER BY") || !strings.Contains(call.Query, `"REGION" AS C0, "NET_SALES" AS C1`) || !strings.Contains(call.Query, "SUM(TRY_TO_DOUBLE(TO_VARCHAR(C1)))") {
		t.Fatalf("query:\n%s", call.Query)
	}
	if strings.Contains(call.Query, "SUM(TRY_TO_DOUBLE(TO_VARCHAR(C0)))") {
		t.Fatalf("a text column is counted, not summed:\n%s", call.Query)
	}
	if args := call.ArgValues(); args[len(args)-1] != "Open" {
		t.Fatalf("the filter is bound: %#v", args)
	}
}
