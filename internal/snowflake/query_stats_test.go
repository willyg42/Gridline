package snowflake

import (
	"context"
	"database/sql/driver"
	"errors"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

const statsQueryID = "01c91cf3-010a-7bd8-0013-c77e0003d342"

func statsProvider(t *testing.T, rows [][]driver.Value) (*Provider, *fakesql.Database) {
	t.Helper()
	db, fake := fakesql.New(t, fakesql.Response{Match: "QUERY_HISTORY_BY_USER", Columns: []string{"BYTES_SCANNED", "ROWS_PRODUCED"}, Rows: rows})
	meta := model.DataSource{Identifier: `"SALES"."PUBLIC"."ORDERS"`, Database: "SALES", Schema: "PUBLIC", Table: "ORDERS"}
	return &Provider{db: db, database: "SALES", sourceMetadata: meta, source: meta.Identifier}, fake
}

func TestQueryStatsReadsTheUsersOwnQueryByID(t *testing.T) {
	provider, fake := statsProvider(t, [][]driver.Value{{int64(30568960), int64(251)}})
	stats, err := provider.QueryStats(context.Background(), "", strings.ToUpper(statsQueryID))
	if err != nil || stats.BytesScanned != 30568960 || stats.RowsProduced != 251 || stats.QueryID != statsQueryID {
		t.Fatalf("stats = %+v err = %v", stats, err)
	}
	call := fake.LastCall()
	if !strings.Contains(call.Query, `"SALES".INFORMATION_SCHEMA.QUERY_HISTORY_BY_USER`) || !strings.Contains(call.Query, "USER_NAME => CURRENT_USER()") {
		t.Fatalf("only the current user's history of the source's database should be read: %s", call.Query)
	}
	if args := call.ArgValues(); len(args) != 1 || args[0] != statsQueryID {
		t.Fatalf("the query ID must be a bound argument: %v", args)
	}
}

func TestQueryStatsRejectsNonIDsAndReportsUnknownQueries(t *testing.T) {
	provider, fake := statsProvider(t, nil)
	for _, bad := range []string{"", "x", statsQueryID + "'; DROP TABLE T; --", "not-a-query-id"} {
		if _, err := provider.QueryStats(context.Background(), "", bad); err == nil {
			t.Errorf("%q should be refused", bad)
		}
	}
	if fake.CallCount() != 0 {
		t.Fatalf("a refused ID must not reach Snowflake: %d queries", fake.CallCount())
	}
	if _, err := provider.QueryStats(context.Background(), "", statsQueryID); !errors.Is(err, model.ErrQueryStatsUnavailable) {
		t.Fatalf("a query missing from the history is unavailable, got %v", err)
	}
}
