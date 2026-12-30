package server

import (
	"slices"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestPivotLabelsFollowCustomAndCalendarOrders(t *testing.T) {
	sorted := func(pivot *model.PivotSpec, field string, descending bool, labels ...any) []any {
		order := fieldOrder(pivot, field, labels)
		slices.SortStableFunc(labels, func(a, b any) int { return compareOrdered(order, a, b, descending) })
		return labels
	}
	given := &model.PivotSpec{SortOrders: []model.ValueOrder{{Column: "band", Values: []string{"Low", "Mid", "High"}}, {Column: "day", Values: []string{}}}}
	for _, each := range []struct {
		field      string
		descending bool
		labels     []any
		want       []any
	}{
		{"band", false, []any{"High", "Extra", "low", "Mid"}, []any{"low", "Mid", "High", "Extra"}},
		{"band", true, []any{"Low", "Extra", "Other", "High"}, []any{"High", "Low", "Other", "Extra"}},
		{"month", false, []any{"Mar", "Jan", "Feb"}, []any{"Jan", "Feb", "Mar"}},
		{"day", false, []any{"Monday", "Friday"}, []any{"Friday", "Monday"}},
	} {
		if got := sorted(given, each.field, each.descending, each.labels...); !slices.Equal(got, each.want) {
			t.Fatalf("%s: got %v, want %v", each.field, got, each.want)
		}
	}
}
