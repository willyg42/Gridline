package snowflake

import (
	"fmt"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestAPivotGroupsAndSumsCalculatedColumnsFromALeadingQuery(t *testing.T) {
	provider := pivotTestProvider(nil)
	spec := model.PivotSpec{
		Rows:   []string{"__calculated__band"},
		Limit:  100,
		Search: "",
		CalculatedColumns: []model.CalculatedColumnSpec{
			{Key: "__calculated__band", Name: "Band", Expression: `=IF([NET_SALES] > 100, "High", "Low")`, Type: "text"},
			{Key: "__calculated__tax", Name: "Tax", Expression: `=[NET_SALES] * 0.2`, Type: "number"},
			{Key: "__calculated__unused", Name: "Unused", Expression: `=[NET_SALES] + 7`, Type: "number"},
		},
		Filters:  []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}},
		Measures: []model.AggregateMeasure{{Function: "sum", Column: "__calculated__tax"}, {Function: "sum", Column: "net_sales"}},
	}
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(plan.SQL, `WITH "__calculated_source" AS (`) {
		t.Fatalf("the calculated columns are projected first:\n%s", plan.SQL)
	}
	for _, expected := range []string{
		`AS "__calculated__band"`,
		`AS "__calculated__tax"`,
		`FROM "DB"."PUBLIC"."SALES"`,
		`FROM "__calculated_source"`,
		`SUM(TO_DOUBLE("__calculated__tax")) AS "__measure_0"`,
		`GROUPING_ID("__calculated__band")`,
	} {
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("pivot query missing %q:\n%s", expected, plan.SQL)
		}
	}
	if strings.Contains(plan.SQL, "__calculated__unused") {
		t.Fatalf("a calculated column the pivot does not use is not projected:\n%s", plan.SQL)
	}
	if got := strings.Count(plan.SQL, "?"); got != len(plan.Args) {
		t.Fatalf("%d placeholders for %d arguments: %#v", got, len(plan.Args), plan.Args)
	}
	// The band's 100, "High" and "Low", then the tax rate, lead the arguments.
	want := []any{"100", "High", "Low", "0.2"}
	for index, value := range want {
		if fmt.Sprint(plan.Args[index]) != fmt.Sprint(value) {
			t.Fatalf("args = %#v", plan.Args)
		}
	}
	if plan.DimensionColumns[0].ui.Label != "Band" || plan.MeasureColumns[0].Label != "Sum of Tax" {
		t.Fatalf("labels: %#v / %#v", plan.DimensionColumns[0].ui, plan.MeasureColumns[0])
	}
}

func TestAPivotWithoutCalculatedFieldsReadsTheSourceDirectly(t *testing.T) {
	provider := pivotTestProvider(nil)
	spec := model.PivotSpec{
		Rows: []string{"region"}, Limit: 100,
		CalculatedColumns: []model.CalculatedColumnSpec{{Key: "__calculated__tax", Name: "Tax", Expression: `=[NET_SALES] * 0.2`, Type: "number"}},
		Measures:          []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}},
	}
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(plan.SQL, "__calculated_source") {
		t.Fatalf("no leading query without a calculated field:\n%s", plan.SQL)
	}
}

func TestASumOfACalculatedTextColumnIsRefused(t *testing.T) {
	provider := pivotTestProvider(nil)
	spec := model.PivotSpec{
		Rows: []string{"region"}, Limit: 100,
		CalculatedColumns: []model.CalculatedColumnSpec{{Key: "__calculated__band", Name: "Band", Expression: `=IF([NET_SALES] > 100, "High", "Low")`, Type: "text"}},
		Measures:          []model.AggregateMeasure{{Function: "sum", Column: "__calculated__band"}},
	}
	if _, err := provider.buildPivotQueryPlan(spec); err == nil || !strings.Contains(err.Error(), "numeric") {
		t.Fatalf("err = %v", err)
	}
}
