package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func reversedPageFixture(t *testing.T, total int64) (*Provider, *fakesql.Database) {
	t.Helper()
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "SELECT COUNT(*)", Columns: []string{"COUNT"}, Rows: [][]driver.Value{{total}}},
		fakesql.Response{Match: "ORDER BY", Columns: []string{"REGION", "STATUS", "NET_SALES"}, Rows: [][]driver.Value{{"C", "x", int64(3)}, {"B", "x", int64(2)}, {"A", "x", int64(1)}}},
	)
	return pivotTestProvider(db), fake
}

func offsetSpec(offset int64) model.QuerySpec {
	return model.QuerySpec{Limit: 25, Sort: "region", Direction: "asc", Cursor: encodeSnowflakeCursor(snowflakeCursor{Offset: offset})}
}

func TestDeepSortedPageIsReadFromTheFarEnd(t *testing.T) {
	provider, fake := reversedPageFixture(t, 1_000_000)
	page, err := provider.queryOffsetCurrent(context.Background(), offsetSpec(900_000))
	if err != nil {
		t.Fatal(err)
	}
	last := fake.LastCall()
	for _, want := range []string{`"REGION" DESC NULLS FIRST`, "HASH(", ") DESC", "LIMIT ? OFFSET ?"} {
		if !strings.Contains(last.Query, want) {
			t.Fatalf("expected %q in %s", want, last.Query)
		}
	}
	args := last.ArgValues()
	if args[len(args)-2] != int64(25) || args[len(args)-1] != int64(99_975) {
		t.Fatalf("the page should be 25 rows from offset 99,975 at the far end, args = %#v", args)
	}
	if got := []any{page.Rows[0]["REGION"], page.Rows[1]["REGION"], page.Rows[2]["REGION"]}; got[0] != "A" || got[2] != "C" {
		t.Fatalf("rows must be turned back into sort order, got %v", got)
	}
	if page.RowIDs[0] != "offset:900000" || page.RowIDs[2] != "offset:900002" {
		t.Fatalf("row ids = %v", page.RowIDs)
	}
	if page.NextCursor == "" || page.PreviousCursor == "" {
		t.Fatalf("a page with rows on both sides needs both cursors: %+v", page)
	}
}

func TestLastDeepPageHasNoNextAndReadsOnlyWhatRemains(t *testing.T) {
	provider, fake := reversedPageFixture(t, 1_000_010)
	page, err := provider.queryOffsetCurrent(context.Background(), offsetSpec(1_000_000))
	if err != nil {
		t.Fatal(err)
	}
	args := fake.LastCall().ArgValues()
	if args[len(args)-2] != int64(10) || args[len(args)-1] != int64(0) {
		t.Fatalf("the last ten rows are ten rows from offset 0 at the far end, args = %#v", args)
	}
	if page.NextCursor != "" {
		t.Fatalf("nothing follows the last page, got %q", page.NextCursor)
	}
}

func TestShallowOrFirstHalfSortedPagesAreReadForward(t *testing.T) {
	for name, test := range map[string]struct {
		total, offset int64
	}{
		"shallow":    {1_000_000, 50_000},
		"first half": {1_000_000, 400_000},
	} {
		provider, fake := reversedPageFixture(t, test.total)
		if _, err := provider.queryOffsetCurrent(context.Background(), offsetSpec(test.offset)); err != nil {
			t.Fatal(name, err)
		}
		if strings.Contains(fake.LastCall().Query, "DESC") {
			t.Errorf("%s: should read forward: %s", name, fake.LastCall().Query)
		}
	}
}

func TestReverseOrderTerm(t *testing.T) {
	for term, want := range map[string]string{
		`"A" ASC NULLS LAST`:  `"A" DESC NULLS FIRST`,
		`"A" DESC NULLS LAST`: `"A" ASC NULLS FIRST`,
		`"K" ASC`:             `"K" DESC`,
		`"K" DESC`:            `"K" ASC`,
		`HASH("A", "B")`:      `HASH("A", "B") DESC`,
		`"K"`:                 `"K" DESC`,
	} {
		if got := reverseOrderTerm(term); got != want {
			t.Errorf("%s: got %s, want %s", term, got, want)
		}
	}
}
