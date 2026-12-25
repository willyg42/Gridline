package demo

import (
	"context"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// A sort orders the whole table, not each page: the largest sale is first
// descending, the next page carries on below it, and the last ascending row
// is that same largest value.
func TestASortOrdersTheWholeTable(t *testing.T) {
	ctx := context.Background()
	spec := model.QuerySpec{Sort: "net_sales", Direction: "desc", Limit: 100}
	first, err := Provider{}.Query(ctx, spec)
	if err != nil {
		t.Fatal(err)
	}
	top := first.Rows[0]["net_sales"].(float64)
	for _, row := range first.Rows {
		if row["net_sales"].(float64) > top {
			t.Fatalf("the first row is the largest: %v above %v", row["net_sales"], top)
		}
	}
	if top < 40_449 {
		t.Fatalf("the largest sale in the table leads, not one of the first rows': %v", top)
	}
	spec.Cursor = first.NextCursor
	second, err := Provider{}.Query(ctx, spec)
	if err != nil {
		t.Fatal(err)
	}
	if last, next := first.Rows[len(first.Rows)-1]["net_sales"].(float64), second.Rows[0]["net_sales"].(float64); next > last {
		t.Fatalf("the next page carries on below the first: %v after %v", next, last)
	}
	end, err := Provider{}.QueryAt(ctx, model.QuerySpec{Sort: "net_sales", Limit: 100}, RowCount-1)
	if err != nil {
		t.Fatal(err)
	}
	if bottom := end.Rows[len(end.Rows)-1]["net_sales"].(float64); bottom != top {
		t.Fatalf("the last row ascending is the largest descending: %v and %v", bottom, top)
	}
}

// A filtered sort covers every matching row: all of them are West, in order.
func TestAFilteredSortOrdersEveryMatchingRow(t *testing.T) {
	spec := model.QuerySpec{Sort: "transactions", Direction: "desc", Limit: 50, Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}}
	page, err := Provider{}.Query(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	previous := int64(1 << 62)
	for _, row := range page.Rows {
		if row["region"] != "West" {
			t.Fatalf("only West rows: %v", row["region"])
		}
		value := row["transactions"].(int64)
		if value > previous {
			t.Fatalf("in order: %d after %d", value, previous)
		}
		previous = value
	}
}

func TestOnlyTextThatFitsInAnOrderIDCouldMatchOne(t *testing.T) {
	for text, want := range map[string]bool{"ord-00012": true, "d-4": true, "4512": true, "ord": true, "-": true, "r2029": false, "r1001": false, "ord-x": false, "12345678901": false} {
		if got := partOfOrderID(text); got != want {
			t.Errorf("partOfOrderID(%q) = %v, want %v", text, got, want)
		}
	}
}
