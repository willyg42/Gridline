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
	t, err := tableFor(spec.CalculatedColumns)
	if err != nil {
		return model.DistinctValueResult{}, err
	}
	if _, found := t.column(spec.Column); !found {
		return model.DistinctValueResult{}, fmt.Errorf("unknown distinct-value column %q", spec.Column)
	}
	started := time.Now()
	counts := make(map[string]int64)
	values := make(map[string]any)
	search := strings.ToLower(strings.TrimSpace(spec.Search))
	// One cycle, each row counted as the rows it stands for, covers the table.
	// Order IDs are each on one row, so a list of them counts each once.
	byOrderID := t.dependsOnOrderID(spec.RowSearch, spec.RowSearchColumns, spec.Filters, spec.Column)
	_ = t.visitCycle(byOrderID, func(_ int64, row map[string]any, weight int64) error {
		if (spec.RowSearch != "" && !rowMatches(row, spec.RowSearch, spec.RowSearchColumns)) || !RowMatchesFilters(row, spec.Filters) {
			return nil
		}
		value := row[spec.Column]
		text := fmt.Sprint(value)
		if search != "" && !strings.Contains(strings.ToLower(text), search) {
			return nil
		}
		counts[text] += weight
		values[text] = value
		return nil
	})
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
