package server

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

func dataEdgeSession(t *testing.T, handler http.Handler, definition string) string {
	t.Helper()
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions", bytes.NewBufferString(definition)))
	if recorder.Code != http.StatusCreated {
		t.Fatalf("create session: %d %s", recorder.Code, recorder.Body.String())
	}
	var session createQuerySessionResponse
	if err := json.NewDecoder(recorder.Body).Decode(&session); err != nil {
		t.Fatal(err)
	}
	return session.ID
}

func askDataEdge(handler http.Handler, id, body string) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions/"+url.PathEscape(id)+"/data-edge", bytes.NewBufferString(body)))
	return recorder
}

func TestDataEdgeJumpsToTheEndsOfTheWholeResult(t *testing.T) {
	handler := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}.routes()
	id := dataEdgeSession(t, handler, `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","limit":250}`)
	for body, want := range map[string]int64{
		`{"column":"region","row":40,"direction":"down"}`:   demo.RowCount,
		`{"column":"region","row":4000,"direction":"up"}`:   1,
		`{"column":"net_sales","row":1,"direction":"down"}`: demo.RowCount,
	} {
		recorder := askDataEdge(handler, id, body)
		var result model.DataEdgeResult
		if recorder.Code != http.StatusOK || json.NewDecoder(recorder.Body).Decode(&result) != nil || result.Row != want || !result.Exact {
			t.Fatalf("%s: %d %+v", body, recorder.Code, result)
		}
	}
	for body, code := range map[string]int{
		`{"column":"","row":1,"direction":"down"}`:       http.StatusBadRequest,
		`{"column":"region","row":0,"direction":"down"}`: http.StatusBadRequest,
		`{"column":"region","row":1,"direction":"left"}`: http.StatusBadRequest,
		`not json`: http.StatusBadRequest,
	} {
		if recorder := askDataEdge(handler, id, body); recorder.Code != code {
			t.Fatalf("%s: %d %s", body, recorder.Code, recorder.Body.String())
		}
	}
	if recorder := askDataEdge(handler, "missing", `{"column":"region","row":1,"direction":"down"}`); recorder.Code != http.StatusGone {
		t.Fatalf("an unknown session: %d", recorder.Code)
	}
}

func TestDataEdgeSaysWhenAViewCannotJumpPastTheLoadedRows(t *testing.T) {
	handler := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}.routes()
	// The demo counts views from its repeating rows, but not one that picks
	// rows by a column worked out from the order ID.
	id := dataEdgeSession(t, handler, `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","limit":250,"calculatedColumns":[{"key":"__calculated__digits","name":"Digits","expression":"=RIGHT([Order ID], 3)","type":"text"}],"filters":[{"column":"__calculated__digits","operator":"equals","value":"007"}]}`)
	recorder := askDataEdge(handler, id, `{"column":"region","row":1,"direction":"down"}`)
	if recorder.Code != http.StatusNotImplemented {
		t.Fatalf("a demo view filtered by a formula of the order ID: %d %s", recorder.Code, recorder.Body.String())
	}
	west := dataEdgeSession(t, handler, `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","limit":250,"filters":[{"column":"region","operator":"equals","value":"West"}]}`)
	if recorder := askDataEdge(handler, west, `{"column":"region","row":1,"direction":"down"}`); recorder.Code != http.StatusOK || !strings.Contains(recorder.Body.String(), `"exact":true`) {
		t.Fatalf("a demo view filtered by region jumps to its last row: %d %s", recorder.Code, recorder.Body.String())
	}
}

func TestFindNextLooksPastTheLoadedRows(t *testing.T) {
	handler := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}.routes()
	id := dataEdgeSession(t, handler, `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","limit":250}`)
	ask := func(body string) (int, model.FindResult) {
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions/"+url.PathEscape(id)+"/find", bytes.NewBufferString(body)))
		var result model.FindResult
		_ = json.NewDecoder(recorder.Body).Decode(&result)
		return recorder.Code, result
	}
	// Order IDs are numbered from 1, so ORD-0000000900 is row 900.
	if code, result := ask(`{"text":"ord-0000000900","columns":["order_id","region"],"row":250,"direction":"down"}`); code != 200 || result.Row != 900 || !result.Found {
		t.Fatalf("down: %d %+v", code, result)
	}
	if code, result := ask(`{"text":"ORD-0000000100","columns":["order_id"],"row":250,"direction":"up"}`); code != 200 || result.Row != 100 || !result.Found {
		t.Fatalf("up: %d %+v", code, result)
	}
	if code, result := ask(`{"text":"no such text","columns":["order_id"],"row":250,"direction":"down"}`); code != 200 || result.Found || result.Exact || result.Row != 250+model.FindScanLimit {
		t.Fatalf("not within one press: %d %+v", code, result)
	}
	if code, _ := ask(`{"text":"","columns":["order_id"],"row":1,"direction":"down"}`); code != http.StatusBadRequest {
		t.Fatalf("empty text: %d", code)
	}
}

func TestTotalsCoverTheWholeResult(t *testing.T) {
	handler := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}.routes()
	id := dataEdgeSession(t, handler, `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","limit":250}`)
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions/"+url.PathEscape(id)+"/totals", bytes.NewBufferString(`{"columns":["transactions"]}`)))
	var totals model.Totals
	if recorder.Code != http.StatusOK || json.NewDecoder(recorder.Body).Decode(&totals) != nil || totals.Rows != demo.RowCount || totals.Count != demo.RowCount || totals.Sum == nil {
		t.Fatalf("%d %+v", recorder.Code, totals)
	}
	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions/"+url.PathEscape(id)+"/totals", bytes.NewBufferString(`{"columns":[]}`)))
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("no columns: %d", recorder.Code)
	}
}

func TestRankCoversTheWholeResult(t *testing.T) {
	handler := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}.routes()
	id := dataEdgeSession(t, handler, `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","limit":250}`)
	ask := func(body string) (int, model.RankResult) {
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions/"+url.PathEscape(id)+"/rank", bytes.NewBufferString(body)))
		var result model.RankResult
		_ = json.NewDecoder(recorder.Body).Decode(&result)
		return recorder.Code, result
	}
	if code, result := ask(`{"rules":[{"column":"transactions","kind":"range"}]}`); code != http.StatusOK || !result.Rules[0].Available || result.Rules[0].High != "3219" {
		t.Fatalf("%d %+v", code, result)
	}
	if code, _ := ask(`{"rules":[{"column":"transactions","kind":"top"}]}`); code != http.StatusBadRequest {
		t.Fatalf("top with no count: %d", code)
	}
}

func TestTotalsOfColumnsMultipliedTogether(t *testing.T) {
	handler := application{provider: demo.Provider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}.routes()
	id := dataEdgeSession(t, handler, `{"source":"DEMO.PUBLIC.RESTAURANT_PERFORMANCE","limit":250}`)
	ask := func(body string) (int, model.Totals) {
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/query-sessions/"+url.PathEscape(id)+"/totals", bytes.NewBufferString(body)))
		var totals model.Totals
		_ = json.NewDecoder(recorder.Body).Decode(&totals)
		return recorder.Code, totals
	}
	_, plain := ask(`{"columns":["transactions"]}`)
	code, product := ask(`{"columns":["net_sales"],"times":["transactions"]}`)
	if code != http.StatusOK || product.Sum == nil || plain.Sum == nil || *product.Sum <= *plain.Sum || product.Rows != demo.RowCount {
		t.Fatalf("%d %+v %+v", code, product, plain)
	}
	for _, body := range []string{`{"columns":["net_sales","transactions"],"times":["labor_pct"]}`, `{"columns":["net_sales"],"times":["a]*[b"]}`, `{"columns":["net_sales"],"times":["transactions"],"spread":true}`} {
		if code, _ := ask(body); code == http.StatusOK {
			t.Fatalf("accepted %s", body)
		}
	}
}
