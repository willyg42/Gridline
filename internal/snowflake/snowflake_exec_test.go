package snowflake

import (
	"context"
	"database/sql/driver"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func TestQueryCurrentSeekReturnsPageAndCursor(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match: `FROM "DB"."S"."ORDERS"`, Columns: []string{"Region", "OrderId"},
		Rows: [][]driver.Value{{"West", "A1"}, {"East", "A2"}, {"West", "A3"}},
	})
	provider := seekTestProvider()
	provider.db = db
	page, err := provider.queryCurrent(context.Background(), model.QuerySpec{Columns: []string{"Region"}, Limit: 2})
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
	if got := fake.LastCall().ArgValues(); got[len(got)-1] != int64(3) {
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
	db, _ := fakesql.New(t, fakesql.Response{Match: "ORDERS", Columns: []string{"Region", "OrderId"}, Rows: [][]driver.Value{{"West", "A1"}}})
	provider := seekTestProvider()
	provider.db = db
	page, err := provider.queryCurrent(context.Background(), model.QuerySpec{Columns: []string{"Region"}, Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if page.NextCursor != "" || len(page.Rows) != 1 {
		t.Fatalf("page = %+v", page)
	}
}

func TestQueryCurrentSeekRejectsDuplicateKeys(t *testing.T) {
	db, _ := fakesql.New(t, fakesql.Response{Match: "ORDERS", Columns: []string{"Region", "OrderId"}, Rows: [][]driver.Value{{"West", "A1"}, {"East", "A1"}}})
	provider := seekTestProvider()
	provider.db = db
	if _, err := provider.queryCurrent(context.Background(), model.QuerySpec{Columns: []string{"Region"}, Limit: 5}); err == nil {
		t.Fatal("a non-unique configured key would corrupt paging and must be reported")
	}
}

func TestQueryCurrentOffsetPathPagesWithoutAKey(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match: "OFFSET", Columns: []string{"Region"}, Rows: [][]driver.Value{{"A"}, {"B"}, {"C"}},
	})
	provider := seekTestProvider()
	provider.db = db
	provider.cursorColumns = nil
	spec := model.QuerySpec{Columns: []string{"Region"}, Limit: 2, Cursor: encodeSnowflakeCursor(snowflakeCursor{Offset: 4})}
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
	if !strings.Contains(fake.LastCall().Query, "LIMIT ? OFFSET ?") {
		t.Fatalf("query = %s", fake.LastCall().Query)
	}
}

func TestSearchWithoutSearchColumnsIsRefused(t *testing.T) {
	provider := seekTestProvider()
	provider.searchColumns = nil
	if _, err := provider.queryCurrent(context.Background(), model.QuerySpec{Search: "x", Limit: 5}); err == nil {
		t.Fatal("search must be disabled when no search columns are configured")
	}
}

func TestAggregateExecutesAndMarksTruncation(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match: "GROUP BY", Columns: []string{"REGION", "__measure_0"},
		Rows: [][]driver.Value{{"Central", int64(10)}, {"East", int64(7)}, {"West", int64(3)}},
	})
	provider := pivotTestProvider(db)
	provider.searchColumns = []snowflakeColumn{provider.columns[0]}
	result, err := provider.Aggregate(context.Background(), model.AggregateSpec{
		Dimensions: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 2, Search: "50%",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Rows) != 2 || !result.Truncated || result.Rows[0]["region"] != "Central" {
		t.Fatalf("result = %+v", result)
	}
	if args := fake.LastCall().ArgValues(); args[0] != "50!%" || args[1] != "50!%" {
		t.Fatalf("search must be bound escaped, args = %#v", args)
	}
}

func TestPivotExecutesThroughTheProvider(t *testing.T) {
	db, _ := fakesql.New(t, fakesql.Response{
		Match: "GROUPING SETS", Columns: []string{"REGION", "STATUS", "__measure_0", "__groups", "__grouping_id"},
		Rows: [][]driver.Value{
			{"Central", "Strong", int64(10), int64(9), int64(0)},
			{nil, nil, int64(10), int64(9), int64(3)},
		},
	})
	provider := pivotTestProvider(db)
	result, err := provider.Pivot(context.Background(), model.PivotSpec{
		Rows: []string{"region"}, Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Leaf.Rows) != 1 || len(result.GrandTotal.Rows) != 1 {
		t.Fatalf("result = %+v", result)
	}
}

func TestDistinctValuesBindsEscapedSearchInSqlOrder(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match: "VALUE_COUNT", Columns: []string{"VALUE", "VALUE_COUNT"},
		Rows: [][]driver.Value{{"Central", int64(10)}, {"East", int64(5)}, {"West", int64(1)}},
	})
	provider := pivotTestProvider(db)
	result, err := provider.DistinctValues(context.Background(), model.DistinctValueSpec{Column: "region", Search: "a_b", Limit: 2})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Values) != 2 || !result.Truncated || result.Values[0].Count != 10 {
		t.Fatalf("result = %+v", result)
	}
	args := fake.LastCall().ArgValues()
	// The first value is the empty row search's check; then the value search.
	if len(args) != 4 || args[0] != "" || args[1] != "a!_b" || args[2] != "a!_b" || args[3] != int64(3) {
		t.Fatalf("args = %#v", args)
	}
	if !strings.Contains(fake.LastCall().Query, "ESCAPE '!'") {
		t.Fatalf("query = %s", fake.LastCall().Query)
	}
}

func TestDistinctMonthsAreGroupedByTheWarehouse(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match: "VALUE_COUNT", Columns: []string{"VALUE", "VALUE_COUNT"},
		Rows: [][]driver.Value{{"2026-10", int64(10)}, {"2026-09", int64(5)}},
	})
	provider := pivotTestProvider(db)
	provider.columns = append(provider.columns, snowflakeColumn{name: "BUSINESS_DATE", databaseType: "DATE", ui: model.Column{Key: "business_date", Label: "Business date", Type: "date"}})
	result, err := provider.DistinctValues(context.Background(), model.DistinctValueSpec{Column: "business_date", ByMonth: true, Limit: 600})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Values) != 2 || result.Truncated || result.Values[0].Value != "2026-10" {
		t.Fatalf("result = %+v", result)
	}
	query := fake.LastCall().Query
	if !strings.Contains(query, `SELECT TO_VARCHAR(TO_DATE("BUSINESS_DATE"), 'YYYY-MM') AS VALUE`) || !strings.Contains(query, "ORDER BY 1 DESC NULLS LAST") {
		t.Fatalf("query = %s", query)
	}
	if _, err := provider.DistinctValues(context.Background(), model.DistinctValueSpec{Column: "region", ByMonth: true}); err == nil {
		t.Error("a text column has no months")
	}
}

func TestDistinctValuesFollowTheRowSearchAndThePivotFilters(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match: "VALUE_COUNT", Columns: []string{"VALUE", "VALUE_COUNT"},
		Rows: [][]driver.Value{{"Central", int64(10)}},
	})
	provider := pivotTestProvider(db)
	// The text columns are searchable; the search names one of them.
	provider.searchColumns = provider.columns[:2]
	_, err := provider.DistinctValues(context.Background(), model.DistinctValueSpec{
		Column: "region", Limit: 5,
		RowSearch: "late", RowSearchColumns: []string{"status"},
		Filters:      []model.Filter{{Column: "net_sales", Operator: "greater_than", Value: "100"}},
		PivotFilters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	call := fake.LastCall()
	query := call.Query
	// The row search over the chosen column comes first, then the filters, then the value search.
	rowSearch := strings.Index(query, `TO_VARCHAR("STATUS") ILIKE ('%'`)
	filter := strings.Index(query, `"NET_SALES"`)
	if rowSearch < 0 || filter < 0 || rowSearch > filter {
		t.Fatalf("query = %s", query)
	}
	args := call.ArgValues()
	if len(args) < 4 || args[0] != "late" || args[1] != "late" {
		t.Fatalf("the row search is bound first: %#v", args)
	}
	found := map[any]bool{}
	for _, arg := range args {
		found[arg] = true
	}
	if !found["Open"] {
		t.Fatalf("the pivot filter is bound: %#v", args)
	}
}

func TestDistinctValuesRefuseARowSearchWhereSearchIsOff(t *testing.T) {
	provider := pivotTestProvider(nil)
	_, err := provider.DistinctValues(context.Background(), model.DistinctValueSpec{Column: "region", RowSearch: "late"})
	if !errors.Is(err, model.ErrSearchDisabled) {
		t.Fatalf("err = %v", err)
	}
}

func TestDistinctValueSpecRefusesTooManyPivotFiltersAndALongRowSearch(t *testing.T) {
	many := make([]model.Filter, model.MaximumPivotFilters+1)
	for index := range many {
		many[index] = model.Filter{Column: "region", Operator: "equals", Value: "x"}
	}
	if err := model.ValidateDistinctValueSpec(&model.DistinctValueSpec{Column: "region", PivotFilters: many}); err == nil {
		t.Fatal("too many pivot filters should be refused")
	}
	if err := model.ValidateDistinctValueSpec(&model.DistinctValueSpec{Column: "region", RowSearch: strings.Repeat("a", 501)}); err == nil {
		t.Fatal("a long row search should be refused")
	}
	spec := model.DistinctValueSpec{Column: "region", PivotFilters: []model.Filter{{Column: "status", Operator: "equals", Value: "Open"}}}
	if err := model.ValidateDistinctValueSpec(&spec); err != nil {
		t.Fatal(err)
	}
	if len(spec.Filters) != 1 || spec.PivotFilters != nil || !strings.HasPrefix(spec.Filters[0].Group, "pivot:") {
		t.Fatalf("the pivot filter folds into its own group: %+v", spec)
	}
}

func TestSourcesInCachesPerDatabase(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match: "INFORMATION_SCHEMA.TABLES", Columns: []string{"TABLE_CATALOG", "TABLE_SCHEMA", "TABLE_NAME", "TABLE_TYPE", "ROW_COUNT", "LAST_ALTERED"},
		Rows: [][]driver.Value{{"SALES", "PUBLIC", "ORDERS", "BASE TABLE", int64(1200), time.Date(2026, 12, 1, 8, 30, 0, 0, time.UTC)}, {"SALES", "PUBLIC", "ITEMS", "VIEW", nil, nil}},
	})
	provider := &Provider{db: db}
	first, err := provider.SourcesIn(context.Background(), "SALES")
	if err != nil || len(first) != 2 || first[0].Identifier != `"SALES"."PUBLIC"."ORDERS"` {
		t.Fatalf("sources = %+v err = %v", first, err)
	}
	if first[0].RowCount == nil || *first[0].RowCount != 1200 || first[0].LastAltered != "2026-12-01T08:30:00Z" {
		t.Fatalf("the catalog's row count and last change should be kept: %+v", first[0])
	}
	if first[1].RowCount != nil || first[1].LastAltered != "" {
		t.Fatalf("a view reports neither: %+v", first[1])
	}
	if _, err := provider.SourcesIn(context.Background(), "SALES"); err != nil {
		t.Fatal(err)
	}
	if fake.CallCount() != 1 {
		t.Fatalf("catalog must be cached per database, queries = %d", fake.CallCount())
	}
	if !strings.Contains(fake.LastCall().Query, `"SALES".INFORMATION_SCHEMA.TABLES`) {
		t.Fatalf("query = %s", fake.LastCall().Query)
	}
}

func TestSourcesInRefreshesOnRequestAndAfterExpiry(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match: "INFORMATION_SCHEMA.TABLES", Columns: []string{"TABLE_CATALOG", "TABLE_SCHEMA", "TABLE_NAME", "TABLE_TYPE", "ROW_COUNT", "LAST_ALTERED"},
		Rows: [][]driver.Value{{"SALES", "PUBLIC", "ORDERS", "BASE TABLE", nil, nil}},
	})
	provider := &Provider{db: db}
	ctx := context.Background()
	if _, err := provider.SourcesIn(ctx, "SALES"); err != nil {
		t.Fatal(err)
	}
	if _, err := provider.SourcesIn(model.WithFreshCatalog(ctx), "SALES"); err != nil {
		t.Fatal(err)
	}
	if fake.CallCount() != 2 {
		t.Fatalf("a refresh must read the warehouse again, queries = %d", fake.CallCount())
	}
	if _, err := provider.SourcesIn(ctx, "SALES"); err != nil || fake.CallCount() != 2 {
		t.Fatalf("a refresh must also refill the cache, queries = %d err = %v", fake.CallCount(), err)
	}
	entry := provider.catalogs["SALES"]
	entry.expires = time.Now().Add(-time.Second)
	provider.catalogs["SALES"] = entry
	if _, err := provider.SourcesIn(ctx, "SALES"); err != nil || fake.CallCount() != 3 {
		t.Fatalf("an expired list must be read again, queries = %d err = %v", fake.CallCount(), err)
	}
}

func TestDatabasesListsAndSortsNames(t *testing.T) {
	db, _ := fakesql.New(t, fakesql.Response{
		Match: "SHOW TERSE DATABASES", Columns: []string{"created_on", "name", "kind"},
		Rows: [][]driver.Value{{"t", "ZETA", "STANDARD"}, {"t", "ALPHA", "STANDARD"}},
	})
	databases, err := (&Provider{db: db}).Databases(context.Background())
	if err != nil || len(databases) != 2 || databases[0] != "ALPHA" {
		t.Fatalf("databases = %v err = %v", databases, err)
	}
}

func TestSnowflakeListsDatabases(t *testing.T) {
	db, _ := fakesql.New(t, fakesql.Response{
		Match: "SHOW TERSE DATABASES", Columns: []string{"created_on", "name"}, Rows: [][]driver.Value{{"t", "SALES"}},
	})
	databases, err := (&Provider{db: db}).Databases(context.Background())
	if err != nil || len(databases) != 1 || databases[0] != "SALES" {
		t.Fatalf("databases = %v, %v", databases, err)
	}
}

// ---- exact-count repository ----

func countRepository(t *testing.T, responses ...fakesql.Response) (snowflakeExactCountRepository, *fakesql.Database) {
	t.Helper()
	db, fake := fakesql.New(t, responses...)
	return snowflakeExactCountRepository{db: db, table: "DB.APP.COUNTS"}, fake
}

var countColumns = []string{"STATE", "ROW_COUNT", "STARTED_AT", "COMPLETED_AT", "EXPIRES_AT", "ERROR_MESSAGE", "LEASE_OWNER", "LEASE_EXPIRES_AT"}

func TestCountRepositoryGetReadsRecordsAndMissingRows(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)
	repository, _ := countRepository(t, fakesql.Response{
		Match: "SOURCE_IDENTIFIER = ?", Columns: countColumns,
		Rows: [][]driver.Value{{"READY", int64(42), now, now, now.Add(time.Hour), nil, nil, nil}},
	})
	record, found, err := repository.Get(context.Background(), "S")
	if err != nil || !found {
		t.Fatalf("found=%v err=%v", found, err)
	}
	if record.State != model.ExactCountReady || record.Rows == nil || *record.Rows != 42 || record.ExpiresAt == nil || record.LeaseExpiresAt != nil {
		t.Fatalf("record = %+v", record)
	}

	empty, _ := countRepository(t, fakesql.Response{Match: "SOURCE_IDENTIFIER = ?", Columns: countColumns})
	if _, found, err := empty.Get(context.Background(), "S"); err != nil || found {
		t.Fatalf("missing record: found=%v err=%v", found, err)
	}
}

func TestCountRepositoryClaimOnlySucceedsForTheLeaseOwner(t *testing.T) {
	now := time.Now().UTC()
	queuedFor := func(owner string) fakesql.Response {
		return fakesql.Response{Match: "SOURCE_IDENTIFIER = ?", Columns: countColumns,
			Rows: [][]driver.Value{{"QUEUED", nil, nil, nil, nil, nil, owner, now.Add(time.Minute)}}}
	}
	repository, fake := countRepository(t, fakesql.Response{Match: "MERGE INTO", Affected: 1}, queuedFor("me"))
	record, claimed, err := repository.Claim(context.Background(), "S", "me", 90*time.Second)
	if err != nil || !claimed || record.State != model.ExactCountQueued {
		t.Fatalf("claimed=%v record=%+v err=%v", claimed, record, err)
	}
	if args := fake.Calls[0].ArgValues(); len(args) != 5 || args[2] != int64(90) {
		t.Fatalf("merge args = %#v", args)
	}

	other, _ := countRepository(t, fakesql.Response{Match: "MERGE INTO", Affected: 1}, queuedFor("someone-else"))
	if _, claimed, err := other.Claim(context.Background(), "S", "me", time.Minute); err != nil || claimed {
		t.Fatalf("a lease held by another instance must not be claimed: claimed=%v err=%v", claimed, err)
	}
}

func TestCountRepositoryLifecycleStatements(t *testing.T) {
	repository, fake := countRepository(t,
		fakesql.Response{Match: "STATE = 'RUNNING'", Affected: 1, Times: 1},
		fakesql.Response{Match: "STATE = 'RUNNING'", Affected: 0},
		fakesql.Response{Match: "STATE = 'READY'", Affected: 1, Times: 1},
		fakesql.Response{Match: "STATE = 'READY'", Affected: 0},
		fakesql.Response{Match: "STATE = 'FAILED'", Affected: 1},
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
	if args := fake.LastCall().ArgValues(); args[0] != int64(1234) || args[1] != int64(3600) {
		t.Fatalf("complete args = %#v", args)
	}
	if err := repository.Complete(ctx, "S", "me", 1, time.Hour); err == nil {
		t.Fatal("completing without the lease must fail")
	}
	if err := repository.Fail(ctx, "S", "me", "nope", 5*time.Minute); err != nil {
		t.Fatal(err)
	}
	if args := fake.LastCall().ArgValues(); args[0] != "nope" || args[1] != int64(300) {
		t.Fatalf("fail args = %#v", args)
	}
}

func TestExactCountSaysWhetherItCountedOrReusedTheEarlierCount(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{Match: "SELECT COUNT(*)", Columns: []string{"COUNT(*)"}, Rows: [][]driver.Value{{int64(42)}}})
	provider := &Provider{db: db, source: `"DB"."S"."T"`, countMode: "exact"}
	first, err := provider.exactRowCount(context.Background())
	if err != nil || first.Rows != 42 || first.Basis != model.CountFromQuery {
		t.Fatalf("first count = %+v, %v; want 42 counted by a query", first, err)
	}
	again, err := provider.exactRowCount(context.Background())
	if err != nil || again.Rows != 42 || again.Basis != model.CountFromEarlier || again.QueryID != first.QueryID {
		t.Fatalf("second count = %+v, %v; want the earlier count, by its query", again, err)
	}
	if fake.CallCount() != 1 {
		t.Fatalf("counted %d times; the second reuses the first", fake.CallCount())
	}
}
