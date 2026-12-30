package demo

import (
	"context"
	"fmt"
	"reflect"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// idsAt are the order IDs of a view's rows from row `offset` on (from 0).
func idsAt(t *testing.T, spec model.QuerySpec, offset int64) []string {
	t.Helper()
	page, err := Provider{}.QueryAt(context.Background(), spec, offset)
	if err != nil {
		t.Fatal(err)
	}
	return page.RowIDs
}

// Sorted by a column and then by Order ID, the rows are each value's in turn,
// every one of them in order ID order, over the whole table: what the same
// value's filtered view shows, not one page sorted on its own.
func TestASortThenByOrderIDKeepsTheFirstSort(t *testing.T) {
	ctx := context.Background()
	statuses := []string{}
	seen := map[any]bool{}
	for index := int64(0); index < 600; index++ {
		if value := plainTable.row(index)["status"]; !seen[value] {
			seen[value] = true
			statuses = append(statuses, value.(string))
		}
	}
	idFilter := model.Filter{Column: "order_id", Operator: "ends_with", Value: "7"}
	for name, filters := range map[string][]model.Filter{"every row": nil, "rows picked by order ID": {idFilter}} {
		for _, direction := range []string{"asc", "desc"} {
			for _, idDirection := range []string{"asc", "desc"} {
				t.Run(fmt.Sprintf("%s %s %s", name, direction, idDirection), func(t *testing.T) {
					spec := model.QuerySpec{Limit: 100, Sort: "status", Direction: direction, Filters: filters,
						ThenBy: []model.SortKey{{Column: "order_id", Direction: idDirection}}}
					// The first run of rows is the lowest (or highest) status's.
					first, err := Provider{}.Query(ctx, spec)
					if err != nil {
						t.Fatal(err)
					}
					status := first.Rows[0]["status"].(string)
					for _, value := range statuses {
						if (direction == "asc" && value < status) || (direction == "desc" && value > status) {
							t.Fatalf("%s is not the first status", status)
						}
					}
					alone := model.QuerySpec{Limit: 100, Sort: "order_id", Direction: idDirection,
						Filters: append([]model.Filter{{Column: "status", Operator: "equals", Value: status}}, filters...)}
					want := idsAt(t, alone, 0)
					if !reflect.DeepEqual(first.RowIDs, want) {
						t.Fatalf("the first page: %v, want %v", first.RowIDs[:8], want[:8])
					}
					// The next page carries on, and so does a row far down.
					spec.Cursor, alone.Cursor = first.NextCursor, ""
					second, err := Provider{}.Query(ctx, spec)
					if err != nil {
						t.Fatal(err)
					}
					if want := idsAt(t, alone, 100); !reflect.DeepEqual(second.RowIDs, want) {
						t.Fatalf("the second page: %v, want %v", second.RowIDs[:8], want[:8])
					}
					spec.Cursor = ""
					if got, want := idsAt(t, spec, 1_234_567), idsAt(t, alone, 1_234_567); !reflect.DeepEqual(got, want) {
						t.Fatalf("far down: %v, want %v", got[:8], want[:8])
					}
				})
			}
		}
	}
}

// A high-cardinality first column has few cycle rows to each value, which are
// listed rather than found block by block.
func TestTiesOfAFewRowsAreInOrderIDOrder(t *testing.T) {
	spec := model.QuerySpec{Limit: 100, Sort: "net_sales", Direction: "desc", ThenBy: []model.SortKey{{Column: "order_id"}},
		Filters: []model.Filter{{Column: "order_id", Operator: "ends_with", Value: "7"}}}
	page, err := Provider{}.Query(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	for at := 1; at < len(page.Rows); at++ {
		one, two := page.Rows[at-1], page.Rows[at]
		if order := compareValues(one["net_sales"], two["net_sales"]); order < 0 || (order == 0 && page.RowIDs[at-1] >= page.RowIDs[at]) {
			t.Fatalf("out of order at %d: %v %s, then %v %s", at, one["net_sales"], page.RowIDs[at-1], two["net_sales"], page.RowIDs[at])
		}
	}
}

// Totals and lookups read the same order the pages show.
func TestTotalsAndLookupsFollowASortThenByOrderID(t *testing.T) {
	ctx := context.Background()
	for _, filters := range [][]model.Filter{nil, {{Column: "order_id", Operator: "ends_with", Value: "7"}}} {
		for _, direction := range []string{"asc", "desc"} {
			spec := model.QuerySpec{Limit: 100, Sort: "status", ThenBy: []model.SortKey{{Column: "order_id", Direction: direction}}, Filters: filters}
			// Longer than a cycle, so it is totalled from the cycle's rows.
			const rows = 150_000
			var want float64
			order, ok := plainTable.orderOf(spec)
			if !ok {
				t.Fatal("not placed")
			}
			order.walk(7, 7+rows, func(position int64) bool {
				want += float64(plainTable.row(position)["transactions"].(int64))
				return true
			})
			totals, err := Provider{}.Totals(ctx, spec, model.TotalsRequest{Columns: []string{"transactions"}, Rows: &model.RowRange{From: 8, To: 7 + rows}})
			if err != nil {
				t.Fatal(err)
			}
			if totals.Sum == nil || *totals.Sum != want {
				t.Fatalf("%s: total %v, want %v", direction, totals.Sum, want)
			}
			page, err := Provider{}.Query(ctx, spec)
			if err != nil {
				t.Fatal(err)
			}
			restaurant := page.Rows[0]["restaurant"]
			position, found, placed := plainTable.firstWhere(spec, func(row map[string]any) bool { return row["restaurant"] == restaurant })
			if !placed || !found || orderID(position+1) != page.RowIDs[0] {
				t.Fatalf("%s: the first %v is row %d, want %s", direction, restaurant, position+1, page.RowIDs[0])
			}
		}
	}
}

// A sort the demo cannot lay over the whole table says so, rather than sorting
// each page by itself.
func TestASortTheDemoCannotMakeIsRefused(t *testing.T) {
	calculated := []model.CalculatedColumnSpec{{Key: "__calculated__tail", Name: "Tail", Expression: `=RIGHT([Order ID],2)`, Type: "text"}}
	for _, spec := range []model.QuerySpec{
		{Limit: 100, Sort: "__calculated__tail", CalculatedColumns: calculated},
		{Limit: 100, Sort: "status", ThenBy: []model.SortKey{{Column: "__calculated__tail"}}, CalculatedColumns: calculated},
	} {
		if _, err := (Provider{}).Query(context.Background(), spec); err != errNotSorted {
			t.Fatalf("%s: %v", spec.Sort, err)
		}
	}
}
