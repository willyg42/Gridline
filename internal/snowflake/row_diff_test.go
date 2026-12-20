package snowflake

import (
	"context"
	"database/sql/driver"
	"reflect"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
)

func rowDiffFixture(t *testing.T, dupes int64) (*Provider, *fakesql.Database) {
	t.Helper()
	cols := []string{"REGION", "STATUS", "NET_SALES"}
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "COUNT(DISTINCT", Columns: []string{"D"}, Rows: [][]driver.Value{{dupes}}},
		fakesql.Response{Match: "COUNT_IF", Columns: []string{"A", "R", "C"}, Rows: [][]driver.Value{{int64(2), int64(1), int64(1)}}},
		fakesql.Response{Match: "FROM l LEFT JOIN p", Columns: cols, Rows: [][]driver.Value{{"N", "open", int64(5)}, {"O", "open", int64(6)}}},
		fakesql.Response{Match: "FROM p LEFT JOIN l", Columns: cols, Rows: [][]driver.Value{{"G", "shut", int64(9)}}},
		fakesql.Response{Match: "INNER JOIN", Columns: []string{"R1", "S1", "N1", "R2", "S2", "N2"}, Rows: [][]driver.Value{{"E", "shut", int64(8), "E", "open", int64(8)}}},
	)
	return pivotTestProvider(db), fake
}

func TestRowsAreComparedThenAndNowInsideTheWarehouse(t *testing.T) {
	provider, fake := rowDiffFixture(t, 0)
	diff, err := provider.CompareRows(context.Background(), "", pinnedAt, []string{"region"})
	if err != nil {
		t.Fatal(err)
	}
	if diff.Added != 2 || diff.Removed != 1 || diff.Changed != 1 || diff.DuplicateKeys != 0 {
		t.Fatalf("counts: %+v", diff)
	}
	if len(diff.AddedRows) != 2 || len(diff.RemovedRows) != 1 || diff.RemovedRows[0][0] != "G" {
		t.Fatalf("samples: %+v", diff)
	}
	if got := diff.ChangedRows[0]; !reflect.DeepEqual(got.Columns, []string{"status"}) || got.Now[1] != "shut" || got.Then[1] != "open" {
		t.Fatalf("a changed row names the column that differs: %+v", got)
	}
	if !reflect.DeepEqual(diff.Keys, []string{"region"}) || len(diff.Columns) != 3 {
		t.Fatalf("keys and columns: %+v", diff)
	}
	counts := ""
	for _, call := range fake.Calls {
		if strings.Contains(call.Query, "COUNT_IF") {
			counts = call.Query
		}
		if strings.Contains(call.Query, "LIMIT 25") && !strings.Contains(call.Query, "ORDER BY") {
			t.Errorf("samples are bounded and ordered: %s", call.Query)
		}
	}
	for _, want := range []string{`l."REGION" = p."REGION"`, "FULL OUTER JOIN", `HASH(l."STATUS", l."NET_SALES") <> HASH(p."STATUS", p."NET_SALES")`, "AT(TIMESTAMP => TO_TIMESTAMP_LTZ(1797585270))"} {
		if !strings.Contains(counts, want) {
			t.Errorf("the counts query lacks %q:\n%s", want, counts)
		}
	}
	// Only the earlier side is pinned.
	if strings.Count(counts, "AT(TIMESTAMP") != 1 {
		t.Errorf("one side is pinned:\n%s", counts)
	}
}

func TestSamplesAreSkippedWhenThereIsNothingToShow(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "COUNT(DISTINCT", Columns: []string{"D"}, Rows: [][]driver.Value{{int64(3)}}},
		fakesql.Response{Match: "COUNT_IF", Columns: []string{"A", "R", "C"}, Rows: [][]driver.Value{{int64(0), int64(0), int64(0)}}},
	)
	diff, err := pivotTestProvider(db).CompareRows(context.Background(), "", pinnedAt, []string{"region", "status"})
	if err != nil {
		t.Fatal(err)
	}
	if diff.DuplicateKeys != 3 || diff.AddedRows == nil || len(diff.AddedRows) != 0 || len(diff.ChangedRows) != 0 {
		t.Fatalf("%+v", diff)
	}
	// Two key columns: two duplicate checks (then and now), one count, no samples.
	if fake.CallCount() != 3 {
		t.Errorf("%d queries", fake.CallCount())
	}
}

func TestRowDiffRefusesBadKeys(t *testing.T) {
	provider, fake := rowDiffFixture(t, 0)
	for _, keys := range [][]string{nil, {"nope"}, {"region", "REGION"}, {"a", "b", "c", "d", "e"}, {""}} {
		if _, err := provider.CompareRows(context.Background(), "", pinnedAt, keys); err == nil {
			t.Errorf("keys %v should be refused", keys)
		}
	}
	if fake.CallCount() != 0 {
		t.Errorf("a refused request must not reach the warehouse: %d", fake.CallCount())
	}
}
