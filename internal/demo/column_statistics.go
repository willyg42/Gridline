package demo

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// ColumnStatistics counts exactly over every demo row: one cycle of the
// table, each row counted as the rows it stands for (see cycle.go). The order
// ID, different on every row, is counted from where its matching rows fall. A
// small table is read whole.
func (provider Provider) ColumnStatistics(_ context.Context, spec model.ColumnStatisticsSpec) (model.ColumnStatistics, error) {
	if err := model.ValidateColumnStatisticsSpec(&spec); err != nil {
		return model.ColumnStatistics{}, err
	}
	calculated, searchColumns, _, err := provider.ruledSummary(spec.Source, spec.CalculatedColumns, spec.Search, spec.SearchColumns, spec.Filters, spec.Column)
	if err != nil {
		return model.ColumnStatistics{}, err
	}
	spec.CalculatedColumns, spec.SearchColumns = calculated, searchColumns
	t, err := tableIn(spec.Source, spec.CalculatedColumns)
	if err != nil {
		return model.ColumnStatistics{}, err
	}
	column, found := t.column(spec.Column)
	if !found {
		return model.ColumnStatistics{}, fmt.Errorf("unknown column %q", spec.Column)
	}
	started := time.Now()
	result := model.ColumnStatistics{Column: spec.Column, Kind: model.StatisticsKind(column.Type)}
	if t.fixed == nil && spec.Column == "order_id" {
		matches, placed := t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters)
		if !placed {
			return model.ColumnStatistics{}, errNotCounted
		}
		orderIDStatistics(&result, matches)
	} else {
		counts := make(map[string]int64)
		textValues := make(map[string]any)
		numbers := make([]weightedNumber, 0, 1024)
		var minimum, maximum any
		_, err := t.visitView(spec.Search, spec.SearchColumns, spec.Filters, t.readsOrderID(spec.Column), false, func(_ int64, row map[string]any, weight int64) error {
			result.Rows += weight
			value := row[spec.Column]
			text := fmt.Sprint(value)
			if value == nil || strings.TrimSpace(text) == "" {
				result.Blank += weight
				return nil
			}
			counts[text] += weight
			textValues[text] = value
			if minimum == nil || compareFilterValues(value, fmt.Sprint(minimum)) < 0 {
				minimum = value
			}
			if maximum == nil || compareFilterValues(value, fmt.Sprint(maximum)) > 0 {
				maximum = value
			}
			if number, ok := statisticsNumber(result.Kind, value); ok {
				numbers = append(numbers, weightedNumber{number, weight})
			}
			return nil
		})
		if err != nil {
			return model.ColumnStatistics{}, err
		}
		result.Distinct = int64(len(counts))
		result.Minimum, result.Maximum = minimum, maximum
		if result.Kind == "text" {
			result.TopValues = topValues(counts, textValues)
		} else if len(numbers) > 0 {
			result.Histogram = histogram(numbers)
			if result.Kind == "number" {
				var sum exactSum
				rows := int64(0)
				for _, number := range numbers {
					sum.add(number.value, number.rows)
					rows += number.rows
				}
				total := sum.value()
				result.Sum, result.Average, result.Median = total, total/float64(rows), weightedMedian(numbers)
				result.LowerQuartile, result.UpperQuartile = weightedPercentile(numbers, 0.25), weightedPercentile(numbers, 0.75)
			}
		}
	}
	result.QueryID = "demo-column-statistics"
	result.ElapsedMS = time.Since(started).Milliseconds()
	return result, nil
}

type weightedNumber struct {
	value float64
	rows  int64
}

// orderIDStatistics describes the order ID over the rows that match. Each
// row has its own ID, ORD- and its row number, so the count of distinct IDs is
// the count of rows, the lowest is the first match and the highest the last.
func orderIDStatistics(result *model.ColumnStatistics, matches cycleMatches) {
	result.Rows, result.Distinct = matches.rows, matches.rows
	if matches.rows == 0 {
		return
	}
	matches.walk(0, model.ColumnStatisticsTopValues, func(position int64) bool {
		result.TopValues = append(result.TopValues, model.DistinctValue{Value: orderID(position + 1), Count: 1})
		return true
	})
	result.Minimum, result.Maximum = orderID(matches.tablePosition(0)+1), orderID(matches.tablePosition(matches.rows-1)+1)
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

func histogram(numbers []weightedNumber) []model.HistogramBucket {
	low, high := numbers[0].value, numbers[0].value
	for _, number := range numbers {
		low, high = min(low, number.value), max(high, number.value)
	}
	width := model.HistogramWidth(low, high)
	counts := make(map[int]int64, model.ColumnStatisticsBuckets)
	for _, number := range numbers {
		counts[model.HistogramBucketIndex(number.value, low, width)] += number.rows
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
