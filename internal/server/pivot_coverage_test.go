package server

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// A restaurant that sells now and then has the data's periods, not partial
// ones where its first and last sales fall.
func TestASparseFilterDoesNotMakeWholePeriodsPartial(t *testing.T) {
	app := identityApp()
	app.provider = demo.Provider{}
	spec := model.PivotSpec{
		Source: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Rows: []string{"business_date@month"}, Limit: 100,
		Measures: []model.AggregateMeasure{{Column: "net_sales", Function: "sum"}},
		Filters:  []model.Filter{{Column: "restaurant", Operator: "equals", Value: "R1001"}},
	}
	result, _ := postPivot(t, app, spec)
	if len(result.Coverage) != 1 || len(result.GrandTotal.Spans) != 1 || result.Coverage[0].First >= result.GrandTotal.Spans[0].First {
		t.Fatalf("coverage %+v, rows found %+v", result.Coverage, result.GrandTotal.Spans)
	}
	periods, err := wholePeriodsOf(context.Background(), app.provider, spec, 0)
	if err != nil {
		t.Fatal(err)
	}
	if first := result.Coverage[0].First[:10]; periods.Kept[0].DataFirst != first {
		t.Errorf("a file's periods start at %s, the pivot's at %s", periods.Kept[0].DataFirst, first)
	}
	spec.Filters = nil
	if result, _ = postPivot(t, app, spec); result.Coverage != nil {
		t.Errorf("nothing narrows the pivot, yet %+v", result.Coverage)
	}
}

func TestCoverageKeepsOnlyTheDateFilters(t *testing.T) {
	date := model.Filter{Column: "d", Operator: "on_or_after", Value: "2026-01-01"}
	spec := model.PivotSpec{Rows: []string{"d@month"}, Search: "x", Filters: []model.Filter{
		date, {Column: "region", Operator: "equals", Value: "West"},
		{Column: "d", Operator: "is_blank", Group: "either", GroupLogic: "or"}, {Column: "region", Operator: "is_blank", Group: "either", GroupLogic: "or"},
	}}
	coverage, narrowed := model.CoverageSpec(spec)
	if !narrowed || coverage.Search != "" || !slices.EqualFunc(coverage.Filters, []model.Filter{date}, func(a, b model.Filter) bool { return a.Column == b.Column && a.Operator == b.Operator }) {
		t.Errorf("coverage %+v (%v)", coverage, narrowed)
	}
}

func TestProvenanceListsValuesAsShownAndSaysWhatIsShared(t *testing.T) {
	if got := shownOrder([]model.PivotExportValue{{Measure: 1}, {Measure: 0}, {Measure: 1}}, 3); !slices.Equal(got, []int{1, 0, 2}) {
		t.Errorf("order %v", got)
	}
	text := partialPeriodsText(model.WholePeriods{Kept: []model.WholePeriod{{Column: "d", Period: "month", First: "2025-11-01", Last: "2026-09-30"}}})
	if !strings.HasSuffix(text, partialAlone) || strings.Contains(text, "target") {
		t.Errorf("with no compared table: %q", text)
	}
}

// Once a compared table's figures are shared by the days the data covers, the
// record does not go on to say they are not comparable.
func TestThePartialMonthsRecordAgreesWithTheSharedTarget(t *testing.T) {
	body := fmt.Sprintf(`{"fileName":"F","format":"xlsx","pivot":{"source":"%s","rows":["business_date@month"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"filters":[{"column":"business_date","operator":"on_or_after","value":"2026-09-15"}],"limit":5000},"pivotOptions":{"compare":{"source":"DEMO.PUBLIC.SALES_TARGETS","rows":["month@month"],"columns":[],"measures":[{"function":"sum","column":"target_sales"}],"filters":[{"column":"month","operator":"on_or_after","value":"2026-09-15"}],"limit":5000},"values":[{"measure":1,"name":"Target"},{"measure":0,"name":"Sales"}],"layout":{}}}`, demoSource)
	handler := identityApp().routes()
	code, created, text := createExport(handler, "ana", body)
	if code != 201 {
		t.Fatalf("create: %d %s", code, text)
	}
	response := do(handler, "ana", "GET", "/api/v1/exports/"+created.ID+"/download", "")
	record := recordMap(sheetsOf(t, response.Body.Bytes())["xl/worksheets/sheet2.xml"])
	partial := record[partialPeriodsItem]
	if !strings.Contains(partial, "those are like for like") || strings.Contains(partial, "target") && strings.Contains(partial, "whole period&#39;s") {
		t.Errorf("partial periods = %q", partial)
	}
	if values := record["Pivot values"]; !strings.HasPrefix(values, "1. sum of Target sales") {
		t.Errorf("values = %q", values)
	}
}
