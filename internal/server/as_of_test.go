package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// pinnableDemo is the demo data standing in for a source with history.
type pinnableDemo struct {
	demo.Provider
	mu   *sync.Mutex
	seen *[]time.Time
}

func (provider pinnableDemo) SupportsAsOf() bool { return true }

func (provider pinnableDemo) OpenExport(ctx context.Context, spec model.QuerySpec, limit int64) (model.ExportStream, error) {
	at, _ := model.AsOfFrom(ctx)
	provider.mu.Lock()
	*provider.seen = append(*provider.seen, at)
	provider.mu.Unlock()
	return provider.Provider.OpenExport(ctx, spec, limit)
}

func doAsOf(handler http.Handler, method, path, body, asOf string) *httptest.ResponseRecorder {
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-Test-Person", "ana")
	if asOf != "" {
		request.Header.Set(asOfHeader, asOf)
	}
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	return recorder
}

func TestAPinnedTimeIsCheckedBeforeAnythingRuns(t *testing.T) {
	app := identityApp()
	app.provider = pinnableDemo{Provider: demo.Provider{}, mu: &sync.Mutex{}, seen: new([]time.Time)}
	handler := app.routes()
	now := time.Now().UTC()
	for name, value := range map[string]string{
		"junk":   "yesterday",
		"future": now.Add(time.Hour).Format(time.RFC3339),
		"old":    now.Add(-91 * 24 * time.Hour).Format(time.RFC3339),
	} {
		if recorder := doAsOf(handler, http.MethodGet, "/api/v1/count?source="+demoSource, "", value); recorder.Code != http.StatusBadRequest {
			t.Errorf("%s: want 400, got %d", name, recorder.Code)
		}
	}
}

func TestADataSourceWithoutHistoryRefusesAPinnedTime(t *testing.T) {
	handler := identityApp().routes()
	recorder := doAsOf(handler, http.MethodGet, "/api/v1/count?source="+demoSource, "", time.Now().Add(-time.Hour).UTC().Format(time.RFC3339))
	if recorder.Code != http.StatusBadRequest || !strings.Contains(recorder.Body.String(), "cannot be shown as of") {
		t.Errorf("%d %s", recorder.Code, recorder.Body.String())
	}
}

func TestAnExportKeepsThePinnedTimeUntilItIsDownloaded(t *testing.T) {
	seen := new([]time.Time)
	app := identityApp()
	app.provider = pinnableDemo{Provider: demo.Provider{}, mu: &sync.Mutex{}, seen: seen}
	handler := app.routes()
	at := time.Now().Add(-2 * time.Hour).UTC().Truncate(time.Second)
	body := `{"source":"` + demoSource + `","format":"csv","columns":["order_id"]}`
	created := doAsOf(handler, http.MethodPost, "/api/v1/exports", body, at.Format(time.RFC3339))
	if created.Code != http.StatusCreated {
		t.Fatalf("%d %s", created.Code, created.Body.String())
	}
	var ticket exportResponse
	_ = json.Unmarshal(created.Body.Bytes(), &ticket)
	// The download link carries no header; the ticket remembers the time.
	download := doAsOf(handler, http.MethodGet, "/api/v1/exports/"+ticket.ID+"/download", "", "")
	if download.Code != http.StatusOK {
		t.Fatalf("%d %s", download.Code, download.Body.String())
	}
	if len(*seen) != 1 || !(*seen)[0].Equal(at) {
		t.Errorf("the export must read as of %v, saw %v", at, *seen)
	}
}

func TestALargeExportReadsAsOfThePinnedTimeEvenWhenRunAgain(t *testing.T) {
	splitSizes(t)
	a, b, warehouse, _ := stagedInstances(t)
	warehouse.splitErr = model.ErrStagedNotSplittable
	at := time.Now().Add(-time.Hour).UTC().Truncate(time.Second).Format(time.RFC3339)
	body := `{"source":"` + demoSource + `","fileName":"Orders 2026","format":"csv","staged":true}`
	created := doAsOf(a, http.MethodPost, "/api/v1/exports", body, at)
	if created.Code != http.StatusAccepted {
		t.Fatalf("%d %s", created.Code, created.Body.String())
	}
	var job stagedExportView
	if err := json.Unmarshal(created.Body.Bytes(), &job); err != nil {
		t.Fatal(err)
	}
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true, Rows: 1000})
	stagedStatus(t, b, "ana", job.ID)
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Failed: true, Problem: "file too big"})
	// The rerun happens on a later request that carries no pinned time.
	stagedStatus(t, a, "ana", job.ID)
	if len(warehouse.pinned) != 2 || warehouse.pinned[0] != at || warehouse.pinned[1] != at {
		t.Errorf("both runs must read as of %s: %v", at, warehouse.pinned)
	}
}

func TestALargeExportNotPinnedReadsTheTableNow(t *testing.T) {
	a, _, warehouse, _ := stagedInstances(t)
	startStaged(t, a, "ana", "csv")
	if len(warehouse.pinned) != 1 || warehouse.pinned[0] != "" {
		t.Errorf("an unpinned export has no time: %v", warehouse.pinned)
	}
}

func TestAPinnedTimeGetsItsOwnCacheOwner(t *testing.T) {
	ctx := withPrincipal(context.Background(), localPrincipal)
	live := ownerFrom(ctx)
	pinned := ownerFrom(model.WithAsOf(ctx, time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)))
	if live == pinned || !strings.HasPrefix(pinned, live+"@2026-12-18T09:00:00Z") {
		t.Errorf("live %q pinned %q", live, pinned)
	}
}

func TestSnowflakeHavingNoHistoryIsExplained(t *testing.T) {
	app := identityApp()
	recorder := httptest.NewRecorder()
	app.writeProviderError(recorder, "count rows", errors.New("count Snowflake source rows: 000707 (02000): Time travel data is not available for table T."))
	if recorder.Code != http.StatusBadRequest || !strings.Contains(recorder.Body.String(), "no history for this table at that time") || strings.Contains(recorder.Body.String(), "000707") {
		t.Errorf("%d %s", recorder.Code, recorder.Body.String())
	}
}

type comparingDemo struct{ demo.Provider }

func (comparingDemo) CompareRowCounts(_ context.Context, source string, since time.Time) (model.RowCountChange, error) {
	return model.RowCountChange{Source: source, Since: since, Then: 10, Now: 12}, nil
}

func TestWhatChangedSinceTheLastLookCountsThenAndNow(t *testing.T) {
	app := identityApp()
	app.provider = comparingDemo{}
	handler := app.routes()
	since := time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)
	recorder := doAsOf(handler, http.MethodPost, "/api/v1/source-changes", `{"source":"S","since":"`+since+`"}`, "")
	var change model.RowCountChange
	_ = json.Unmarshal(recorder.Body.Bytes(), &change)
	if recorder.Code != http.StatusOK || change.Then != 10 || change.Now != 12 || change.Source != "S" {
		t.Fatalf("%d %s", recorder.Code, recorder.Body.String())
	}
	for name, body := range map[string]string{
		"no source": `{"since":"` + since + `"}`,
		"bad time":  `{"source":"S","since":"yesterday"}`,
		"future":    `{"source":"S","since":"` + time.Now().Add(time.Hour).UTC().Format(time.RFC3339) + `"}`,
	} {
		if code := doAsOf(handler, http.MethodPost, "/api/v1/source-changes", body, "").Code; code != http.StatusBadRequest {
			t.Errorf("%s: want 400, got %d", name, code)
		}
	}
	if code := doAsOf(identityApp().routes(), http.MethodPost, "/api/v1/source-changes", `{"source":"S","since":"`+since+`"}`, "").Code; code != http.StatusNotFound {
		t.Errorf("a source with no history answers 404, got %d", code)
	}
}

type diffingDemo struct {
	demo.Provider
	keys *[]string
}

func (provider diffingDemo) CompareRows(_ context.Context, source string, since time.Time, keys []string) (model.RowDiff, error) {
	*provider.keys = keys
	return model.RowDiff{Source: source, Since: since, Keys: keys, Added: 2, AddedRows: [][]any{}, RemovedRows: [][]any{}, ChangedRows: []model.ChangedRow{}}, nil
}

func TestRowDiffIsValidatedAndAnswered(t *testing.T) {
	var keys []string
	app := identityApp()
	app.provider = diffingDemo{Provider: demo.Provider{}, keys: &keys}
	handler := app.routes()
	since := time.Now().Add(-time.Hour).UTC().Format(time.RFC3339)
	good := doAsOf(handler, http.MethodPost, "/api/v1/row-diff", `{"source":"S","since":"`+since+`","keys":["id"]}`, "")
	if good.Code != http.StatusOK || !strings.Contains(good.Body.String(), `"added":2`) || len(keys) != 1 || keys[0] != "id" {
		t.Fatalf("%d %s %v", good.Code, good.Body.String(), keys)
	}
	for _, body := range []string{`{}`, `{"source":"S","since":"` + since + `"}`, `{"source":"S","since":"` + since + `","keys":["a","a"]}`, `{"source":"S","since":"yesterday","keys":["id"]}`, `{"source":"S","since":"` + time.Now().Add(-100*24*time.Hour).UTC().Format(time.RFC3339) + `","keys":["id"]}`} {
		if code := doAsOf(handler, http.MethodPost, "/api/v1/row-diff", body, "").Code; code != http.StatusBadRequest {
			t.Errorf("%s: %d", body, code)
		}
	}
	plain := identityApp()
	plain.provider = demo.Provider{}
	if code := doAsOf(plain.routes(), http.MethodPost, "/api/v1/row-diff", `{"source":"S","since":"`+since+`","keys":["id"]}`, "").Code; code != http.StatusNotFound {
		t.Errorf("a source that cannot compare rows: %d", code)
	}
}
