package snowflake

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"reflect"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func groupOthersSpec() model.PivotSpec {
	return model.PivotSpec{Rows: []string{"region", "status"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 100,
		RowRule: &model.PivotRowRule{Direction: "desc", Limit: 2, Field: "status", Other: true}}
}

// scale (round 32): each region of a Top N of its statuses says how many more
// it has, counted before the rule keeps the first of them.
func TestATopNInsideAFieldCountsWhatEachGroupLeavesOut(t *testing.T) {
	provider := pivotTestProvider(nil)
	spec := groupOthersSpec()
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	counted := `GREATEST(COUNT(*) OVER (PARTITION BY "REGION") - 2, 0) AS "__group_others"`
	at, qualify := strings.Index(plan.SQL, counted), strings.Index(plan.SQL, "QUALIFY")
	if at < 0 || qualify < at || !strings.Contains(plan.SQL, `e."__group_others"`) || plan.OtherLevel != 1 {
		t.Fatalf("each region's statuses are counted beside their rank (level %d):\n%s", plan.OtherLevel, plan.SQL)
	}
	spec.RowRule.Other = false
	if plan, err = provider.buildPivotQueryPlan(spec); err != nil || strings.Contains(plan.SQL, "__group_others") || plan.OtherLevel != 0 {
		t.Fatalf("not asked for, not counted: %v\n%s", err, plan.SQL)
	}
}

func TestEachGroupsCountIsReadWithThePivotAndItsExport(t *testing.T) {
	db, err := sql.Open("gridline-pivot-contract", "")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	want := []model.PivotGroupOther{{Group: []any{"West"}, Count: 3}, {Group: []any{"Central"}, Count: 0}}
	provider := pivotTestProvider(db)
	spec := groupOthersSpec()
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	pivotContract.Lock()
	pivotContract.columns = []string{"REGION", "STATUS", "__measure_0", "__group_others", "__groups", "__grouping_id"}
	pivotContract.rows = [][]driver.Value{
		{"West", "Strong", float64(30), int64(3), int64(4), int64(0)},
		{"West", "Watch", float64(20), int64(3), int64(4), int64(0)},
		{"Central", "Strong", float64(10), int64(0), int64(4), int64(0)},
		{nil, nil, float64(75), nil, int64(4), int64(3)},
	}
	pivotContract.Unlock()
	result, err := provider.executePivotQueryPlan(context.Background(), spec, plan)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(result.GroupOthers, want) {
		t.Errorf("the pivot's counts: %v", result.GroupOthers)
	}
	pivotContract.Lock()
	pivotContract.columns = []string{"REGION", "STATUS", "__measure_0", "__group_others", "__grouping_id"}
	pivotContract.rows = [][]driver.Value{
		{"West", "Strong", float64(30), int64(3), int64(0)},
		{"West", "Watch", float64(20), int64(3), int64(0)},
		{"Central", "Strong", float64(10), int64(0), int64(0)},
	}
	pivotContract.Unlock()
	stream, err := provider.OpenPivotExport(context.Background(), spec, 10)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	for {
		row, ok, err := stream.Next()
		if err != nil {
			t.Fatal(err)
		}
		if !ok {
			break
		}
		if len(row) != 3 {
			t.Errorf("the count is no cell of the file: %v", row)
		}
	}
	if got := stream.(model.GroupOtherCounter).OthersByGroup(); !reflect.DeepEqual(got, want) {
		t.Errorf("the export's counts: %v", got)
	}
}
