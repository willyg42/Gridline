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
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := (Provider{}).Query(cancelled, spec); !errors.Is(err, context.Canceled) {
		t.Fatalf("a cancelled query returned %v", err)
	}
}
