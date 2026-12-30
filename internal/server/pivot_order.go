package server

import (
	"cmp"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// fieldOrder is how a pivot's field orders its labels when not by their values:
// its custom sort order, or the calendar's for labels that are all days of the
// week or months of the year. It is nil for any other field.
func fieldOrder(pivot *model.PivotSpec, field string, labels []any) []string {
	if pivot == nil || strings.Contains(field, "@") {
		return nil
	}
	if order, found := model.FindOrder(pivot.SortOrders, field); found {
		return order
	}
	values := make([]string, 0, len(labels))
	for _, label := range labels {
		if label == nil {
			continue
		}
		text, ok := label.(string)
		if !ok {
			return nil
		}
		values = append(values, text)
	}
	return model.CalendarOrder(values)
}

// compareOrdered compares two labels as compareLabels does, turned round when
// descending, except that labels a custom order lists come in that order, ahead
// of the others whichever way round.
func compareOrdered(order []string, left, right any, descending bool) int {
	if len(order) > 0 {
		one, two := model.OrderRank(order, orderText(left), descending), model.OrderRank(order, orderText(right), descending)
		if one != two {
			return cmp.Compare(one, two)
		}
	}
	if descending {
		return compareLabels(right, left)
	}
	return compareLabels(left, right)
}

func orderText(label any) string {
	if label == nil {
		return ""
	}
	return csvValue(label)
}
