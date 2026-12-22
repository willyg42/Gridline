package demo

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

func (Provider) DistinctValues(_ context.Context, spec model.DistinctValueSpec) (model.DistinctValueResult, error) {
	if err := model.ValidateDistinctValueSpec(&spec); err != nil {
		return model.DistinctValueResult{}, err
	}
	if spec.Source != "" && spec.Source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return model.DistinctValueResult{}, errors.New("unknown demo source")
	}
	if _, found := demoColumn(spec.Column); !found {
		return model.DistinctValueResult{}, fmt.Errorf("unknown distinct-value column %q", spec.Column)
	}
	started := time.Now()
	counts := make(map[string]int64)
	values := make(map[string]any)
	search := strings.ToLower(strings.TrimSpace(spec.Search))
	for rowIndex := int64(0); rowIndex < 100_000; rowIndex++ {
		row := Row(rowIndex)
		if (spec.RowSearch != "" && !rowMatches(row, spec.RowSearch, spec.RowSearchColumns)) || !RowMatchesFilters(row, spec.Filters) {
			continue
		}
		value := row[spec.Column]
		text := fmt.Sprint(value)
		if search != "" && !strings.Contains(strings.ToLower(text), search) {
			continue
		}
		counts[text]++
		values[text] = value
	}
	keys := make([]string, 0, len(counts))
	for key := range counts {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool {
		if counts[keys[i]] == counts[keys[j]] {
			return strings.ToLower(keys[i]) < strings.ToLower(keys[j])
		}
		return counts[keys[i]] > counts[keys[j]]
	})
	truncated := len(keys) > spec.Limit
	if truncated {
		keys = keys[:spec.Limit]
	}
	result := make([]model.DistinctValue, 0, len(keys))
	for _, key := range keys {
		result = append(result, model.DistinctValue{Value: values[key], Count: counts[key]})
	}
	return model.DistinctValueResult{Values: result, QueryID: "demo-distinct", ElapsedMS: time.Since(started).Milliseconds(), Truncated: truncated}, nil
}
