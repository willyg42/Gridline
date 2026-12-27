package server

import (
	"net/http"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

const standInPivot = `"pivot":{` + targets + `,"rows":["region"],"columns":[],"measures":[{"function":"count"}]},"pivotOptions":{"values":[{"measure":0,"name":"Count of Rows"}]},"restrictedColumns":["target_transactions"],"takenOut":{"values":[{"name":"Sum of Target transactions","function":"sum","column":"target_transactions"}],"order":"top","instead":true}`

// hr (round 32): a value taken out became Count of Rows in the scheduled pack
// with no word of it in the email, the record or the card.
func TestAFileSaysWhatARestrictionChangedInIt(t *testing.T) {
	const want = "shows Count of Rows instead of Sum of Target transactions, and has every row, as its Top N or value filter used a restricted column"
	bench := newScheduleBench(t)
	id := bench.create(standInPivot)
	parts := bench.list().Schedules[0].Restricted
	if len(parts) != 1 || parts[0].TakenOut == nil || !parts[0].TakenOut.Instead {
		t.Fatalf("the card is told: %+v", parts)
	}
	bench.send(http.MethodPost, "/api/v1/export-schedules/"+id+"/sheets", `{"sheet":"Again","export":{"format":"xlsx",`+standInPivot+`}}`)
	data, message := bench.run(id)
	record, _ := recordsOf(t, data)
	if got := record["Changed by a restriction"]; got != "S"+want[1:]+"\nS"+want[1:] {
		t.Errorf("the record: %q", got)
	}
	if text := strings.ReplaceAll(message, "\r\n", " "); strings.Count(text, "ecause of a restriction, it "+want+".") == 0 {
		t.Errorf("the message: %q", message)
	}
}

// What the browser says went is told only when the export bears it out.
func TestWhatWentIsCheckedAgainstTheExport(t *testing.T) {
	count, pay := model.AggregateMeasure{Function: "count"}, model.AggregateMeasure{Function: "sum", Column: "pay"}
	sales := model.AggregateMeasure{Function: "sum", Column: "sales"}
	labels := map[string]string{"pay": "Pay", "sales": "Sales"}
	gone := func(values ...model.TakenOutValue) *model.RestrictedTakenOut {
		return &model.RestrictedTakenOut{Values: values, Instead: true}
	}
	named := model.TakenOutValue{Name: "Sum of Pay", Function: "sum", Column: "pay"}
	for name, test := range map[string]struct {
		ticket model.ExportTicket
		want   string
	}{
		"a count stands in":         {model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{count}}, TakenOut: gone(named)}, "shows Count of Rows instead of Sum of Pay"},
		"another value is there":    {model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{sales}}, TakenOut: gone(named)}, "no longer has Sum of Pay"},
		"the file still has it":     {model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{pay}}, TakenOut: gone(named)}, ""},
		"still ranked":              {model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{sales}, RowRule: &model.PivotRowRule{Limit: 5}}, TakenOut: &model.RestrictedTakenOut{Order: "top"}}, ""},
		"a view's built column":     {model.ExportTicket{Spec: model.QuerySpec{Columns: []string{"region"}, CalculatedColumns: []model.CalculatedColumnSpec{{Key: "c", Name: "Compa-ratio"}}}, TakenOut: &model.RestrictedTakenOut{Columns: []string{"c", "region", "pay"}, Order: "sort"}, RestrictedColumns: []string{"pay"}}, "no longer has Compa-ratio, and lost its sort, which used a restricted column"},
		"a condition since on pay":  {model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{count}}, RestrictedColumns: []string{"pay"}, TakenOut: gone(model.TakenOutValue{Name: "Sum of Sales where Pay > 123456", Function: "sum", Column: "sales", When: "pay"})}, "shows Count of Rows instead of Sum of Sales for some rows"},
		"nothing":                   {model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{count}}}, ""},
		"a function that is no one": {model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{count}}, TakenOut: gone(model.TakenOutValue{Name: "x"})}, ""},
	} {
		test.ticket.Labels = labels
		if got := takenOutText(test.ticket); got != test.want {
			t.Errorf("%s: %q, want %q", name, got, test.want)
		}
	}
}

// steward (round 32, B22): a column that matches the two tables is named as
// that, its values not said to be there or gone, and a compared table's
// restricted column that is not used is named as left out.
func TestAComparedTablesRestrictedColumnsAreNamed(t *testing.T) {
	handler := identityApp().routes()
	code, created, text := createExport(handler, "ana", `{"format":"xlsx","fileName":"F","pivot":{"source":"`+demoSource+`","rows":["region","business_date@month"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}]},"restrictedCompared":["month","target_transactions"],"pivotOptions":{"values":[{"measure":0,"name":"Sales"},{"measure":1,"name":"Target"}],"compare":{`+targets+`,"rows":["region","month"],"columns":[],"measures":[{"function":"sum","column":"target_sales"}]}}}`)
	if code != http.StatusCreated {
		t.Fatalf("%d %s", code, text)
	}
	record, _ := recordsOf(t, do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "").Body.Bytes())
	if got := record["Uses restricted columns"]; got != "Month from SALES_TARGETS (matches the two tables)" {
		t.Errorf("uses %q", got)
	}
	if got := record["Restricted columns left out"]; !strings.HasPrefix(got, "1: Target transactions from SALES_TARGETS, restricted") {
		t.Errorf("left out %q", got)
	}
}
