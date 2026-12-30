package demo

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

func (provider Provider) DistinctValues(_ context.Context, spec model.DistinctValueSpec) (model.DistinctValueResult, error) {
	if err := model.ValidateDistinctValueSpec(&spec); err != nil {
		return model.DistinctValueResult{}, err
	}
	calculated, searchColumns, _, err := provider.ruledSummary(spec.Source, spec.CalculatedColumns, spec.RowSearch, spec.RowSearchColumns, append(append([]model.Filter{}, spec.Filters...), spec.PivotFilters...), spec.Column)
	if err != nil {
		return model.DistinctValueResult{}, err
	}
	spec.CalculatedColumns, spec.RowSearchColumns = calculated, searchColumns
	t, err := tableIn(spec.Source, spec.CalculatedColumns)
	if err != nil {
		return model.DistinctValueResult{}, err
	}
	column, found := t.column(spec.Column)
	if !found {
		return model.DistinctValueResult{}, fmt.Errorf("unknown distinct-value column %q", spec.Column)
	}
	if spec.ByMonth && column.Type != "date" {
		return model.DistinctValueResult{}, fmt.Errorf("%q is not a date column", spec.Column)
	}
	started := time.Now()
	counts := make(map[string]int64)
	values := make(map[string]any)
	search := strings.ToLower(strings.TrimSpace(spec.Search))
	if t.fixed == nil && spec.Column == "order_id" {
		if result, placed := t.orderIDValues(spec, search); placed {
			result.ElapsedMS = time.Since(started).Milliseconds()
			return result, nil
		}
	}
	// A list of values worked out from the order ID holds those of the first
	// matching rows only, and says it is not all of them.
	byRow := t.readsOrderID(spec.Column)
	matching, err := t.visitView(spec.RowSearch, spec.RowSearchColumns, spec.Filters, byRow, true, func(_ int64, row map[string]any, weight int64) error {
		value := row[spec.Column]
		text := fmt.Sprint(value)
		if spec.ByMonth {
			if day, dated := model.BucketDateText(text, "month"); dated {
				text = day[:len("2026-09")]
				value = text
			} else {
				value = nil
			}
		}
		if search != "" && !strings.Contains(strings.ToLower(text), search) {
			return nil
		}
		counts[text] += weight
		values[text] = value
		return nil
	})
	if err != nil {
		return model.DistinctValueResult{}, err
	}
	keys := make([]string, 0, len(counts))
	for key := range counts {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool {
		if spec.ByMonth {
			// Latest first, with rows without a date last.
			if dated := values[keys[i]] != nil; dated != (values[keys[j]] != nil) {
				return dated
			}
			return keys[i] > keys[j]
		}
		if counts[keys[i]] == counts[keys[j]] {
			return strings.ToLower(keys[i]) < strings.ToLower(keys[j])
		}
		return counts[keys[i]] > counts[keys[j]]
	})
	truncated := len(keys) > spec.Limit || (byRow && t.fixed == nil && matching > demoPeriod)
	if len(keys) > spec.Limit {
		keys = keys[:spec.Limit]
	}
	result := make([]model.DistinctValue, 0, len(keys))
	for _, key := range keys {
		result = append(result, model.DistinctValue{Value: values[key], Count: counts[key]})
	}
	return model.DistinctValueResult{Values: result, QueryID: "demo-distinct", ElapsedMS: time.Since(started).Milliseconds(), Truncated: truncated}, nil
}

// orderIDValues lists the order IDs of a view that hold the text looked for.
// Each is on one row, so the first ones in the table's order are the list.
func (t table) orderIDValues(spec model.DistinctValueSpec, search string) (model.DistinctValueResult, bool) {
	var held []idTest
	if search != "" {
		test, _ := filterIDTest(model.Filter{Operator: "contains", Value: search})
		held = append(held, test)
	}
	matches, placed := t.matchingRows(spec.RowSearch, spec.RowSearchColumns, spec.Filters, held...)
	values := []model.DistinctValue{}
	matches.walk(0, int64(spec.Limit), func(position int64) bool {
		values = append(values, model.DistinctValue{Value: orderID(position + 1), Count: 1})
		return true
	})
	return model.DistinctValueResult{Values: values, QueryID: "demo-distinct", Truncated: matches.rows > int64(spec.Limit)}, placed
}
