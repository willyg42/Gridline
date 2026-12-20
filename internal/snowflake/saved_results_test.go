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

const savedTestID = "01b2c3d4-0000-1111-0000-000000000001"

type savedFixture struct {
	provider *Provider
	fake     *fakesql.Database
	runs     []string
	args     [][]any
}

func newSavedFixture(t *testing.T, rows int64, responses ...fakesql.Response) *savedFixture {
	t.Helper()
	responses = append(responses,
		fakesql.Response{Match: "ORDER BY", Columns: []string{"REGION", "STATUS", "NET_SALES"}, Rows: [][]driver.Value{{"A", "x", int64(1)}, {"B", "x", int64(2)}}},
		fakesql.Response{Match: "LIMIT", Columns: []string{"REGION", "STATUS", "NET_SALES"}, Rows: [][]driver.Value{{"A", "x", int64(1)}, {"B", "x", int64(2)}}},
	)
	db, fake := fakesql.New(t, responses...)
	provider := pivotTestProvider(db)
	fixture := &savedFixture{provider: provider, fake: fake}
	provider.queries = &fakeBackground{states: map[string]model.StagedQueryState{savedTestID: {Done: true, Rows: rows}}}
	provider.runSaved = func(_ context.Context, query string, args []any) (string, error) {
		fixture.runs = append(fixture.runs, query)
		fixture.args = append(fixture.args, args)
		return savedTestID, nil
	}
	return fixture
}

func savedContext(session string) context.Context {
	return model.WithQuerySession(context.Background(), model.QuerySessionContext{ID: session, Expires: time.Now().Add(time.Hour)})
}

func scanResponse() fakesql.Response {
	return fakesql.Response{Match: "RESULT_SCAN", Columns: []string{"REGION", "STATUS", "NET_SALES"}, Rows: [][]driver.Value{{"Z", "x", int64(9)}, {"Y", "x", int64(8)}}}
}

func TestFirstDeepSortedReadSavesANumberedResultAndReadsFromIt(t *testing.T) {
	fixture := newSavedFixture(t, 1_000_000, scanResponse())
	page, err := fixture.provider.queryOffsetCurrent(savedContext("s1"), offsetSpec(500_000))
	if err != nil {
		t.Fatal(err)
	}
	if len(fixture.runs) != 1 {
		t.Fatalf("the sorted result should be saved once, ran %d", len(fixture.runs))
	}
	create := fixture.runs[0]
	for _, want := range []string{"ROW_NUMBER() OVER (ORDER BY", `"REGION" ASC NULLS LAST`, "HASH(", `AS "GRIDLINE_ROW_NUMBER"`, "LIMIT ?"} {
		if !strings.Contains(create, want) {
			t.Fatalf("expected %q in the saved query: %s", want, create)
		}
	}
	if strings.Contains(create, "OFFSET") {
		t.Fatalf("the saved query must hold the whole result, not one page: %s", create)
	}
	if last := fixture.args[0][len(fixture.args[0])-1]; last != int64(savedResultMaxRows)+1 {
		t.Fatalf("the saved result is bounded, limit arg = %v", last)
	}
	read := fixture.fake.LastCall().Query
	for _, want := range []string{"RESULT_SCAN('" + savedTestID + "')", `"GRIDLINE_ROW_NUMBER" > 500000`, `"GRIDLINE_ROW_NUMBER" <= 500026`, `ORDER BY "GRIDLINE_ROW_NUMBER"`, "EXCLUDE"} {
		if !strings.Contains(read, want) {
			t.Fatalf("expected %q in the page read: %s", want, read)
		}
	}
	if page.Rows[0]["REGION"] != "Z" || page.RowIDs[0] != "offset:500000" {
		t.Fatalf("page = %+v", page)
	}
}

func TestLaterReadsOfTheSessionReuseTheSavedResultAtAnyDepth(t *testing.T) {
	fixture := newSavedFixture(t, 1_000_000, scanResponse())
	ctx := savedContext("s1")
	for _, offset := range []int64{500_000, 0, 25, 900_000, 500_000} {
		if _, err := fixture.provider.queryOffsetCurrent(ctx, offsetSpec(offset)); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(fixture.fake.LastCall().Query, "RESULT_SCAN") {
			t.Fatalf("offset %d should read the saved result: %s", offset, fixture.fake.LastCall().Query)
		}
	}
	if len(fixture.runs) != 1 {
		t.Fatalf("the result is saved once for the session, ran %d times", len(fixture.runs))
	}
}

func TestReadsThatDoNotNeedASavedResultAreReadTheOrdinaryWay(t *testing.T) {
	for name, test := range map[string]struct {
		ctx    context.Context
		offset int64
		spec   func(model.QuerySpec) model.QuerySpec
	}{
		"shallow first read": {savedContext("s"), 50, nil},
		"outside a session":  {context.Background(), 500_000, nil},
		"unsorted result":    {savedContext("s"), 500_000, func(spec model.QuerySpec) model.QuerySpec { spec.Sort = ""; return spec }},
	} {
		fixture := newSavedFixture(t, 1_000_000, scanResponse(), fakesql.Response{Match: "SELECT COUNT(*)", Columns: []string{"COUNT"}, Rows: [][]driver.Value{{int64(1_000_000)}}})
		spec := offsetSpec(test.offset)
		if test.spec != nil {
			spec = test.spec(spec)
		}
		if _, err := fixture.provider.queryOffsetCurrent(test.ctx, spec); err != nil {
			t.Fatal(name, err)
		}
		if len(fixture.runs) != 0 || strings.Contains(fixture.fake.LastCall().Query, "RESULT_SCAN") {
			t.Errorf("%s: should not save or read a saved result (ran %d, last %s)", name, len(fixture.runs), fixture.fake.LastCall().Query)
		}
	}
}

func TestACalculatedColumnIsNeverSaved(t *testing.T) {
	fixture := newSavedFixture(t, 1_000_000, scanResponse())
	spec := offsetSpec(500_000)
	spec.CalculatedColumns = []model.CalculatedColumnSpec{{Key: "double", Name: "Double", Expression: "[NET_SALES] * 2", Type: "number"}}
	_, _ = fixture.provider.queryOffsetCurrent(savedContext("s"), spec)
	if len(fixture.runs) != 0 {
		t.Fatalf("a calculated column should keep the ordinary path, ran %d", len(fixture.runs))
	}
}

func TestATooLargeResultIsNotKept(t *testing.T) {
	fixture := newSavedFixture(t, savedResultMaxRows+1, scanResponse(), fakesql.Response{Match: "SELECT COUNT(*)", Columns: []string{"COUNT"}, Rows: [][]driver.Value{{int64(30_000_000)}}})
	if _, err := fixture.provider.queryOffsetCurrent(savedContext("s"), offsetSpec(500_000)); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(fixture.fake.LastCall().Query, "RESULT_SCAN") {
		t.Fatalf("an oversized result should be read the ordinary way: %s", fixture.fake.LastCall().Query)
	}
	if len(fixture.provider.saved.entries) != 0 {
		t.Fatalf("nothing should be kept: %d entries", len(fixture.provider.saved.entries))
	}
}

func TestAFailedCreationFallsBackAndTriesAgainNextTime(t *testing.T) {
	fixture := newSavedFixture(t, 1_000_000, scanResponse(), fakesql.Response{Match: "SELECT COUNT(*)", Columns: []string{"COUNT"}, Rows: [][]driver.Value{{int64(1_000_000)}}})
	fixture.provider.runSaved = func(context.Context, string, []any) (string, error) { return "", errors.New("warehouse suspended") }
	if _, err := fixture.provider.queryOffsetCurrent(savedContext("s"), offsetSpec(500_000)); err != nil {
		t.Fatalf("a failed save must not fail the page: %v", err)
	}
	if len(fixture.provider.saved.entries) != 0 {
		t.Fatal("a failed creation must not leave an entry behind")
	}
}

func TestASavedResultThatCannotBeReadIsDroppedAndThePageStillLoads(t *testing.T) {
	fixture := newSavedFixture(t, 1_000_000,
		fakesql.Response{Match: "RESULT_SCAN", Err: errors.New("Result not found")},
		fakesql.Response{Match: "SELECT COUNT(*)", Columns: []string{"COUNT"}, Rows: [][]driver.Value{{int64(1_000_000)}}},
	)
	page, err := fixture.provider.queryOffsetCurrent(savedContext("s"), offsetSpec(500_000))
	if err != nil {
		t.Fatalf("an expired saved result must fall back, got %v", err)
	}
	if len(page.Rows) == 0 || strings.Contains(fixture.fake.LastCall().Query, "RESULT_SCAN") {
		t.Fatalf("the page should come from the ordinary query: %+v / %s", page, fixture.fake.LastCall().Query)
	}
	if len(fixture.provider.saved.entries) != 0 {
		t.Fatal("the unreadable result should be forgotten")
	}
}

func TestSessionsAreIndependentAndReleasedWhenTheyEnd(t *testing.T) {
	fixture := newSavedFixture(t, 1_000_000, scanResponse())
	for _, session := range []string{"a", "b"} {
		if _, err := fixture.provider.queryOffsetCurrent(savedContext(session), offsetSpec(500_000)); err != nil {
			t.Fatal(err)
		}
	}
	if len(fixture.runs) != 2 {
		t.Fatalf("each session saves its own result (a refresh is a new session), ran %d", len(fixture.runs))
	}
	fixture.provider.ReleaseQuerySession("a")
	if len(fixture.provider.saved.entries) != 1 {
		t.Fatalf("releasing a session drops only its results: %d left", len(fixture.provider.saved.entries))
	}
	fixture.provider.ReleaseQuerySession("b")
	if len(fixture.provider.saved.entries) != 0 {
		t.Fatalf("all released: %d left", len(fixture.provider.saved.entries))
	}
}

func TestSavedResultsAreBoundedAndExpire(t *testing.T) {
	var saved savedResults
	now := time.Now()
	saved.mu.Lock()
	for index := 0; index < savedResultMaxKept+5; index++ {
		saved.add(string(rune('a'+index)), &savedEntry{session: "s", used: now.Add(time.Duration(index) * time.Second), expires: now.Add(time.Hour)}, now)
	}
	if len(saved.entries) > savedResultMaxKept {
		t.Fatalf("kept %d, the limit is %d", len(saved.entries), savedResultMaxKept)
	}
	if _, kept := saved.entries[string(rune('a'))]; kept {
		t.Fatal("the least recently used result should go first")
	}
	saved.add("fresh", &savedEntry{used: now, expires: now.Add(time.Hour)}, now.Add(2*time.Hour))
	if len(saved.entries) != 1 {
		t.Fatalf("expired entries are dropped when adding: %d left", len(saved.entries))
	}
	saved.mu.Unlock()
	if got := savedExpiry(now, model.QuerySessionContext{ID: "s", Expires: now.Add(time.Minute)}); !got.Equal(now.Add(time.Minute)) {
		t.Fatalf("a result never outlives its session: %v", got)
	}
}

func TestReuseCanBeTurnedOff(t *testing.T) {
	previous := reuseSortedResults
	reuseSortedResults = false
	defer func() { reuseSortedResults = previous }()
	fixture := newSavedFixture(t, 1_000_000, scanResponse(), fakesql.Response{Match: "SELECT COUNT(*)", Columns: []string{"COUNT"}, Rows: [][]driver.Value{{int64(1_000_000)}}})
	if _, err := fixture.provider.queryOffsetCurrent(savedContext("s"), offsetSpec(500_000)); err != nil {
		t.Fatal(err)
	}
	if len(fixture.runs) != 0 {
		t.Fatal("the switch should turn reuse off")
	}
}
