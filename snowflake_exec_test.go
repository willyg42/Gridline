package main

import (
	"context"
	"database/sql/driver"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestQueryCurrentSeekReturnsPageAndCursor(t *testing.T) {
	db, fake := newFakeDatabase(t, fakeResponse{
		match: `FROM "DB"."S"."ORDERS"`, columns: []string{"Region", "OrderId"},
		rows: [][]driver.Value{{"West", "A1"}, {"East", "A2"}, {"West", "A3"}},
	})
	provider := seekTestProvider()
	provider.db = db
	page, err := provider.queryCurrent(context.Background(), QuerySpec{Columns: []string{"Region"}, Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Rows) != 2 || len(page.RowIDs) != 2 || page.Rows[0]["Region"] != "West" {
		t.Fatalf("rows = %#v ids = %#v", page.Rows, page.RowIDs)
	}
	if _, selected := page.Rows[0]["OrderId"]; selected {
		t.Fatal("the key column is fetched for the cursor but must not be returned as a visible column")
	}
	if page.RowIDs[0] == page.RowIDs[1] || page.RowIDs[0] == "" {
		t.Fatalf("row ids must be distinct and non-empty: %v", page.RowIDs)
	}
	cursor, err := decodeSnowflakeCursor(page.NextCursor)
	// Sorting by the key itself needs no tie-breaker: the key is the sort value.
	if err != nil || len(cursor.TieValues) != 0 || cursor.SortValue != "A2" {
		t.Fatalf("next cursor = %+v err = %v", cursor, err)
	}
	if got := fake.lastCall().argValues(); got[len(got)-1] != int64(3) {
		t.Fatalf("the look-ahead row must be requested, args = %#v", got)
	}
	if page.QueryID != "unavailable" {
		t.Fatalf("query id = %q", page.QueryID)
	}
	if !strings.Contains(page.SQL, `FROM "DB"."S"."ORDERS"`) || strings.Contains(page.SQL, "?") || !strings.HasSuffix(strings.TrimSpace(page.SQL), "LIMIT 3") {
		t.Fatalf("the page should report readable SQL with its arguments inlined: %s", page.SQL)
	}
}

func TestQueryCurrentSeekLastPageHasNoNextCursor(t *testing.T) {
	db, _ := newFakeDatabase(t, fakeResponse{match: "ORDERS", columns: []string{"Region", "OrderId"}, rows: [][]driver.Value{{"West", "A1"}}})
	provider := seekTestProvider()
	provider.db = db
	page, err := provider.queryCurrent(context.Background(), QuerySpec{Columns: []string{"Region"}, Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if page.NextCursor != "" || len(page.Rows) != 1 {
		t.Fatalf("page = %+v", page)
	}
}

func TestQueryCurrentSeekRejectsDuplicateKeys(t *testing.T) {
	db, _ := newFakeDatabase(t, fakeResponse{match: "ORDERS", columns: []string{"Region", "OrderId"}, rows: [][]driver.Value{{"West", "A1"}, {"East", "A1"}}})
	provider := seekTestProvider()
	provider.db = db
	if _, err := provider.queryCurrent(context.Background(), QuerySpec{Columns: []string{"Region"}, Limit: 5}); err == nil {
		t.Fatal("a non-unique configured key would corrupt paging and must be reported")
	}
}

func TestQueryCurrentOffsetPathPagesWithoutAKey(t *testing.T) {
	db, fake := newFakeDatabase(t, fakeResponse{
		match: "OFFSET", columns: []string{"Region"}, rows: [][]driver.Value{{"A"}, {"B"}, {"C"}},
	})
	provider := seekTestProvider()
	provider.db = db
	provider.cursorColumns = nil
	spec := QuerySpec{Columns: []string{"Region"}, Limit: 2, Cursor: encodeSnowflakeCursor(snowflakeCursor{Offset: 4})}
	page, err := provider.queryCurrent(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Rows) != 2 {
		t.Fatalf("rows = %#v", page.Rows)
	}
	next, _ := decodeSnowflakeCursor(page.NextCursor)
	previous, _ := decodeSnowflakeCursor(page.PreviousCursor)
	if next.Offset != 6 || previous.Offset != 2 {
		t.Fatalf("next offset = %d, previous offset = %d", next.Offset, previous.Offset)
	}
	if page.RowIDs[0] != "offset:4" || page.RowIDs[1] != "offset:5" {
		t.Fatalf("row ids = %v", page.RowIDs)
	}
	if !strings.Contains(fake.lastCall().query, "LIMIT ? OFFSET ?") {
		t.Fatalf("query = %s", fake.lastCall().query)
	}
}

func TestSearchWithoutSearchColumnsIsRefused(t *testing.T) {
	provider := seekTestProvider()
	provider.searchColumns = nil
	if _, err := provider.queryCurrent(context.Background(), QuerySpec{Search: "x", Limit: 5}); err == nil {
		t.Fatal("search must be disabled when no search columns are configured")
	}
}

func TestAggregateExecutesAndMarksTruncation(t *testing.T) {
	db, fake := newFakeDatabase(t, fakeResponse{
		match: "GROUP BY", columns: []string{"REGION", "__measure_0"},
		rows: [][]driver.Value{{"Central", int64(10)}, {"East", int64(7)}, {"West", int64(3)}},
	})
	provider := pivotTestProvider(db)
	provider.searchColumns = []snowflakeColumn{provider.columns[0]}
	result, err := provider.Aggregate(context.Background(), AggregateSpec{
		Dimensions: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: 2, Search: "50%",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Rows) != 2 || !result.Truncated || result.Rows[0]["region"] != "Central" {
		t.Fatalf("result = %+v", result)
	}
	if args := fake.lastCall().argValues(); args[0] != "50!%" || args[1] != "50!%" {
		t.Fatalf("search must be bound escaped, args = %#v", args)
	}
}

func TestPivotExecutesThroughTheProvider(t *testing.T) {
	db, _ := newFakeDatabase(t, fakeResponse{
		match: "GROUPING SETS", columns: []string{"REGION", "STATUS", "__measure_0", "__grouping_id"},
		rows: [][]driver.Value{
			{"Central", "Strong", int64(10), int64(0)},
			{nil, nil, int64(10), int64(3)},
		},
	})
	provider := pivotTestProvider(db)
	result, err := provider.Pivot(context.Background(), PivotSpec{
		Rows: []string{"region"}, Columns: []string{"status"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: 100,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Leaf.Rows) != 1 || len(result.GrandTotal.Rows) != 1 {
		t.Fatalf("result = %+v", result)
	}
}

func TestDistinctValuesBindsEscapedSearchInSqlOrder(t *testing.T) {
	db, fake := newFakeDatabase(t, fakeResponse{
		match: "VALUE_COUNT", columns: []string{"VALUE", "VALUE_COUNT"},
		rows: [][]driver.Value{{"Central", int64(10)}, {"East", int64(5)}, {"West", int64(1)}},
	})
	provider := pivotTestProvider(db)
	result, err := provider.DistinctValues(context.Background(), DistinctValueSpec{Column: "region", Search: "a_b", Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Values) != 2 || !result.Truncated || result.Values[0].Count != 10 {
		t.Fatalf("result = %+v", result)
	}
	args := fake.lastCall().argValues()
	if len(args) != 3 || args[0] != "a!_b" || args[1] != "a!_b" || args[2] != int64(3) {
		t.Fatalf("args = %#v", args)
	}
	if !strings.Contains(fake.lastCall().query, "ESCAPE '!'") {
		t.Fatalf("query = %s", fake.lastCall().query)
	}
}

func TestSourcesInCachesPerDatabase(t *testing.T) {
	db, fake := newFakeDatabase(t, fakeResponse{
		match: "INFORMATION_SCHEMA.TABLES", columns: []string{"TABLE_CATALOG", "TABLE_SCHEMA", "TABLE_NAME", "TABLE_TYPE"},
		rows: [][]driver.Value{{"SALES", "PUBLIC", "ORDERS", "BASE TABLE"}, {"SALES", "PUBLIC", "ITEMS", "VIEW"}},
	})
	provider := &SnowflakeProvider{db: db}
	first, err := provider.SourcesIn(context.Background(), "SALES")
	if err != nil || len(first) != 2 || first[0].Identifier != `"SALES"."PUBLIC"."ORDERS"` {
		t.Fatalf("sources = %+v err = %v", first, err)
	}
	if _, err := provider.SourcesIn(context.Background(), "SALES"); err != nil {
		t.Fatal(err)
	}
	if fake.callCount() != 1 {
		t.Fatalf("catalog must be cached per database, queries = %d", fake.callCount())
	}
	if !strings.Contains(fake.lastCall().query, `"SALES".INFORMATION_SCHEMA.TABLES`) {
		t.Fatalf("query = %s", fake.lastCall().query)
	}
}

func TestDatabasesListsAndSortsNames(t *testing.T) {
	db, _ := newFakeDatabase(t, fakeResponse{
		match: "SHOW TERSE DATABASES", columns: []string{"created_on", "name", "kind"},
		rows: [][]driver.Value{{"t", "ZETA", "STANDARD"}, {"t", "ALPHA", "STANDARD"}},
	})
	databases, err := (&SnowflakeProvider{db: db}).Databases(context.Background())
	if err != nil || len(databases) != 2 || databases[0] != "ALPHA" {
		t.Fatalf("databases = %v err = %v", databases, err)
	}
}

func TestDatabasesEndpoint(t *testing.T) {
	db, _ := newFakeDatabase(t, fakeResponse{
		match: "SHOW TERSE DATABASES", columns: []string{"created_on", "name"}, rows: [][]driver.Value{{"t", "SALES"}},
	})
	manager, _, _ := testManager(t, false)
	manager.provider = &SnowflakeProvider{db: db}
	app := application{connections: manager, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/v1/databases", nil))
	if recorder.Code != 200 || !strings.Contains(recorder.Body.String(), `"SALES"`) {
		t.Fatalf("%d %s", recorder.Code, recorder.Body.String())
	}

	// The demo provider exposes one database, and only that one.
	demo := application{provider: DemoProvider{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	listed := httptest.NewRecorder()
	demo.routes().ServeHTTP(listed, httptest.NewRequest(http.MethodGet, "/api/v1/databases", nil))
	if listed.Code != 200 || !strings.Contains(listed.Body.String(), `"DEMO"`) {
		t.Fatalf("demo databases = %d %s", listed.Code, listed.Body.String())
	}
	tables := httptest.NewRecorder()
	demo.routes().ServeHTTP(tables, httptest.NewRequest(http.MethodGet, "/api/v1/sources?database=DEMO", nil))
	if tables.Code != 200 || !strings.Contains(tables.Body.String(), "RESTAURANT_PERFORMANCE") {
		t.Fatalf("demo tables = %d %s", tables.Code, tables.Body.String())
	}
	other := httptest.NewRecorder()
	demo.routes().ServeHTTP(other, httptest.NewRequest(http.MethodGet, "/api/v1/sources?database=OTHER", nil))
	if other.Code == 200 {
		t.Fatal("the demo must not list tables for other databases")
	}
}

func TestConnectionProfileEndpoint(t *testing.T) {
	manager, _, _ := testManager(t, false)
	if err := manager.profiles.Save(connectionRequest{Name: "prod", Account: "org-acct", User: "ada", AuthMethod: "password", Password: "pw", Database: "D"}); err != nil {
		t.Fatal(err)
	}
	app := application{connections: manager, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := app.routes()

	get := httptest.NewRecorder()
	handler.ServeHTTP(get, httptest.NewRequest(http.MethodGet, "/api/v1/connection/profiles/prod", nil))
	if get.Code != http.StatusMethodNotAllowed {
		t.Fatalf("GET = %d", get.Code)
	}
	unknown := httptest.NewRecorder()
	handler.ServeHTTP(unknown, httptest.NewRequest(http.MethodDelete, "/api/v1/connection/profiles/nope", nil))
	if unknown.Code != http.StatusBadRequest {
		t.Fatalf("unknown DELETE = %d", unknown.Code)
	}
	deleted := httptest.NewRecorder()
	handler.ServeHTTP(deleted, httptest.NewRequest(http.MethodDelete, "/api/v1/connection/profiles/prod", nil))
	var payload struct {
		Profiles []profileSummary `json:"profiles"`
	}
	if err := json.Unmarshal(deleted.Body.Bytes(), &payload); err != nil || deleted.Code != 200 || len(payload.Profiles) != 0 {
		t.Fatalf("DELETE = %d %s", deleted.Code, deleted.Body.String())
	}
}

type countStub struct{ DemoProvider }

func (countStub) RequestExactRowCount(context.Context, string) (ExactCountStatus, error) {
	return ExactCountStatus{State: exactCountQueued}, nil
}
func (countStub) ExactRowCountStatus(_ context.Context, source string) (ExactCountStatus, error) {
	rows := int64(42)
	return ExactCountStatus{State: exactCountReady, Rows: &rows, Message: source}, nil
}

func TestCountStatusEndpoint(t *testing.T) {
	app := application{provider: countStub{}, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/v1/counts?source=S", nil))
	if recorder.Code != 200 || !strings.Contains(recorder.Body.String(), `"rows":42`) {
		t.Fatalf("%d %s", recorder.Code, recorder.Body.String())
	}
	queued := httptest.NewRecorder()
	app.routes().ServeHTTP(queued, httptest.NewRequest(http.MethodPost, "/api/v1/counts?source=S", nil))
	if queued.Code != http.StatusAccepted {
		t.Fatalf("queued POST = %d", queued.Code)
	}
}

// ---- exact-count repository ----

func countRepository(t *testing.T, responses ...fakeResponse) (snowflakeExactCountRepository, *fakeDatabase) {
	t.Helper()
	db, fake := newFakeDatabase(t, responses...)
	return snowflakeExactCountRepository{db: db, table: "DB.APP.COUNTS"}, fake
}

var countColumns = []string{"STATE", "ROW_COUNT", "STARTED_AT", "COMPLETED_AT", "EXPIRES_AT", "ERROR_MESSAGE", "LEASE_OWNER", "LEASE_EXPIRES_AT"}

func TestCountRepositoryGetReadsRecordsAndMissingRows(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)
	repository, _ := countRepository(t, fakeResponse{
		match: "SOURCE_IDENTIFIER = ?", columns: countColumns,
		rows: [][]driver.Value{{"READY", int64(42), now, now, now.Add(time.Hour), nil, nil, nil}},
	})
	record, found, err := repository.Get(context.Background(), "S")
	if err != nil || !found {
		t.Fatalf("found=%v err=%v", found, err)
	}
	if record.State != exactCountReady || record.Rows == nil || *record.Rows != 42 || record.ExpiresAt == nil || record.LeaseExpiresAt != nil {
		t.Fatalf("record = %+v", record)
	}

	empty, _ := countRepository(t, fakeResponse{match: "SOURCE_IDENTIFIER = ?", columns: countColumns})
	if _, found, err := empty.Get(context.Background(), "S"); err != nil || found {
		t.Fatalf("missing record: found=%v err=%v", found, err)
	}
}

func TestCountRepositoryClaimOnlySucceedsForTheLeaseOwner(t *testing.T) {
	now := time.Now().UTC()
	queuedFor := func(owner string) fakeResponse {
		return fakeResponse{match: "SOURCE_IDENTIFIER = ?", columns: countColumns,
			rows: [][]driver.Value{{"QUEUED", nil, nil, nil, nil, nil, owner, now.Add(time.Minute)}}}
	}
	repository, fake := countRepository(t, fakeResponse{match: "MERGE INTO", affected: 1}, queuedFor("me"))
	record, claimed, err := repository.Claim(context.Background(), "S", "me", 90*time.Second)
	if err != nil || !claimed || record.State != exactCountQueued {
		t.Fatalf("claimed=%v record=%+v err=%v", claimed, record, err)
	}
	if args := fake.calls[0].argValues(); len(args) != 5 || args[2] != int64(90) {
		t.Fatalf("merge args = %#v", args)
	}

	other, _ := countRepository(t, fakeResponse{match: "MERGE INTO", affected: 1}, queuedFor("someone-else"))
	if _, claimed, err := other.Claim(context.Background(), "S", "me", time.Minute); err != nil || claimed {
		t.Fatalf("a lease held by another instance must not be claimed: claimed=%v err=%v", claimed, err)
	}
}

func TestCountRepositoryLifecycleStatements(t *testing.T) {
	repository, fake := countRepository(t,
		fakeResponse{match: "STATE = 'RUNNING'", affected: 1, times: 1},
		fakeResponse{match: "STATE = 'RUNNING'", affected: 0},
		fakeResponse{match: "STATE = 'READY'", affected: 1, times: 1},
		fakeResponse{match: "STATE = 'READY'", affected: 0},
		fakeResponse{match: "STATE = 'FAILED'", affected: 1},
	)
	ctx := context.Background()
	if running, err := repository.MarkRunning(ctx, "S", "me"); err != nil || !running {
		t.Fatalf("running=%v err=%v", running, err)
	}
	if running, err := repository.MarkRunning(ctx, "S", "me"); err != nil || running {
		t.Fatalf("a lost lease must not start running: running=%v err=%v", running, err)
	}
	if err := repository.Complete(ctx, "S", "me", 1234, time.Hour); err != nil {
		t.Fatal(err)
	}
	if args := fake.lastCall().argValues(); args[0] != int64(1234) || args[1] != int64(3600) {
		t.Fatalf("complete args = %#v", args)
	}
	if err := repository.Complete(ctx, "S", "me", 1, time.Hour); err == nil {
		t.Fatal("completing without the lease must fail")
	}
	if err := repository.Fail(ctx, "S", "me", "nope", 5*time.Minute); err != nil {
		t.Fatal(err)
	}
	if args := fake.lastCall().argValues(); args[0] != "nope" || args[1] != int64(300) {
		t.Fatalf("fail args = %#v", args)
	}
}
