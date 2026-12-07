package snowflake

import (
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestRaisedLeafCapRaisesThePerLevelBound(t *testing.T) {
	plan, err := pivotTestProvider(nil).buildPivotQueryPlan(model.PivotSpec{Rows: []string{"region"}, Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 2000})
	if err != nil {
		t.Fatal(err)
	}
	if got := plan.Args[len(plan.Args)-1]; got != 2001 {
		t.Fatalf("per-level bound = %v, want 2001", got)
	}
}
