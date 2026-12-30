package demo

import (
	"context"
	"reflect"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// eachViews are the views that answer by different ways.
var eachViews = []string{"plain", "last order first", "all three"}

// Values looked up together are answered as each is by itself, in every view.
func TestLookingValuesUpTogetherAgreesWithOneAtATime(t *testing.T) {
	var numbers []any
	for order := int64(1); order <= 5; order++ {
		numbers = append(numbers, float64(Row(order * 977)["transactions"].(int64)))
	}
	questions := []model.LookupRequest{
		{Column: "region", Values: []any{"West", " west", "nowhere", "Central", ""}, Returns: []string{"order_id", "net_sales"}},
		{Column: "restaurant", Values: []any{"R2464", "r1001", "R9999", "R24"}, Returns: []string{"region"}},
		{Column: "transactions", Values: append(numbers, -1.0, 0.5), Returns: []string{"order_id"}},
		{Column: "order_id", Values: []any{orderID(7), orderID(900_000_000), "ORD-9999999999"}, Returns: []string{"net_sales"}},
	}
	for _, name := range eachViews {
		view := lookupViews[name]
		for _, question := range questions {
			together, err := Provider{}.Lookup(context.Background(), view.spec, question)
			if err != nil || len(together.Each) != len(question.Values) {
				t.Fatalf("%s by %s: %+v %v", name, question.Column, together, err)
			}
			for at, value := range question.Values {
				one, err := Provider{}.Lookup(context.Background(), view.spec, question.One(value))
				if err != nil {
					t.Fatal(err)
				}
				got := together.Each[at]
				got.QueryID, one.QueryID = "", ""
				if !reflect.DeepEqual(got, one) {
					t.Errorf("%s: %s %v is %+v together and %+v alone", name, question.Column, value, got, one)
				}
			}
		}
	}
}

// Totals under several sets of conditions agree with one set at a time.
func TestTotalsUnderSeveralConditionsAgreeWithOneAtATime(t *testing.T) {
	when := func(pairs ...string) (conditions []model.TotalsCondition) {
		for at := 0; at < len(pairs); at += 2 {
			conditions = append(conditions, model.TotalsCondition{Column: pairs[at], Criterion: pairs[at+1]})
		}
		return conditions
	}
	request := model.TotalsRequest{Columns: []string{"net_sales"}, Each: [][]model.TotalsCondition{
		when("region", "West"), when("region", "west", "status", "watch"), when("region", "<>West", "transactions", ">200"),
		when("region", "nowhere"), when("restaurant", "R24*"), when("region", "West"), when(), when("order_id", orderID(7)),
	}}
	for _, name := range eachViews {
		view := lookupViews[name]
		together, err := Provider{}.Totals(context.Background(), view.spec, request)
		if err != nil || len(together.Each) != len(request.Each) {
			t.Fatalf("%s: %+v %v", name, together, err)
		}
		for at, conditions := range request.Each {
			one, err := Provider{}.Totals(context.Background(), view.spec, request.One(conditions))
			if err != nil {
				t.Fatal(err)
			}
			got := together.Each[at]
			got.QueryID, one.QueryID = "", ""
			if !reflect.DeepEqual(got, one) {
				t.Errorf("%s: %v is %+v together and %+v alone", name, conditions, got, one)
			}
		}
	}
}

func TestDifferentValuesAreCountedExactly(t *testing.T) {
	west := []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}
	for _, test := range []struct {
		column string
		spec   model.QuerySpec
		want   int64
	}{
		{"region", model.QuerySpec{}, 6},
		{"region", model.QuerySpec{Filters: west}, 1},
		{"status", model.QuerySpec{}, 3},
		{"order_id", model.QuerySpec{}, RowCount},
	} {
		totals, err := Provider{}.Totals(context.Background(), test.spec, model.TotalsRequest{Columns: []string{test.column}, Distinct: true})
		if err != nil || totals.Distinct == nil || *totals.Distinct != test.want {
			t.Errorf("%s: %+v %v, want %d", test.column, totals, err, test.want)
		}
	}
	totals, err := Provider{}.Totals(context.Background(), model.QuerySpec{Filters: west}, model.TotalsRequest{Columns: []string{"order_id"}, Distinct: true})
	if err != nil || totals.Distinct == nil || *totals.Distinct != totals.Rows {
		t.Errorf("filtered order IDs: %+v %v", totals, err)
	}
	rows := &model.RowRange{From: 2, To: 300_001}
	for column, want := range map[string]int64{"region": 6, "order_id": 300_000} {
		totals, err := Provider{}.Totals(context.Background(), model.QuerySpec{Sort: "order_id"}, model.TotalsRequest{Columns: []string{column}, Distinct: true, Rows: rows})
		if err != nil || totals.Distinct == nil || *totals.Distinct != want {
			t.Errorf("%s of a stretch of rows: %+v %v", column, totals, err)
		}
	}
}
