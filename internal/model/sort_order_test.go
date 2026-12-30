package model

import (
	"slices"
	"testing"
)

func TestValidateSortOrdersTrimsRepeatsAndBounds(t *testing.T) {
	orders, err := ValidateSortOrders([]ValueOrder{{Column: " band ", Values: []string{"Low", " low ", "Mid"}}, {Column: "day"}}, false)
	if err != nil || len(orders) != 1 || orders[0].Column != "band" || !slices.Equal(orders[0].Values, []string{"Low", "Mid"}) {
		t.Fatalf("got %v, %v", orders, err)
	}
	if kept, _ := ValidateSortOrders([]ValueOrder{{Column: "day"}}, true); len(kept) != 1 {
		t.Fatalf("a plain order is kept when asked: %v", kept)
	}
	for _, bad := range [][]ValueOrder{
		{{Column: "", Values: []string{"a"}}},
		{{Column: "a", Values: []string{""}}},
		{{Column: "a"}, {Column: "A"}},
		{{Column: "a", Values: make([]string, MaximumOrderValues+1)}},
		make([]ValueOrder, MaximumSortOrders+1),
	} {
		if _, err := ValidateSortOrders(bad, false); err == nil {
			t.Fatalf("accepted %v", bad)
		}
	}
}

func TestOrderRankPutsUnlistedValuesLast(t *testing.T) {
	order := []string{"Low", "Mid", "High"}
	for value, want := range map[string][2]int{"low": {0, 2}, " HIGH ": {2, 0}, "Other": {3, 3}, "": {3, 3}} {
		if got := [2]int{OrderRank(order, value, false), OrderRank(order, value, true)}; got != want {
			t.Fatalf("%q: got %v, want %v", value, got, want)
		}
	}
}

func TestCalendarOrderRecognisesDaysAndMonths(t *testing.T) {
	if got := CalendarOrder([]string{"Friday", "monday", ""}); len(got) != 7 || got[0] != "Monday" {
		t.Fatalf("days: %v", got)
	}
	if got := CalendarOrder([]string{"May", "Jan", "Mar"}); len(got) != 12 || got[1] != "Feb" {
		t.Fatalf("months: %v", got)
	}
	for _, values := range [][]string{{"Monday"}, {"Monday", "Maybe"}, {"Low", "High"}, nil} {
		if got := CalendarOrder(values); got != nil {
			t.Fatalf("%v: %v", values, got)
		}
	}
}
