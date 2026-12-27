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
func (Provider) ColumnStatistics(_ context.Context, spec model.ColumnStatisticsSpec) (model.ColumnStatistics, error) {
	if err := model.ValidateColumnStatisticsSpec(&spec); err != nil {
		return model.ColumnStatistics{}, err
	}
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
	matches := func(row map[string]any) bool {
		return (spec.Search == "" || rowMatches(row, spec.Search, spec.SearchColumns)) && RowMatchesFilters(row, spec.Filters)
	}
	if spec.Column == "order_id" && !t.dependsOnOrderID(spec.Search, spec.SearchColumns, spec.Filters) {
		t.orderIDStatistics(&result, matches)
	} else {
		byOrderID := t.dependsOnOrderID(spec.Search, spec.SearchColumns, spec.Filters, spec.Column)
		counts := make(map[string]int64)
		textValues := make(map[string]any)
		numbers := make([]weightedNumber, 0, 1024)
		var minimum, maximum any
		_ = t.visitCycle(byOrderID, func(_ int64, row map[string]any, weight int64) error {
			if !matches(row) {
				return nil
			}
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
func (t table) orderIDStatistics(result *model.ColumnStatistics, matches func(map[string]any) bool) {
	first, last := int64(-1), int64(-1)
	for index := int64(0); index < demoPeriod; index++ {
		if !matches(t.row(index)) {
			continue
		}
		result.Rows += cycleWeight(index)
		if first < 0 {
			first = index
		}
		// The last match is in the part-filled last cycle when it reaches that far.
		position := (RowCount/demoPeriod)*demoPeriod + index
		if position >= RowCount {
			position -= demoPeriod
		}
		last = max(last, position)
		if len(result.TopValues) < model.ColumnStatisticsTopValues {
			result.TopValues = append(result.TopValues, model.DistinctValue{Value: Row(index)["order_id"], Count: 1})
		}
	}
	result.Distinct = result.Rows
	if first >= 0 {
		result.Minimum, result.Maximum = Row(first)["order_id"], Row(last)["order_id"]
	}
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
