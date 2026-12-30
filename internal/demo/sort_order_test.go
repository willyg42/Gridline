package demo

import (
	"context"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestSortFollowsACustomOrderWithUnlistedValuesLast(t *testing.T) {
	for _, direction := range []string{"asc", "desc"} {
		spec := model.QuerySpec{Limit: 500, Sort: "region", Direction: direction, Columns: []string{"region"},
			SortOrders: []model.ValueOrder{{Column: "region", Values: []string{"West", "Central"}}}}
		page, err := Provider{}.Query(context.Background(), spec)
		if err != nil {
			t.Fatal(err)
		}
		want := "West"
		if direction == "desc" {
			want = "Central"
		}
		if got := page.Rows[0]["region"]; got != want {
			t.Fatalf("%s: first is %v, want %s", direction, got, want)
		}
		last, err := Provider{}.QueryAt(context.Background(), spec, RowCount-500)
		if err != nil {
			t.Fatal(err)
		}
		end := last.Rows[len(last.Rows)-1]["region"]
		if end == "West" || end == "Central" {
			t.Fatalf("%s: the last row is %v, a listed value", direction, end)
		}
	}
}
