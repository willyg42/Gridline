package demo

import (
	"context"
	"fmt"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// lookupViews are the views a lookup is tried in, each with the text of an
// order in it.
var lookupViews = map[string]struct {
	spec  model.QuerySpec
	order int64
}{
	"plain":            {model.QuerySpec{}, 900_000_000},
	"sorted":           {model.QuerySpec{Sort: "net_sales", Direction: "desc"}, 900_000_000},
	"sorted twice":     {model.QuerySpec{Sort: "region", ThenBy: []model.SortKey{{Column: "transactions", Direction: "desc"}}}, 900_000_000},
	"last order first": {model.QuerySpec{Sort: "order_id", Direction: "desc"}, 42},
	"filtered":         {model.QuerySpec{Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}}, 900_000_000},
	"searched":         {model.QuerySpec{Search: "ORD-09"}, 900_000_000},
	"searched text":    {model.QuerySpec{Search: "R2464"}, 900_000_000},
	"all three": {model.QuerySpec{Sort: "status", Search: "0900",
		Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}}, 900_000_000},
}

func TestLookupFindsAnOrderInEveryView(t *testing.T) {
	for name, view := range lookupViews {
		row := Row(view.order - 1)
		result, err := Provider{}.Lookup(context.Background(), view.spec, model.LookupRequest{Column: "order_id", Value: orderID(view.order), Returns: []string{"net_sales"}})
		if err != nil || !result.Found || result.Values[0] != row["net_sales"] {
			t.Errorf("%s: %+v %v, want %v", name, result, err, row["net_sales"])
		}
	}
	// An order the view leaves out is not there, which is an answer.
	east := model.QuerySpec{Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "Central"}}}
	for value, spec := range map[string]model.QuerySpec{orderID(900_000_000): east, "ORD-9999999999": {Sort: "region"}, "nonsense": {Sort: "region"}} {
		result, err := Provider{}.Lookup(context.Background(), spec, model.LookupRequest{Column: "order_id", Value: value, Returns: []string{"net_sales"}})
		if err != nil || result.Found || result.Unavailable {
			t.Errorf("%s: %+v %v", value, result, err)
		}
	}
}

// The first match is the first in the order the pages show, which is found
// here by paging from the top.
func TestLookupTakesTheFirstMatchInTheOrderShown(t *testing.T) {
	for name, view := range lookupViews {
		for column, value := range map[string]any{"status": "watch", "transactions": Row(8_099)["transactions"], "region": "West", "restaurant": "R2464"} {
			if number, ok := value.(int64); ok {
				value = float64(number)
			}
			want := ""
			spec := view.spec
			spec.Limit = 500
			for pages := 0; pages < 12 && want == ""; pages++ {
				page, err := Provider{}.Query(context.Background(), spec)
				if err != nil {
					t.Fatal(err)
				}
				for _, row := range page.Rows {
					if model.LookupMatches(row[column], value) {
						want = fmt.Sprint(row["order_id"])
						break
					}
				}
				if spec.Cursor = page.NextCursor; spec.Cursor == "" {
					break
				}
			}
			result, err := Provider{}.Lookup(context.Background(), view.spec, model.LookupRequest{Column: column, Value: value, Returns: []string{"order_id"}})
			if err != nil || result.Unavailable {
				t.Fatalf("%s, %s: %+v %v", name, column, result, err)
			}
			if want == "" {
				// Not among the first 6,000 rows: later, or nowhere.
				continue
			}
			if !result.Found || result.Values[0] != want {
				t.Errorf("%s, %s = %v: %+v, want %s", name, column, value, result, want)
			}
		}
	}
}

func TestLookupSaysWhenItCannotLook(t *testing.T) {
	calculated := []model.CalculatedColumnSpec{{Key: "__calculated__tail", Name: "Tail", Expression: "=RIGHT([Order ID], 3)"}}
	for name, test := range map[string]struct {
		spec    model.QuerySpec
		request model.LookupRequest
		reason  string
	}{
		"sorted by a column of the order ID": {model.QuerySpec{CalculatedColumns: calculated, Sort: "__calculated__tail"}, model.LookupRequest{Column: "region", Value: "West", Returns: []string{"status"}}, lookupOrderReason},
		"looking through one":                {model.QuerySpec{CalculatedColumns: calculated}, model.LookupRequest{Column: "__calculated__tail", Value: "123", Returns: []string{"status"}}, lookupFormulaReason},
	} {
		result, err := Provider{}.Lookup(context.Background(), test.spec, test.request)
		if err != nil || !result.Unavailable || result.Reason != test.reason {
			t.Errorf("%s: %+v %v", name, result, err)
		}
	}
	// The order ID names its row whatever the sort.
	result, err := Provider{}.Lookup(context.Background(), model.QuerySpec{CalculatedColumns: calculated, Sort: "__calculated__tail"}, model.LookupRequest{Column: "order_id", Value: "ORD-0000000123", Returns: []string{"__calculated__tail"}})
	if err != nil || !result.Found || result.Values[0] != "123" {
		t.Errorf("%+v %v", result, err)
	}
}

func TestAPositionIsCountedInTheOrderOfTheView(t *testing.T) {
	provider := Provider{}
	ask := func(spec model.QuerySpec, request model.LookupRequest) model.LookupResult {
		t.Helper()
		request.Position = true
		result, err := provider.Lookup(context.Background(), spec, request)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	id := model.LookupRequest{Column: "order_id", Value: "ORD-0000000042", Returns: []string{"order_id"}}
	if got := ask(model.QuerySpec{}, id); !got.Found || got.Position != 42 {
		t.Fatalf("%+v", got)
	}
	if got := ask(model.QuerySpec{Sort: "order_id", Direction: "desc"}, id); got.Position != RowCount-41 {
		t.Fatalf("%+v", got)
	}
	west := model.LookupRequest{Column: "region", Value: "West", Returns: []string{"region"}}
	first := ask(model.QuerySpec{}, west)
	if !first.Found || first.Position < 1 {
		t.Fatalf("%+v", first)
	}
	// The row at that place is the first with that value.
	page, err := provider.Lookup(context.Background(), model.QuerySpec{}, model.LookupRequest{Column: "region", Value: "West", Returns: []string{"order_id"}})
	if err != nil || page.Values[0] != fmt.Sprintf("ORD-%010d", first.Position) {
		t.Fatalf("%+v at %d: %v", page, first.Position, err)
	}
	sorted := ask(model.QuerySpec{Sort: "net_sales"}, west)
	if !sorted.Unavailable || sorted.Reason == "" {
		t.Fatalf("a view the demo cannot number says so: %+v", sorted)
	}
}
