package demo

import (
	"context"

	"strconv"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// Lookup finds the first demo row whose column equals the value. Every demo
// column but order_id repeats with a period of at most maximumJointPeriod
// rows, so a value that occurs at all first occurs within that period; an
// order ID names its row. Sorted, filtered or searched views would need every
// row read, so they stay with the loaded rows.
func (Provider) Lookup(_ context.Context, spec model.QuerySpec, request model.LookupRequest) (model.LookupResult, error) {
	if small, err := isSmallTable(spec.Source); err != nil || small {
		return model.LookupResult{}, smallTableError(err)
	}
	if spec.Unique || spec.Search != "" || len(spec.Filters) > 0 || spec.Sort != "" {
		return model.LookupResult{Unavailable: true}, nil
	}
	for _, column := range append([]string{request.Column}, request.Returns...) {
		if _, generated := demoColumn(column); !generated {
			return model.LookupResult{Unavailable: true}, nil
		}
	}
	found := func(index int64) model.LookupResult {
		row := Row(index)
		values := make([]any, len(request.Returns))
		for position, column := range request.Returns {
			values[position] = row[column]
		}
		return model.LookupResult{Found: true, Values: values}
	}
	if request.Column == "order_id" {
		text, ok := request.Value.(string)
		number, err := strconv.ParseInt(strings.TrimPrefix(strings.ToUpper(strings.TrimSpace(text)), "ORD-"), 10, 64)
		if ok && err == nil && number >= 1 && number <= RowCount && model.LookupMatches(Row(number - 1)["order_id"], text) {
			return found(number - 1), nil
		}
		return model.LookupResult{}, nil
	}
	period, repeats := demoPeriods[request.Column]
	if !repeats || period > maximumJointPeriod {
		return model.LookupResult{Unavailable: true}, nil
	}
	for index := int64(0); index < min(period, RowCount); index++ {
		if model.LookupMatches(Row(index)[request.Column], request.Value) {
			return found(index), nil
		}
	}
	return model.LookupResult{}, nil
}
