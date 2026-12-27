package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func TestRowsOnlyPivotListsEachGroupingSetOnce(t *testing.T) {
	plan, err := pivotTestProvider(nil).buildPivotQueryPlan(model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.SQL, `GROUPING SETS (("REGION"), ())`) {
		t.Fatalf("the leaf and row totals coincide, as do the column totals and the grand total: %s", plan.SQL)
	}
	both, err := pivotTestProvider(nil).buildPivotQueryPlan(model.PivotSpec{Rows: []string{"region"}, Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(both.SQL, `GROUPING SETS (("REGION", "STATUS"), ("REGION"), ("STATUS"), ())`) {
		t.Fatalf("a full pivot keeps all four sets: %s", both.SQL)
	}
}

func TestRowsOnlyPivotReadsLeafRowsAndTotals(t *testing.T) {
	db, _ := fakesql.New(t, fakesql.Response{
		Match: "GROUPING SETS", Columns: []string{"REGION", "__measure_0", "__groups", "__grouping_id"},
		Rows: [][]driver.Value{{"Central", int64(10), int64(9), int64(0)}, {"East", int64(5), int64(9), int64(0)}, {nil, int64(15), int64(9), int64(1)}},
	})
	result, err := pivotTestProvider(db).Pivot(context.Background(), model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Leaf.Rows) != 2 || len(result.RowTotals.Rows) != 2 || len(result.GrandTotal.Rows) != 1 || len(result.Columns) != 0 {
		t.Fatalf("result = %+v", result)
	}
	if len(result.ColumnTotals.Rows) != 1 {
		t.Fatalf("with no column fields the column totals are the grand total: %+v", result.ColumnTotals)
	}
}

func TestColumnsOnlyPivotReadsLeafColumnsAndTotals(t *testing.T) {
	db, _ := fakesql.New(t, fakesql.Response{
		Match: "GROUPING SETS", Columns: []string{"STATUS", "__measure_0", "__groups", "__grouping_id"},
		Rows: [][]driver.Value{{"Strong", int64(7), int64(9), int64(0)}, {"Watch", int64(3), int64(9), int64(0)}, {nil, int64(10), int64(9), int64(1)}},
	})
	result, err := pivotTestProvider(db).Pivot(context.Background(), model.PivotSpec{Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Leaf.Rows) != 2 || len(result.ColumnTotals.Rows) != 2 || len(result.RowTotals.Rows) != 1 || len(result.GrandTotal.Rows) != 1 {
		t.Fatalf("result = %+v", result)
	}
}

// scale (round 26): a pivot cut at its cell limit said only "the first 500
// cells". The query counts each grouping set's groups, so a cut-short level
// says how many there are in all; one read in full needs no count.
func TestACutShortPivotSaysHowManyCellsThereAre(t *testing.T) {
	db, _ := fakesql.New(t, fakesql.Response{
		Match: "GROUPING SETS", Columns: []string{"REGION", "__measure_0", "__groups", "__grouping_id"},
		Rows: [][]driver.Value{{"Central", int64(10), int64(3), int64(0)}, {"East", int64(5), int64(3), int64(0)}, {"West", int64(5), int64(3), int64(0)}, {nil, int64(20), int64(1), int64(1)}},
	})
	plan, err := pivotTestProvider(db).buildPivotQueryPlan(model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 2})
	if err != nil || !plan.Groups || !strings.Contains(plan.SQL, `COUNT(*) OVER (PARTITION BY "__grouping_id") AS "__groups"`) {
		t.Fatalf("the pivot counts its groups: %v\n%s", err, plan.SQL)
	}
	result, err := pivotTestProvider(db).executePivotQueryPlan(context.Background(), model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 2}, plan)
	if err != nil {
		t.Fatal(err)
	}
	if !result.Leaf.Truncated || result.Leaf.Groups == nil || *result.Leaf.Groups != 3 || len(result.Leaf.Rows) != 2 {
		t.Fatalf("leaf: %d rows, truncated %v, groups %v", len(result.Leaf.Rows), result.Leaf.Truncated, result.Leaf.Groups)
	}
	if result.GrandTotal.Groups != nil {
		t.Fatal("a level read in full carries no count")
	}
}
