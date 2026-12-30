package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// stagedWarehouse stands in for Snowflake: statements finish when the test
// says so, and it records what was written, cancelled and removed.
type stagedWarehouse struct {
	demo.Provider
	mu        sync.Mutex
	next      int
	states    map[string]model.StagedQueryState
	writes    []model.StagedWrite
	cancelled []string
	removed   []string
	files     map[string][]model.StagedFile
	opened    []string
	closed    int
	splitErr  error
	numbered  []bool
	pinned    []string
}

func newStagedWarehouse() *stagedWarehouse {
	return &stagedWarehouse{states: map[string]model.StagedQueryState{}, files: map[string][]model.StagedFile{}}
}

func (warehouse *stagedWarehouse) submit() string {
	warehouse.next++
	id := fmt.Sprintf("01b2c3d4-0000-0000-0000-%012d", warehouse.next)
	warehouse.states[id] = model.StagedQueryState{}
	return id
}

// SupportsAsOf lets a test pin a large export.
func (warehouse *stagedWarehouse) SupportsAsOf() bool { return true }

func (warehouse *stagedWarehouse) StartStagedExport(ctx context.Context, _ model.QuerySpec, _ int64, numbered bool) (string, error) {
	warehouse.mu.Lock()
	defer warehouse.mu.Unlock()
	warehouse.pinned = append(warehouse.pinned, asOfText(ctx))
	warehouse.numbered = append(warehouse.numbered, numbered)
	return warehouse.submit(), nil
}

func (warehouse *stagedWarehouse) StagedQueryState(_ context.Context, id string) (model.StagedQueryState, error) {
	warehouse.mu.Lock()
	defer warehouse.mu.Unlock()
	return warehouse.states[id], nil
}

func (warehouse *stagedWarehouse) WriteStagedExport(_ context.Context, write model.StagedWrite) (string, error) {
	warehouse.mu.Lock()
	defer warehouse.mu.Unlock()
	warehouse.writes = append(warehouse.writes, write)
	if write.ToRow > 0 && !write.Numbered && warehouse.splitErr != nil {
		return "", warehouse.splitErr
	}
	return warehouse.submit(), nil
}

func (warehouse *stagedWarehouse) StagedFiles(_ context.Context, job string) ([]model.StagedFile, error) {
	warehouse.mu.Lock()
	defer warehouse.mu.Unlock()
	return warehouse.files[job], nil
}

func (warehouse *stagedWarehouse) OpenStagedFile(_ context.Context, job, name string) (io.ReadCloser, int64, error) {
	warehouse.mu.Lock()
	defer warehouse.mu.Unlock()
	warehouse.opened = append(warehouse.opened, job+"/"+name)
	content := "contents of " + name
	return &closeCounter{Reader: strings.NewReader(content), closed: &warehouse.closed}, int64(len(content)), nil
}

type closeCounter struct {
	io.Reader
	closed *int
}

func (counter *closeCounter) Close() error {
	*counter.closed++
	return nil
}

func (warehouse *stagedWarehouse) RemoveStagedFiles(_ context.Context, job string) error {
	warehouse.mu.Lock()
	defer warehouse.mu.Unlock()
	warehouse.removed = append(warehouse.removed, job)
	delete(warehouse.files, job)
	return nil
}

func (warehouse *stagedWarehouse) CancelQuery(_ context.Context, id string) error {
	warehouse.mu.Lock()
	defer warehouse.mu.Unlock()
	warehouse.cancelled = append(warehouse.cancelled, id)
	return nil
}

func (warehouse *stagedWarehouse) finish(id string, state model.StagedQueryState) {
	warehouse.mu.Lock()
	defer warehouse.mu.Unlock()
	warehouse.states[id] = state
}

// lastQuery is the newest statement submitted.
func (warehouse *stagedWarehouse) lastQuery() string {
	warehouse.mu.Lock()
	defer warehouse.mu.Unlock()
	return fmt.Sprintf("01b2c3d4-0000-0000-0000-%012d", warehouse.next)
}

// stagedInstances are two Gridline processes sharing one job repository and
// one warehouse, with a clock the test moves.
func stagedInstances(t *testing.T) (http.Handler, http.Handler, *stagedWarehouse, *time.Time) {
	t.Helper()
	warehouse := newStagedWarehouse()
	shared := newMemoryStagedRepository(100)
	clock := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	var handlers []http.Handler
	for range 2 {
		app := identityApp()
		app.provider = warehouse
		app.staged = newStagedExportStore(shared)
		app.staged.now = func() time.Time { return clock }
		app.staged.rowLimit = 1000
		store := app.staged
		t.Cleanup(store.Close)
		handlers = append(handlers, app.routes())
	}
	return handlers[0], handlers[1], warehouse, &clock
}

func startStaged(t *testing.T, handler http.Handler, person, format string) stagedExportView {
	t.Helper()
	response := do(handler, person, http.MethodPost, "/api/v1/exports", fmt.Sprintf(`{"source":"`+demoSource+`","fileName":"Orders 2026","format":%q,"staged":true}`, format))
	if response.Code != http.StatusAccepted {
		t.Fatalf("start: %d %s", response.Code, response.Body.String())
	}
	var view stagedExportView
	if err := json.Unmarshal(response.Body.Bytes(), &view); err != nil {
		t.Fatal(err)
	}
	return view
}

func stagedStatus(t *testing.T, handler http.Handler, person, id string) stagedExportView {
	t.Helper()
	response := do(handler, person, http.MethodGet, "/api/v1/export-jobs/"+id, "")
	if response.Code != http.StatusOK {
		t.Fatalf("status: %d %s", response.Code, response.Body.String())
	}
	var view stagedExportView
	if err := json.Unmarshal(response.Body.Bytes(), &view); err != nil {
		t.Fatal(err)
	}
	return view
}

func TestAStagedExportRunsQueryThenCopyAcrossInstances(t *testing.T) {
	a, b, warehouse, _ := stagedInstances(t)
	job := startStaged(t, a, "ana", "parquet")
	if job.Status != "preparing" || job.FileName != "Orders-2026.parquet" || job.RowLimit != 1000 {
		t.Fatalf("job = %+v", job)
	}
	if strings.Contains(fmt.Sprint(do(a, "ana", http.MethodGet, "/api/v1/export-jobs/"+job.ID, "").Body), "01b2c3d4") {
		t.Fatal("query ids must not reach the browser")
	}
	query := warehouse.lastQuery()
	// The query asked for one row more than the limit, and got it: cut short.
	warehouse.finish(query, model.StagedQueryState{Done: true, Rows: 1001})
	if view := stagedStatus(t, b, "ana", job.ID); view.Status != "preparing" || view.Rows != 1000 || !view.Truncated {
		t.Fatalf("after the query: %+v", view)
	}
	if len(warehouse.writes) != 1 || warehouse.writes[0].ResultID != query || warehouse.writes[0].FileName != "Orders-2026.parquet" {
		t.Fatalf("writes = %+v", warehouse.writes)
	}
	// Asking again while the copy runs does not start another.
	stagedStatus(t, a, "ana", job.ID)
	if len(warehouse.writes) != 1 {
		t.Fatalf("one copy only, got %d", len(warehouse.writes))
	}
	warehouse.files[job.ID] = []model.StagedFile{{Name: "Orders-2026.parquet", Size: 4096}}
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true})
	view := stagedStatus(t, a, "ana", job.ID)
	if view.Status != "ready" || view.Size != 4096 || len(view.Files) != 1 {
		t.Fatalf("ready = %+v", view)
	}
}

func TestAStagedExportExactlyAtTheLimitIsComplete(t *testing.T) {
	a, _, warehouse, _ := stagedInstances(t)
	job := startStaged(t, a, "ana", "csv")
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true, Rows: 1000})
	if view := stagedStatus(t, a, "ana", job.ID); view.Rows != 1000 || view.Truncated {
		t.Fatalf("exactly the limit is every row: %+v", view)
	}
}

func TestSomeoneElsesStagedExportIsNotFound(t *testing.T) {
	a, _, warehouse, _ := stagedInstances(t)
	job := startStaged(t, a, "ana", "csv")
	for _, request := range []struct{ method, path string }{
		{http.MethodGet, "/api/v1/export-jobs/" + job.ID},
		{http.MethodDelete, "/api/v1/export-jobs/" + job.ID},
	} {
		if response := do(a, "ben", request.method, request.path, ""); response.Code != http.StatusNotFound {
			t.Fatalf("%s as someone else: %d", request.method, response.Code)
		}
	}
	list := do(a, "ben", http.MethodGet, "/api/v1/export-jobs", "")
	if list.Code != http.StatusOK || strings.Contains(list.Body.String(), job.ID) {
		t.Fatalf("list: %d %s", list.Code, list.Body.String())
	}
	if len(warehouse.cancelled) != 0 || len(warehouse.removed) != 0 {
		t.Fatal("nothing of ana's may be touched")
	}
}

func TestRemovingARunningStagedExportCancelsIt(t *testing.T) {
	a, _, warehouse, _ := stagedInstances(t)
	job := startStaged(t, a, "ana", "csv")
	if response := do(a, "ana", http.MethodDelete, "/api/v1/export-jobs/"+job.ID, ""); response.Code != http.StatusNoContent {
		t.Fatalf("delete: %d %s", response.Code, response.Body.String())
	}
	if len(warehouse.cancelled) != 1 || len(warehouse.removed) != 1 || warehouse.removed[0] != job.ID {
		t.Fatalf("cancelled = %v removed = %v", warehouse.cancelled, warehouse.removed)
	}
	if response := do(a, "ana", http.MethodGet, "/api/v1/export-jobs/"+job.ID, ""); response.Code != http.StatusNotFound {
		t.Fatalf("a removed export: %d", response.Code)
	}
}

func TestAFailedStagedQueryReportsAPlainMessage(t *testing.T) {
	a, _, warehouse, _ := stagedInstances(t)
	job := startStaged(t, a, "ana", "csv")
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Failed: true, Problem: "SQL compilation error: secret detail"})
	view := stagedStatus(t, a, "ana", job.ID)
	if view.Status != "failed" || view.Problem != stagedQueryFailed || strings.Contains(view.Problem, "secret") {
		t.Fatalf("failed = %+v", view)
	}
}

func TestAStagedExportPastItsTimeLimitIsStopped(t *testing.T) {
	a, _, warehouse, clock := stagedInstances(t)
	job := startStaged(t, a, "ana", "csv")
	*clock = clock.Add(61 * time.Minute)
	view := stagedStatus(t, a, "ana", job.ID)
	if view.Status != "failed" || !strings.Contains(view.Problem, "60 minutes") || len(warehouse.cancelled) != 1 {
		t.Fatalf("view = %+v cancelled = %v", view, warehouse.cancelled)
	}
}

func TestStagedExportLimitsPerPerson(t *testing.T) {
	a, _, warehouse, _ := stagedInstances(t)
	startStaged(t, a, "ana", "csv")
	startStaged(t, a, "ana", "csv")
	third := do(a, "ana", http.MethodPost, "/api/v1/exports", `{"source":"`+demoSource+`","format":"csv","staged":true}`)
	if third.Code != http.StatusTooManyRequests {
		t.Fatalf("a third running export: %d %s", third.Code, third.Body.String())
	}
	startStaged(t, a, "ben", "csv")
	// Finished ones count only towards the kept limit.
	for id := range warehouse.states {
		warehouse.finish(id, model.StagedQueryState{Failed: true})
	}
	do(a, "ana", http.MethodGet, "/api/v1/export-jobs", "")
	startStaged(t, a, "ana", "csv")
}

func TestExpiredStagedExportsAreRemovedAsTheirOwner(t *testing.T) {
	a, _, warehouse, clock := stagedInstances(t)
	job := startStaged(t, a, "ana", "csv")
	*clock = clock.Add(25 * time.Hour)
	if response := do(a, "ana", http.MethodGet, "/api/v1/export-jobs/"+job.ID, ""); response.Code != http.StatusNotFound {
		t.Fatalf("an expired export: %d", response.Code)
	}
	list := do(a, "ana", http.MethodGet, "/api/v1/export-jobs", "")
	if list.Code != http.StatusOK || strings.Contains(list.Body.String(), job.ID) || len(warehouse.removed) != 1 {
		t.Fatalf("list: %s removed = %v", list.Body.String(), warehouse.removed)
	}
}

func TestTheLargeExportRowLimitStartsAtTheStreamLimitAndMayBeRaised(t *testing.T) {
	repository := func() model.StagedExportRepository { return newMemoryStagedRepository(10) }
	t.Setenv("GRIDLINE_EXPORT_STAGED_MAX_ROWS", "")
	if got := newStagedExportStore(repository()).rowLimit; got != model.MaxExportRowLimit {
		t.Fatalf("default large export limit = %d, want %d", got, model.MaxExportRowLimit)
	}
	t.Setenv("GRIDLINE_EXPORT_STAGED_MAX_ROWS", "100000000")
	if got := newStagedExportStore(repository()).rowLimit; got != 100_000_000 {
		t.Fatalf("raised limit = %d, want 100000000", got)
	}
	t.Setenv("GRIDLINE_EXPORT_STAGED_MAX_ROWS", "5000000000")
	if got := newStagedExportStore(repository()).rowLimit; got != model.MaxStagedExportRowLimit {
		t.Fatalf("limit above the ceiling = %d, want %d", got, model.MaxStagedExportRowLimit)
	}
	// Streamed exports keep their own ceiling.
	t.Setenv("GRIDLINE_EXPORT_MAX_ROWS", "100000000")
	if got := newExportStore().rowLimit; got != model.MaxExportRowLimit {
		t.Fatalf("streamed export limit = %d, want %d", got, model.MaxExportRowLimit)
	}
}

func TestTheSweeperRemovesExpiredExportsWithOneConnection(t *testing.T) {
	warehouse := newStagedWarehouse()
	store := newStagedExportStore(newMemoryStagedRepository(10))
	clock := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	store.now = func() time.Time { return clock }
	job, err := store.start(context.Background(), warehouse, "local", "", "", model.QuerySpec{Source: "orders"}, nil, nil, "orders.csv", "csv", model.StagedExport{})
	if err != nil {
		t.Fatal(err)
	}
	only := func(string) model.StagedExporter { return warehouse }
	store.sweep(only)
	if len(warehouse.removed) != 0 {
		t.Fatal("nothing has expired yet")
	}
	clock = clock.Add(stagedKeepFor)
	store.sweep(only)
	if len(warehouse.removed) != 1 || warehouse.removed[0] != job.ID {
		t.Fatalf("removed = %v", warehouse.removed)
	}
}

// readyStaged runs a job to the end with one file.
func readyStaged(t *testing.T, handler http.Handler, warehouse *stagedWarehouse, person string) stagedExportView {
	t.Helper()
	job := startStaged(t, handler, person, "csv")
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true, Rows: 10})
	stagedStatus(t, handler, person, job.ID)
	warehouse.files[job.ID] = []model.StagedFile{{Name: "Orders-2026.csv", Size: 100}}
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true})
	if view := stagedStatus(t, handler, person, job.ID); view.Status != "ready" {
		t.Fatalf("not ready: %+v", view)
	}
	return job
}

func TestAReadyStagedExportDownloadsOnAnyInstance(t *testing.T) {
	a, b, warehouse, _ := stagedInstances(t)
	job := readyStaged(t, a, warehouse, "ana")
	response := do(b, "ana", http.MethodGet, "/api/v1/export-jobs/"+job.ID+"/files/Orders-2026.csv", "")
	if response.Code != http.StatusOK || response.Body.String() != "contents of Orders-2026.csv" {
		t.Fatalf("download: %d %s", response.Code, response.Body.String())
	}
	header := response.Header()
	if header.Get("Content-Type") != "text/csv; charset=utf-8" || header.Get("Content-Disposition") != `attachment; filename="Orders-2026.csv"` ||
		header.Get("Content-Length") != "27" || header.Get("Cache-Control") != "no-store" {
		t.Fatalf("headers = %v", header)
	}
	if len(warehouse.opened) != 1 || warehouse.opened[0] != job.ID+"/Orders-2026.csv" || warehouse.closed != 1 {
		t.Fatalf("opened = %v closed = %d", warehouse.opened, warehouse.closed)
	}
	// The file stays until it expires or is removed, so the download can be
	// repeated.
	if len(warehouse.removed) != 0 {
		t.Fatalf("removed = %v", warehouse.removed)
	}
	if again := do(a, "ana", http.MethodGet, "/api/v1/export-jobs/"+job.ID+"/files/Orders-2026.csv", ""); again.Code != http.StatusOK {
		t.Fatalf("again: %d", again.Code)
	}
}

func TestOnlyTheOwnerDownloadsOnlyListedFilesOfReadyExports(t *testing.T) {
	a, _, warehouse, clock := stagedInstances(t)
	running := startStaged(t, a, "ana", "csv")
	ready := readyStaged(t, a, warehouse, "ana")
	for _, request := range []struct {
		person, path string
	}{
		{"ben", "/api/v1/export-jobs/" + ready.ID + "/files/Orders-2026.csv"},
		{"ana", "/api/v1/export-jobs/" + ready.ID + "/files/other.csv"},
		{"ana", "/api/v1/export-jobs/" + ready.ID + "/files/..%2F..%2Fsecret.csv"},
		{"ana", "/api/v1/export-jobs/" + running.ID + "/files/Orders-2026.csv"},
		{"ana", "/api/v1/export-jobs/not-an-id/files/Orders-2026.csv"},
	} {
		if response := do(a, request.person, http.MethodGet, request.path, ""); response.Code != http.StatusNotFound {
			t.Fatalf("%s %s: %d", request.person, request.path, response.Code)
		}
	}
	*clock = clock.Add(stagedKeepFor)
	if response := do(a, "ana", http.MethodGet, "/api/v1/export-jobs/"+ready.ID+"/files/Orders-2026.csv", ""); response.Code != http.StatusNotFound {
		t.Fatalf("expired: %d", response.Code)
	}
	if len(warehouse.opened) != 0 {
		t.Fatalf("nothing may be read: %v", warehouse.opened)
	}
}

func TestStagedDownloadsAreBoundedPerInstance(t *testing.T) {
	warehouse := newStagedWarehouse()
	app := identityApp()
	app.provider = warehouse
	app.staged = newStagedExportStore(newMemoryStagedRepository(10))
	t.Cleanup(app.staged.Close)
	handler := app.routes()
	job := readyStaged(t, handler, warehouse, "ana")
	for range stagedDownloadsAtOnce {
		app.staged.downloads <- struct{}{}
	}
	response := do(handler, "ana", http.MethodGet, "/api/v1/export-jobs/"+job.ID+"/files/Orders-2026.csv", "")
	if response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), "try again") {
		t.Fatalf("a full instance: %d %s", response.Code, response.Body.String())
	}
}

func TestStagedExportRequestsAreChecked(t *testing.T) {
	a, _, _, _ := stagedInstances(t)
	pivot := `"pivot":{"source":"` + demoSource + `","rows":["status"],"columns":[],"measures":[{"function":"count"}],"limit":500}`
	for body, want := range map[string]string{
		`{"source":"` + demoSource + `","format":"xlsx","staged":true}`:                      "written as CSV, TSV",
		`{"format":"csv",` + pivot + `,"staged":true}`:                                       "pivot is exported directly",
		`{"source":"` + demoSource + `","format":"csv","staged":true,"columns":["missing"]}`: "missing",
	} {
		response := do(a, "ana", http.MethodPost, "/api/v1/exports", body)
		if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), want) {
			t.Fatalf("%s: %d %s", body, response.Code, response.Body.String())
		}
	}
	if response := do(a, "ana", http.MethodGet, "/api/v1/export-jobs/not-an-id", ""); response.Code != http.StatusNotFound {
		t.Fatalf("bad id: %d", response.Code)
	}
}

func TestStagedExportsAreOffUnlessTurnedOn(t *testing.T) {
	app := identityApp()
	handler := app.routes()
	if response := do(handler, "ana", http.MethodPost, "/api/v1/exports", `{"source":"`+demoSource+`","format":"csv","staged":true}`); response.Code != http.StatusNotFound {
		t.Fatalf("staged while off: %d", response.Code)
	}
	if response := do(handler, "ana", http.MethodGet, "/api/v1/export-jobs", ""); response.Code != http.StatusNotFound {
		t.Fatalf("list while off: %d", response.Code)
	}
}

// splitSizes makes parts small enough to follow in a test, and puts the sizes
// back afterwards.
func splitSizes(t *testing.T) {
	t.Helper()
	minRows, first, minPart := stagedSplitMinRows, stagedFirstPartRows, stagedMinPartRows
	stagedSplitMinRows, stagedFirstPartRows, stagedMinPartRows = 100, 400, 100
	t.Cleanup(func() { stagedSplitMinRows, stagedFirstPartRows, stagedMinPartRows = minRows, first, minPart })
}

// failedSingleFile runs a job to the point where its one-file write has failed.
func failedSingleFile(t *testing.T, a, b http.Handler, warehouse *stagedWarehouse) stagedExportView {
	t.Helper()
	job := startStaged(t, a, "ana", "csv")
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true, Rows: 1000})
	stagedStatus(t, b, "ana", job.ID)
	if len(warehouse.writes) != 1 || warehouse.writes[0].ToRow != 0 {
		t.Fatalf("the first write is one file: %+v", warehouse.writes)
	}
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Failed: true, Problem: "file too big"})
	return job
}

func TestAResultTooBigForOneFileIsWrittenAsOrderedParts(t *testing.T) {
	splitSizes(t)
	a, b, warehouse, _ := stagedInstances(t)
	job := failedSingleFile(t, a, b, warehouse)

	// The failed single file is dropped and part 1 starts, on whichever instance asks.
	if view := stagedStatus(t, a, "ana", job.ID); view.Status != "preparing" {
		t.Fatalf("a failed single file starts parts, not a failure: %+v", view)
	}
	if len(warehouse.writes) != 2 {
		t.Fatalf("writes = %+v", warehouse.writes)
	}
	first := warehouse.writes[1]
	if first.FromRow != 0 || first.ToRow != 400 || first.FileName != "Orders-2026-part-001.csv" || first.ResultID != warehouse.writes[0].ResultID {
		t.Fatalf("part 1 = %+v", first)
	}
	if len(warehouse.removed) != 1 {
		t.Fatalf("the failed file was not removed: %v", warehouse.removed)
	}

	// Asking again, on the other instance, does not start a second copy of the part.
	stagedStatus(t, b, "ana", job.ID)
	if len(warehouse.writes) != 2 {
		t.Fatalf("one copy per part, got %d", len(warehouse.writes))
	}

	warehouse.files[job.ID] = []model.StagedFile{{Name: "Orders-2026-part-001.csv", Size: 4000}}
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true})
	if view := stagedStatus(t, b, "ana", job.ID); view.Status != "preparing" {
		t.Fatalf("rows are left: %+v", view)
	}
	second := warehouse.writes[2]
	if second.FromRow != 400 || second.ToRow != 1000 || second.FileName != "Orders-2026-part-002.csv" {
		t.Fatalf("part 2 continues where part 1 stopped: %+v", second)
	}

	warehouse.files[job.ID] = []model.StagedFile{{Name: "Orders-2026-part-001.csv", Size: 4000}, {Name: "Orders-2026-part-002.csv", Size: 6000}}
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true})
	view := stagedStatus(t, a, "ana", job.ID)
	if view.Status != "ready" || len(view.Files) != 2 || view.Size != 10000 || view.Rows != 1000 {
		t.Fatalf("ready = %+v", view)
	}
	if len(warehouse.writes) != 3 {
		t.Fatalf("no copy after the last part: %d", len(warehouse.writes))
	}
}

func TestAFailedPartIsRetriedOnceAtHalfTheSize(t *testing.T) {
	splitSizes(t)
	a, b, warehouse, _ := stagedInstances(t)
	job := failedSingleFile(t, a, b, warehouse)
	stagedStatus(t, a, "ana", job.ID)
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Failed: true, Problem: "still too big"})
	stagedStatus(t, b, "ana", job.ID)
	if len(warehouse.writes) != 3 {
		t.Fatalf("writes = %+v", warehouse.writes)
	}
	retry := warehouse.writes[2]
	if retry.FromRow != 0 || retry.ToRow != 200 || retry.FileName != "Orders-2026-part-001.csv" {
		t.Fatalf("the same part at half the rows: %+v", retry)
	}
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Failed: true, Problem: "still too big"})
	view := stagedStatus(t, a, "ana", job.ID)
	if view.Status != "failed" || view.Problem != stagedWriteFailed {
		t.Fatalf("a second failure ends the job: %+v", view)
	}
	if len(warehouse.writes) != 3 {
		t.Fatalf("no third attempt: %d", len(warehouse.writes))
	}
}

func TestAResultWithoutARowOrderIsRunAgainWithARowNumber(t *testing.T) {
	splitSizes(t)
	a, b, warehouse, _ := stagedInstances(t)
	warehouse.splitErr = model.ErrStagedNotSplittable
	job := failedSingleFile(t, a, b, warehouse)
	// Without a row number a part could repeat or miss rows, so the query is
	// run again with one, and only then written in parts.
	if view := stagedStatus(t, a, "ana", job.ID); view.Status != "preparing" {
		t.Fatalf("running the query again: %+v, writes %d", view, len(warehouse.writes))
	}
	if len(warehouse.numbered) != 2 || warehouse.numbered[0] || !warehouse.numbered[1] {
		t.Fatalf("the second run is numbered: %v", warehouse.numbered)
	}
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true, Rows: 1001})
	stagedStatus(t, b, "ana", job.ID)
	// writes[1] is the part the warehouse refused for want of a row number.
	if len(warehouse.writes) != 3 || warehouse.writes[2].ToRow != 400 || !warehouse.writes[2].Numbered || warehouse.writes[2].FileName != "Orders-2026-part-001.csv" {
		t.Fatalf("part 1 of the numbered result: %+v", warehouse.writes)
	}
	if len(warehouse.removed) != 1 {
		t.Fatalf("the failed file is removed once: %v", warehouse.removed)
	}
}

func TestARowNumberIsAddedOnlyOnce(t *testing.T) {
	splitSizes(t)
	a, b, warehouse, _ := stagedInstances(t)
	warehouse.splitErr = model.ErrStagedNotSplittable
	job := failedSingleFile(t, a, b, warehouse)
	stagedStatus(t, a, "ana", job.ID)
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Failed: true, Problem: "query failed"})
	if view := stagedStatus(t, a, "ana", job.ID); view.Status != "failed" {
		t.Fatalf("a failed numbered query fails the job: %+v", view)
	}
}

func TestASmallResultThatFailsToWriteIsNotRetriedAsParts(t *testing.T) {
	splitSizes(t)
	stagedSplitMinRows = 5000
	a, b, warehouse, _ := stagedInstances(t)
	job := failedSingleFile(t, a, b, warehouse)
	if view := stagedStatus(t, a, "ana", job.ID); view.Status != "failed" || len(warehouse.writes) != 1 {
		t.Fatalf("%+v, writes %d", view, len(warehouse.writes))
	}
}

func TestPartFileNamesAndSizes(t *testing.T) {
	if got := stagedPartFileName("Orders-2026.csv", 7); got != "Orders-2026-part-007.csv" {
		t.Fatalf("name = %s", got)
	}
	if got := nextPartRows(0, 0); got != stagedFirstPartRows {
		t.Fatalf("without data the first size is used, got %d", got)
	}
	// 1 KB a row: 3 GiB holds about three million rows.
	if got := nextPartRows(1_000_000, 1_000_000*1024); got < 3_100_000 || got > 3_200_000 {
		t.Fatalf("rows = %d", got)
	}
	if got := nextPartRows(10, 10<<30); got != stagedMinPartRows {
		t.Fatalf("huge rows are floored, got %d", got)
	}
}

func probeSizes(t *testing.T) {
	t.Helper()
	minRows, rows, limit := stagedProbeMinRows, stagedProbeRows, stagedProbeLimit
	stagedProbeMinRows, stagedProbeRows, stagedProbeLimit = 500, 100, 10000
	t.Cleanup(func() { stagedProbeMinRows, stagedProbeRows, stagedProbeLimit = minRows, rows, limit })
}

// probedJob runs a job to the point where its sample has been written and
// weighed at sampleBytes.
func probedJob(t *testing.T, a, b http.Handler, warehouse *stagedWarehouse, sampleBytes int64) stagedExportView {
	t.Helper()
	job := startStaged(t, a, "ana", "csv")
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true, Rows: 1000})
	stagedStatus(t, b, "ana", job.ID)
	if len(warehouse.writes) != 1 || warehouse.writes[0].ToRow != 100 || warehouse.writes[0].FileName != "Orders-2026-probe.csv" {
		t.Fatalf("a large result is sampled first: %+v", warehouse.writes)
	}
	warehouse.files[job.ID] = []model.StagedFile{{Name: "Orders-2026-probe.csv", Size: sampleBytes}}
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true})
	return job
}

func TestARowSizeSampleSendsAResultThatWillNotFitStraightToParts(t *testing.T) {
	probeSizes(t)
	a, b, warehouse, _ := stagedInstances(t)
	job := probedJob(t, a, b, warehouse, 5000) // 50 bytes a row: 50,000 bytes in all, over the limit
	if view := stagedStatus(t, a, "ana", job.ID); view.Status != "preparing" {
		t.Fatalf("%+v", view)
	}
	if len(warehouse.removed) != 1 {
		t.Fatalf("the sample is removed once: %v", warehouse.removed)
	}
	if len(warehouse.writes) != 2 || warehouse.writes[1].FileName != "Orders-2026-part-001.csv" || warehouse.writes[1].FromRow != 0 {
		t.Fatalf("part one starts after the sample: %+v", warehouse.writes)
	}
	// The other instance sees the job as already moved on.
	stagedStatus(t, b, "ana", job.ID)
	if len(warehouse.writes) != 2 || len(warehouse.removed) != 1 {
		t.Fatalf("one winner: writes %d, removed %v", len(warehouse.writes), warehouse.removed)
	}
}

func TestARowSizeSampleLetsAResultThatFitsBeWrittenAsOneFile(t *testing.T) {
	probeSizes(t)
	a, b, warehouse, _ := stagedInstances(t)
	job := probedJob(t, a, b, warehouse, 500) // 5 bytes a row: 5,000 bytes in all
	stagedStatus(t, a, "ana", job.ID)
	if len(warehouse.writes) != 2 || warehouse.writes[1].FileName != "Orders-2026.csv" || warehouse.writes[1].ToRow != 0 {
		t.Fatalf("one file after the sample: %+v", warehouse.writes)
	}
	if len(warehouse.removed) != 1 {
		t.Fatalf("the sample is removed: %v", warehouse.removed)
	}
}

func TestAFailedSampleStillWritesOneFile(t *testing.T) {
	probeSizes(t)
	a, b, warehouse, _ := stagedInstances(t)
	job := startStaged(t, a, "ana", "csv")
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true, Rows: 1000})
	stagedStatus(t, b, "ana", job.ID)
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Failed: true, Problem: "sample failed"})
	if view := stagedStatus(t, a, "ana", job.ID); view.Status != "preparing" {
		t.Fatalf("%+v", view)
	}
	if len(warehouse.writes) != 2 || warehouse.writes[1].FileName != "Orders-2026.csv" {
		t.Fatalf("writes: %+v", warehouse.writes)
	}
}

func TestAResultWithNoRowOrderIsNotSampled(t *testing.T) {
	probeSizes(t)
	a, b, warehouse, _ := stagedInstances(t)
	warehouse.splitErr = model.ErrStagedNotSplittable
	job := startStaged(t, a, "ana", "csv")
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true, Rows: 1000})
	stagedStatus(t, b, "ana", job.ID)
	// The sample could not be cut, so the one file is written at once.
	if len(warehouse.writes) != 2 || warehouse.writes[1].FileName != "Orders-2026.csv" || warehouse.writes[1].ToRow != 0 {
		t.Fatalf("writes: %+v", warehouse.writes)
	}
}

func TestAReadyStagedExportHasARecordOfWhereItCameFrom(t *testing.T) {
	a, b, warehouse, _ := stagedInstances(t)
	job := startStaged(t, a, "ana", "csv")
	// Not ready yet: no record.
	if response := do(a, "ana", http.MethodGet, "/api/v1/export-jobs/"+job.ID+"/record", ""); response.Code != http.StatusConflict {
		t.Fatalf("a preparing export has no record yet: %d %s", response.Code, response.Body.String())
	}
	query := warehouse.lastQuery()
	warehouse.finish(query, model.StagedQueryState{Done: true, Rows: 1001})
	stagedStatus(t, b, "ana", job.ID)
	warehouse.files[job.ID] = []model.StagedFile{{Name: "Orders-2026.csv", Size: 4096}}
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true})
	if view := stagedStatus(t, a, "ana", job.ID); view.Status != "ready" {
		t.Fatalf("ready = %+v", view)
	}
	response := do(b, "ana", http.MethodGet, "/api/v1/export-jobs/"+job.ID+"/record", "")
	if response.Code != http.StatusOK || !strings.HasPrefix(response.Header().Get("Content-Type"), "text/plain") {
		t.Fatalf("record: %d %s", response.Code, response.Header().Get("Content-Type"))
	}
	if disposition := response.Header().Get("Content-Disposition"); !strings.Contains(disposition, "Orders-2026-record.txt") {
		t.Fatalf("the note is named after the export: %s", disposition)
	}
	note := response.Body.String()
	for _, want := range []string{
		"Record of Orders-2026.csv", "Exported by", "ana", "Source", demoSource, "Table read as of", "the time of export (not pinned)",
		"Prepared in", "Rows written", "1000", "All matching rows included", "no: stopped at the row limit",
		"Warehouse query ID", query, "File 1", "Orders-2026.csv (4096 bytes)",
	} {
		if !strings.Contains(note, want) {
			t.Errorf("the record should say %q:\n%s", want, note)
		}
	}
	// The record is the owner's alone, and carries no credentials.
	if other := do(a, "bo", http.MethodGet, "/api/v1/export-jobs/"+job.ID+"/record", ""); other.Code != http.StatusNotFound {
		t.Fatalf("someone else's record: %d", other.Code)
	}
}

func TestAStagedExportsRecordNamesTheHiddenColumns(t *testing.T) {
	a, b, warehouse, _ := stagedInstances(t)
	body := `{"source":"` + demoSource + `","fileName":"Orders 2026","format":"csv","staged":true,"columns":["order_id","region"],"hiddenColumns":["net_sales"],"notesLeftOut":2}`
	response := do(a, "ana", http.MethodPost, "/api/v1/exports", body)
	var job stagedExportView
	if response.Code != http.StatusAccepted || json.Unmarshal(response.Body.Bytes(), &job) != nil {
		t.Fatalf("start: %d %s", response.Code, response.Body.String())
	}
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true, Rows: 10})
	stagedStatus(t, b, "ana", job.ID)
	warehouse.files[job.ID] = []model.StagedFile{{Name: "Orders-2026.csv", Size: 1}}
	warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true})
	stagedStatus(t, a, "ana", job.ID)
	note := do(b, "ana", http.MethodGet, "/api/v1/export-jobs/"+job.ID+"/record", "").Body.String()
	for _, want := range []string{"Hidden columns not in the file", "Net sales: hidden on the sheet", "Cell notes not in the file", "Order ID, Region"} {
		if !strings.Contains(note, want) {
			t.Errorf("the record should say %q:\n%s", want, note)
		}
	}
}

func TestARecordNoteLinesUpItsValuesAndNamesTheFile(t *testing.T) {
	note := recordNote("a.csv", [][2]string{{"Rows written", "5"}, {"Source", "DB.S.T"}})
	if note != "Record of a.csv\r\n\r\nRows written  5\r\nSource        DB.S.T\r\n" {
		t.Fatalf("note = %q", note)
	}
	for name, want := range map[string]string{"report.csv": "report-record.txt", "Orders-2026.parquet": "Orders-2026-record.txt", "noext": "noext-record.txt", "": "export-record.txt"} {
		if got := recordFileName(name); got != want {
			t.Errorf("recordFileName(%q) = %q, want %q", name, got, want)
		}
	}
}
