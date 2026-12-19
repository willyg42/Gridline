package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
)

func spendRuntime(t *testing.T, path string) Runtime {
	t.Helper()
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), WithSpendLedger(path))
	t.Cleanup(runtime.Close)
	return runtime
}

func spendBody(t *testing.T, body string) spendView {
	t.Helper()
	var view spendView
	if err := json.Unmarshal([]byte(body), &view); err != nil {
		t.Fatalf("spend view %q: %v", body, err)
	}
	return view
}

func TestSpendAddsUpAcrossRequestsAndSurvivesARestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "spend.json")
	runtime := spendRuntime(t, path)
	post := func(body string) spendView {
		got := do(runtime.Handler, "", http.MethodPost, "/api/v1/spend", body)
		if got.Code != http.StatusOK {
			t.Fatalf("add: %d %s", got.Code, got.Body.String())
		}
		return spendBody(t, got.Body.String())
	}
	post(`{"day":"2026-12-19","workbook":"w1","credits":0.5}`)
	view := post(`{"day":"2026-12-19","workbook":"w1","credits":0.25}`)
	if view.Credits != 0.75 || view.Queries != 2 || view.Workbooks["w1"].Queries != 2 || view.Workbooks["w1"].Credits != 0.75 {
		t.Fatalf("two queries: %+v", view)
	}
	// A query whose rate is unknown is counted but adds nothing.
	if view = post(`{"day":"2026-12-19","credits":0}`); view.Queries != 3 || view.Credits != 0.75 {
		t.Fatalf("a query with no rate: %+v", view)
	}

	again := spendRuntime(t, path)
	got := do(again.Handler, "", http.MethodGet, "/api/v1/spend?day=2026-12-19", "")
	if view = spendBody(t, got.Body.String()); view.Credits != 0.75 || view.Workbooks["w1"].Queries != 2 {
		t.Fatalf("after a restart: %s", got.Body.String())
	}
	// The next day starts a new tally; the workbook's tally goes on.
	view = spendBody(t, do(again.Handler, "", http.MethodPost, "/api/v1/spend", `{"day":"2026-12-20","workbook":"w1","credits":1}`).Body.String())
	if view.Credits != 1 || view.Queries != 1 || view.Workbooks["w1"].Credits != 1.75 {
		t.Fatalf("the next day: %+v", view)
	}
	// A browser whose clock is behind does not roll the day back.
	view = spendBody(t, do(again.Handler, "", http.MethodPost, "/api/v1/spend", `{"day":"2026-12-19","credits":5}`).Body.String())
	if view.Credits != 0 {
		t.Fatalf("an earlier day reads as empty and adds nothing: %+v", view)
	}
	if view = spendBody(t, do(again.Handler, "", http.MethodGet, "/api/v1/spend?day=2026-12-20", "").Body.String()); view.Credits != 1 {
		t.Fatalf("today is unchanged: %+v", view)
	}
}

func TestSpendAlertFiresOncePerDay(t *testing.T) {
	runtime := spendRuntime(t, "")
	if got := do(runtime.Handler, "", http.MethodPut, "/api/v1/spend/limit", `{"day":"2026-12-19","limit":1}`); got.Code != http.StatusOK || spendBody(t, got.Body.String()).Limit == nil {
		t.Fatalf("set limit: %d %s", got.Code, got.Body.String())
	}
	add := func(day string) spendView {
		return spendBody(t, do(runtime.Handler, "", http.MethodPost, "/api/v1/spend", `{"day":"`+day+`","credits":0.6}`).Body.String())
	}
	if add("2026-12-19").Alert {
		t.Fatal("below the figure")
	}
	if first := add("2026-12-19"); !first.Alert || !first.Warned {
		t.Fatalf("the query that passes the figure alerts: %+v", first)
	}
	if again := add("2026-12-19"); again.Alert || !again.Warned {
		t.Fatalf("only once a day: %+v", again)
	}
	add("2026-12-20")
	if next := add("2026-12-20"); !next.Alert {
		t.Fatalf("a new day alerts again: %+v", next)
	}
	off := do(runtime.Handler, "", http.MethodPut, "/api/v1/spend/limit", `{"day":"2026-12-20","limit":null}`)
	if spendBody(t, off.Body.String()).Limit != nil {
		t.Fatalf("limit off: %s", off.Body.String())
	}
	if got := do(runtime.Handler, "", http.MethodPut, "/api/v1/spend/limit", `{"day":"2026-12-20","limit":-3}`); got.Code != http.StatusBadRequest {
		t.Fatalf("a negative figure: %d", got.Code)
	}
}

func TestSpendImportOnlyFillsAnEmptyLedger(t *testing.T) {
	runtime := spendRuntime(t, "")
	body := `{"today":"2026-12-19","day":"2026-12-19","credits":2,"queries":4,"limit":5,"workbooks":{"w9":{"credits":3,"queries":6,"since":"a","last":"b"}}}`
	view := spendBody(t, do(runtime.Handler, "", http.MethodPost, "/api/v1/spend/import", body).Body.String())
	if view.Credits != 2 || view.Queries != 4 || view.Limit == nil || *view.Limit != 5 || view.Workbooks["w9"].Queries != 6 {
		t.Fatalf("import: %+v", view)
	}
	again := spendBody(t, do(runtime.Handler, "", http.MethodPost, "/api/v1/spend/import", strings.Replace(body, `"credits":2`, `"credits":99`, 1)).Body.String())
	if again.Credits != 2 {
		t.Fatalf("a second import is ignored: %+v", again)
	}
}

func TestSpendRefusesBadInput(t *testing.T) {
	runtime := spendRuntime(t, "")
	for _, request := range []struct{ method, path, body string }{
		{http.MethodGet, "/api/v1/spend", ""},
		{http.MethodGet, "/api/v1/spend?day=yesterday", ""},
		{http.MethodPost, "/api/v1/spend", `{"day":"x","credits":1}`},
		{http.MethodPost, "/api/v1/spend", `not json`},
	} {
		if got := do(runtime.Handler, "", request.method, request.path, request.body); got.Code != http.StatusBadRequest {
			t.Errorf("%s %s %q: %d", request.method, request.path, request.body, got.Code)
		}
	}
	// Absurd amounts are capped and negative ones count as nothing.
	view := spendBody(t, do(runtime.Handler, "", http.MethodPost, "/api/v1/spend", `{"day":"2026-12-19","credits":1e300}`).Body.String())
	if view.Credits != spendMaxQueryCredits {
		t.Errorf("capped: %v", view.Credits)
	}
	if view = spendBody(t, do(runtime.Handler, "", http.MethodPost, "/api/v1/spend", `{"day":"2026-12-19","credits":-4}`).Body.String()); view.Credits != spendMaxQueryCredits {
		t.Errorf("negative adds nothing: %v", view.Credits)
	}
}

func TestSpendKeepsTheMostRecentWorkbooksAndIsOffWithoutALedger(t *testing.T) {
	ledger := newSpendLedger("", nil)
	clock := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	ledger.now = func() time.Time { clock = clock.Add(time.Hour); return clock }
	for i := 0; i < spendMaxWorkbooks+3; i++ {
		ledger.Add("p", "2026-12-19", "wb"+string(rune('A'+i/26))+string(rune('a'+i%26)), 1)
	}
	view := ledger.Get("p", "2026-12-19")
	if len(view.Workbooks) != spendMaxWorkbooks || view.Workbooks["wbAa"].Queries != 0 {
		t.Fatalf("kept %d, oldest still there: %v", len(view.Workbooks), view.Workbooks["wbAa"])
	}
	// People are kept apart.
	if other := ledger.Get("q", "2026-12-19"); other.Queries != 0 {
		t.Fatalf("another person: %+v", other)
	}
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	defer runtime.Close()
	if got := do(runtime.Handler, "", http.MethodGet, "/api/v1/spend?day=2026-12-19", ""); got.Code != http.StatusNotFound {
		t.Fatalf("no ledger: %d", got.Code)
	}
}

func TestSpendCapHoldsBackWarehouseRequestsForTheDay(t *testing.T) {
	runtime := spendRuntime(t, "")
	today := time.Now().Format("2006-01-02")
	put := func(body string) *httptest.ResponseRecorder {
		return do(runtime.Handler, "", http.MethodPut, "/api/v1/spend/cap", body)
	}
	if got := put(`{"day":"` + today + `","cap":-1}`); got.Code != http.StatusBadRequest {
		t.Fatalf("a negative cap: %d", got.Code)
	}
	view := spendBody(t, put(`{"day":"`+today+`","cap":1}`).Body.String())
	if view.Cap == nil || *view.Cap != 1 {
		t.Fatalf("cap saved: %+v", view)
	}
	// Under the cap, the warehouse requests run.
	do(runtime.Handler, "", http.MethodPost, "/api/v1/spend", `{"day":"`+today+`","credits":0.5}`)
	if got := do(runtime.Handler, "", http.MethodGet, "/api/v1/count?source=DEMO.PUBLIC.RESTAURANT_PERFORMANCE", ""); got.Code == http.StatusTooManyRequests {
		t.Fatalf("under the cap: %d %s", got.Code, got.Body.String())
	}
	do(runtime.Handler, "", http.MethodPost, "/api/v1/spend", `{"day":"`+today+`","credits":0.6}`)
	for _, request := range []struct{ method, path string }{
		{http.MethodGet, "/api/v1/count?source=x"},
		{http.MethodPost, "/api/v1/query-sessions"},
		{http.MethodPost, "/api/v1/pivot"},
		{http.MethodPost, "/api/v1/exports"},
		{http.MethodGet, "/api/v1/query-sessions/abc/pages"},
	} {
		got := do(runtime.Handler, "", request.method, request.path, "{}")
		if got.Code != http.StatusTooManyRequests || !strings.Contains(got.Body.String(), "cap of 1 credits") || !strings.Contains(got.Body.String(), `"code":"spend-cap"`) {
			t.Errorf("%s %s over the cap: %d %s", request.method, request.path, got.Code, got.Body.String())
		}
	}
	// Ending a session, the catalog, the connection and the ledger stay open, so the cap can be raised.
	if got := do(runtime.Handler, "", http.MethodDelete, "/api/v1/query-sessions/abc", ""); got.Code == http.StatusTooManyRequests {
		t.Errorf("ending a session is not held back: %d", got.Code)
	}
	for _, path := range []string{"/api/v1/sources", "/api/v1/connection", "/api/v1/spend?day=" + today} {
		if got := do(runtime.Handler, "", http.MethodGet, path, ""); got.Code == http.StatusTooManyRequests {
			t.Errorf("%s is not held back", path)
		}
	}
	// Raising or removing the cap lets requests through again.
	put(`{"day":"` + today + `","cap":5}`)
	if got := do(runtime.Handler, "", http.MethodGet, "/api/v1/count?source=x", ""); got.Code == http.StatusTooManyRequests {
		t.Fatal("a raised cap")
	}
	put(`{"day":"` + today + `","cap":1}`)
	if view = spendBody(t, put(`{"day":"`+today+`","cap":null}`).Body.String()); view.Cap != nil {
		t.Fatalf("cap removed: %+v", view)
	}
	if got := do(runtime.Handler, "", http.MethodGet, "/api/v1/count?source=x", ""); got.Code == http.StatusTooManyRequests {
		t.Fatal("no cap")
	}
}

func TestSpendCapOfAnotherDayDoesNotHoldBackToday(t *testing.T) {
	ledger := newSpendLedger("", nil)
	ledger.SetCap("p", "2026-12-19", 1)
	ledger.Add("p", "2026-12-19", "", 2)
	if _, capped := ledger.Capped("p", "2026-12-19"); !capped {
		t.Fatal("capped on its own day")
	}
	if _, capped := ledger.Capped("p", "2026-12-20"); capped {
		t.Fatal("a new day starts uncapped")
	}
	if _, capped := ledger.Capped("q", "2026-12-19"); capped {
		t.Fatal("another person is not capped")
	}
}
