package server

import (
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
