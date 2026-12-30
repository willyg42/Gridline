package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

func TestASchedulesUseOfAColumnIsFoundWhereverItReadsIt(t *testing.T) {
	const source = "DB.S.STAFF"
	of := func(request exportRequest) exportSchedule { return exportSchedule{Name: "Pay pack", Request: request} }
	rows := func(columns ...string) exportRequest {
		return exportRequest{QuerySpec: model.QuerySpec{Source: source, Columns: columns}, Format: "csv"}
	}
	filtered := rows("name")
	filtered.Filters = []model.Filter{{Column: "pay", Operator: "greater_than", Value: "1"}}
	pivot := exportRequest{Pivot: &model.PivotSpec{Source: source, Rows: []string{"name"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "pay"}}}, Format: "xlsx"}
	for name, test := range map[string]struct {
		request exportRequest
		column  string
		want    bool
	}{
		"sends it":      {rows("name", "pay"), "pay", true},
		"every column":  {rows(), "pay", true},
		"filters by it": {filtered, "pay", true},
		"adds it up":    {pivot, "pay", true},
		"does not":      {rows("name"), "pay", false},
	} {
		if got := scheduleUsesColumn(of(test.request), source, test.column); got != test.want {
			t.Errorf("%s: %v", name, got)
		}
	}
	if scheduleUsesColumn(of(rows("pay")), "DB.S.OTHER", "pay") {
		t.Error("another table")
	}
}

func TestASchedulesUseOfAColumnCoversEveryWayItIsRead(t *testing.T) {
	const source = "DB.S.STAFF"
	view := func(change func(*exportRequest)) exportRequest {
		request := exportRequest{QuerySpec: model.QuerySpec{Source: source, Columns: []string{"name"}}, Format: "csv"}
		change(&request)
		return request
	}
	pivot := func(change func(*model.PivotSpec)) exportRequest {
		spec := &model.PivotSpec{Source: source, Rows: []string{"name"}, Measures: []model.AggregateMeasure{{Function: "count"}}}
		change(spec)
		return exportRequest{Pivot: spec, Format: "xlsx"}
	}
	report := func(formula string, change func(*reportTable)) exportRequest {
		table := reportTable{Sheet: "Staff", Source: source, Columns: []string{"name", "team", "pay"}}
		if change != nil {
			change(&table)
		}
		encoded, err := json.Marshal(table)
		if err != nil {
			t.Fatal(err)
		}
		return exportRequest{Format: "xlsx", Report: reportOfCells(formulaCell("A1", formula), string(encoded))}
	}
	compared := pivot(func(*model.PivotSpec) {})
	compared.Pivot.Source = "DB.S.OTHER"
	compared.PivotOptions.Compare = pivot(func(spec *model.PivotSpec) {
		spec.Measures = []model.AggregateMeasure{{Function: "sum", Column: "pay"}}
	}).Pivot
	for name, request := range map[string]exportRequest{
		"sorts by it": view(func(request *exportRequest) { request.Sort = "pay" }),
		"then sorts by it": view(func(request *exportRequest) {
			request.Sort, request.ThenBy = "name", []model.SortKey{{Column: "pay"}}
		}),
		"searches it":                  view(func(request *exportRequest) { request.Search, request.SearchColumns = "4", []string{"pay"} }),
		"searches the table's columns": view(func(request *exportRequest) { request.Search = "4" }),
		"a value's condition": pivot(func(spec *model.PivotSpec) {
			spec.Measures[0].When = &model.Filter{Column: "pay", Operator: "greater_than", Value: "1"}
		}),
		"a value's divisor": pivot(func(spec *model.PivotSpec) {
			spec.Measures = []model.AggregateMeasure{{Function: "sum", Column: "id", Denominator: "pay"}}
		}),
		"a pivot's filter":  pivot(func(spec *model.PivotSpec) { spec.PivotFilters = []model.Filter{{Column: "pay"}} }),
		"a pivot's people":  pivot(func(spec *model.PivotSpec) { spec.HideSmall = &model.PivotSmallGroups{Below: 5, Of: "pay"} }),
		"a compared table":  compared,
		"a total":           report(`=SUM(Staff!C:C)`, nil),
		"a condition":       report(`=COUNTIFS(Staff!C:C,">1")`, nil),
		"a lookup":          report(`=XLOOKUP("Ann",Staff!A:A,Staff!C:C)`, nil),
		"a list":            report(`=SORT(Staff!A:C,3)`, nil),
		"a filtered median": report(`=MEDIAN(IF(Staff!A:A="Ann",Staff!C:C))`, nil),
		"the sheet's order": report(`=XLOOKUP("Ann",Staff!A:A,Staff!B:B)`, func(table *reportTable) { table.Sort = "pay" }),
	} {
		if !scheduleUsesColumn(exportSchedule{Request: request}, source, "pay") {
			t.Errorf("%s: not found", name)
		}
	}
	for name, request := range map[string]exportRequest{
		"a view":   view(func(*exportRequest) {}),
		"a pivot":  pivot(func(*model.PivotSpec) {}),
		"a report": report(`=SUM(Staff!B:B)`, nil),
	} {
		if scheduleUsesColumn(exportSchedule{Request: request}, source, "pay") {
			t.Errorf("%s: found", name)
		}
	}
}

func TestOnlyAStewardAsksWhichSchedulesUseAColumnAndAReasonIsLogged(t *testing.T) {
	options, err := DemoHostedOptions(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	runtime := NewDemoHostedRuntime(slog.New(slog.NewTextHandler(io.Discard, nil)), options...)
	defer runtime.Close()
	as := func(person, method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		request.AddCookie(&http.Cookie{Name: demoPersonCookie, Value: person})
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	const source = "DEMO.PUBLIC.RESTAURANT_PERFORMANCE"
	affected := "/api/v1/table-rules/schedules?source=" + source + "&column=net_sales"
	if response := as("BEN_COLE", http.MethodGet, affected, ""); response.Code != http.StatusForbidden {
		t.Fatalf("not a steward: %d %s", response.Code, response.Body.String())
	}
	if response := as(DemoReviewer, http.MethodGet, affected, ""); response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"schedules":[]`) {
		t.Fatalf("a steward: %d %s", response.Code, response.Body.String())
	}
	rule := `{"source":"` + source + `","column":"net_sales","restricted":true,"reason":"Pay is private"}`
	if response := as(DemoReviewer, http.MethodPost, "/api/v1/table-rules", rule); response.Code != http.StatusOK {
		t.Fatalf("restrict: %d %s", response.Code, response.Body.String())
	}
	var log string
	for range 50 {
		log = as(DemoReviewer, http.MethodGet, "/api/v1/audit", "").Body.String()
		if strings.Contains(log, "Reason given: Pay is private") {
			return
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatalf("the audit log has no reason: %s", log)
}
