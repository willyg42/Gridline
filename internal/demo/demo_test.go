package demo

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

func TestRelativeDateAndListFilters(t *testing.T) {
	today := time.Now().Format("2006-01-02")
	if !matchesDemoFilter(today, model.Filter{Operator: "today"}) {
		t.Fatal("today filter should match today's date")
	}
	if !matchesDemoFilter("Central", model.Filter{Operator: "in_list", Value: "West, Central"}) {
		t.Fatal("in-list filter should match a listed value")
	}
	if err := model.ValidateFilter(model.Column{Key: "sales", Type: "number"}, model.Filter{Operator: "in_list", Value: "10, 20"}); err != nil {
		t.Fatal(err)
	}
}

func TestRollingDateFiltersMatchTheirSpan(t *testing.T) {
	now := time.Now()
	day := func(date time.Time) string { return date.Format("2006-01-02") }
	months := model.Filter{Operator: "last_n_months", Value: "2"}
	thisMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC)
	for _, test := range []struct {
		filter model.Filter
		date   time.Time
		want   bool
	}{
		{months, thisMonth, false},
		{months, thisMonth.AddDate(0, 0, -1), true},
		{months, thisMonth.AddDate(0, -2, 0), true},
		{months, thisMonth.AddDate(0, -2, -1), false},
		{model.Filter{Operator: "last_n_days", Value: "7"}, now, true},
		{model.Filter{Operator: "last_n_days", Value: "7"}, now.AddDate(0, 0, -6), true},
		{model.Filter{Operator: "last_n_days", Value: "7"}, now.AddDate(0, 0, -7), false},
		{model.Filter{Operator: "last_n_weeks", Value: "1"}, now, false},
		{model.Filter{Operator: "last_n_weeks", Value: "1"}, now.AddDate(0, 0, -7), true},
	} {
		if got := matchesDemoFilter(day(test.date), test.filter); got != test.want {
			t.Errorf("%s %s on %s = %v, want %v", test.filter.Operator, test.filter.Value, day(test.date), got, test.want)
		}
	}
}

func TestDemoProjectionIgnoresWarehouseCalculatedKeys(t *testing.T) {
	selected, err := plainTable.selectColumns([]string{"region", "__calculated__margin"})
	if err != nil {
		t.Fatal(err)
	}
	if len(selected) != 1 || selected[0].Key != "region" {
		t.Fatalf("unexpected selected columns: %#v", selected)
	}
}

func TestCursorRoundTrip(t *testing.T) {
	want := int64(987654321)
	got, err := decodeCursor(encodeCursor(want))
	if err != nil || got != want {
		t.Fatalf("round trip = %d, %v; want %d", got, err, want)
	}
}

// A filter that matches next to nothing must not generate the whole table.
func TestQueryBoundsAFilteredScan(t *testing.T) {
	spec := model.QuerySpec{Limit: 100, Filters: []model.Filter{{Column: "order_id", Operator: "equals", Value: "ORD-0000000005"}}}
	page, err := Provider{}.Query(context.Background(), spec)
	if err != nil || len(page.Rows) != 1 || page.NextCursor != "" {
		t.Fatalf("rows %d, next %q, error %v", len(page.Rows), page.NextCursor, err)
	}
	// A formula of the order ID is looked for row by row, a bounded stretch at a time.
	spec.CalculatedColumns = []model.CalculatedColumnSpec{{Key: "__calculated__digits", Name: "Digits", Expression: "=RIGHT([Order ID], 10)", Type: "text"}}
	spec.Filters = []model.Filter{{Column: "__calculated__digits", Operator: "equals", Value: "0000000005"}}
	if page, err := (Provider{}).Query(context.Background(), spec); err != nil || len(page.Rows) != 1 {
		t.Fatalf("by formula: rows %d, error %v", len(page.Rows), err)
	}
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := (Provider{}).Query(cancelled, spec); !errors.Is(err, context.Canceled) {
		t.Fatalf("a cancelled query returned %v", err)
	}
}

// A rare search, such as one restaurant of thousands, pages through the whole
// table as its count does, rather than ending after one window of rows.
func TestARareSearchPagesAsFarAsItsCount(t *testing.T) {
	spec := model.QuerySpec{Limit: 200, Search: "R2029"}
	first, err := Provider{}.Query(context.Background(), spec)
	if err != nil || len(first.Rows) != spec.Limit || first.NextCursor == "" {
		t.Fatalf("first page: %d rows, next %q, error %v", len(first.Rows), first.NextCursor, err)
	}
	for _, row := range first.Rows {
		if !rowMatches(row, spec.Search, nil) {
			t.Fatalf("a row that does not match: %v", row)
		}
	}
	spec.Cursor = first.NextCursor
	second, err := Provider{}.Query(context.Background(), spec)
	if err != nil || len(second.Rows) != spec.Limit || second.RowIDs[0] == first.RowIDs[len(first.RowIDs)-1] {
		t.Fatalf("second page: %d rows, error %v", len(second.Rows), err)
	}
	spec.Cursor = second.PreviousCursor
	back, err := Provider{}.Query(context.Background(), spec)
	if err != nil || back.RowIDs[0] != first.RowIDs[0] {
		t.Fatalf("back to the first page: %v, error %v", back.RowIDs[:1], err)
	}
	table, _ := tableIn("", nil)
	matched := matchingIn(table, spec.Search, nil).rows
	spec.Cursor = ""
	last, err := Provider{}.QueryAt(context.Background(), spec, matched-1)
	if err != nil || len(last.Rows) == 0 || last.NextCursor != "" {
		t.Fatalf("the last of %d matching rows: %d rows, next %q, error %v", matched, len(last.Rows), last.NextCursor, err)
	}
}
