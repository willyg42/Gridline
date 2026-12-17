package demo

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// ColumnStatistics counts exactly over the bounded demo rows.
func (Provider) ColumnStatistics(_ context.Context, spec model.ColumnStatisticsSpec) (model.ColumnStatistics, error) {
	if err := model.ValidateColumnStatisticsSpec(&spec); err != nil {
		return model.ColumnStatistics{}, err
	}
	if spec.Source != "" && spec.Source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return model.ColumnStatistics{}, errors.New("unknown demo source")
	}
	column, found := demoColumn(spec.Column)
	if !found {
		return model.ColumnStatistics{}, fmt.Errorf("unknown column %q", spec.Column)
	}
	started := time.Now()
	result := model.ColumnStatistics{Column: spec.Column, Kind: model.StatisticsKind(column.Type)}
	counts := make(map[string]int64)
	textValues := make(map[string]any)
	numbers := make([]float64, 0, 1024)
	var minimum, maximum any
	for rowIndex := int64(0); rowIndex < 100_000; rowIndex++ {
		row := Row(rowIndex)
		if (spec.Search != "" && !rowMatches(row, spec.Search, spec.SearchColumns)) || !RowMatchesFilters(row, spec.Filters) {
			continue
		}
		result.Rows++
		value := row[spec.Column]
		text := fmt.Sprint(value)
		if value == nil || strings.TrimSpace(text) == "" {
			result.Blank++
			continue
		}
		counts[text]++
		textValues[text] = value
		if minimum == nil || compareFilterValues(value, fmt.Sprint(minimum)) < 0 {
			minimum = value
		}
		if maximum == nil || compareFilterValues(value, fmt.Sprint(maximum)) > 0 {
			maximum = value
		}
		if number, ok := statisticsNumber(result.Kind, value); ok {
			numbers = append(numbers, number)
		}
	}
	result.Distinct = int64(len(counts))
	result.Minimum, result.Maximum = minimum, maximum
	if result.Kind == "text" {
		result.TopValues = topValues(counts, textValues)
	} else if len(numbers) > 0 {
		result.Histogram = histogram(numbers)
		if result.Kind == "number" {
			total := 0.0
			for _, number := range numbers {
				total += number
			}
			result.Sum, result.Average = total, total/float64(len(numbers))
		}
	}
	result.QueryID = "demo-column-statistics"
	result.ElapsedMS = time.Since(started).Milliseconds()
	return result, nil
}

func statisticsNumber(kind string, value any) (float64, bool) {
	switch kind {
	case "number":
		number, err := strconv.ParseFloat(fmt.Sprint(value), 64)
		return number, err == nil
	case "date":
		date, err := time.Parse("2006-01-02", fmt.Sprint(value))
		if err != nil {
			return 0, false
		}
		return float64(date.Unix()), true
	}
	return 0, false
}

func histogram(numbers []float64) []model.HistogramBucket {
	low, high := numbers[0], numbers[0]
	for _, number := range numbers {
		low, high = min(low, number), max(high, number)
	}
	width := model.HistogramWidth(low, high)
	counts := make(map[int]int64, model.ColumnStatisticsBuckets)
	for _, number := range numbers {
		counts[model.HistogramBucketIndex(number, low, width)]++
	}
	return model.Histogram(low, high, counts)
}

func topValues(counts map[string]int64, values map[string]any) []model.DistinctValue {
	keys := make([]string, 0, len(counts))
	for key := range counts {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool {
		if counts[keys[i]] == counts[keys[j]] {
			return keys[i] < keys[j]
		}
		return counts[keys[i]] > counts[keys[j]]
	})
	if len(keys) > model.ColumnStatisticsTopValues {
		keys = keys[:model.ColumnStatisticsTopValues]
	}
	result := make([]model.DistinctValue, len(keys))
	for index, key := range keys {
		result[index] = model.DistinctValue{Value: values[key], Count: counts[key]}
	}
	return result
}
