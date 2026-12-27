package model

import (
	"context"
	"errors"
	"math"
	"strings"
)

// Column statistics summarize one column over a worksheet's current search,
// filters and calculated columns. They are computed by the provider on request
// and return a fixed, small amount of data however large the source is.
const (
	ColumnStatisticsBuckets   = 10
	ColumnStatisticsTopValues = 10
)

type ColumnStatisticsSpec struct {
	Source            string                 `json:"source"`
	Column            string                 `json:"column"`
	Search            string                 `json:"search"`
	SearchColumns     []string               `json:"searchColumns,omitempty"`
	Filters           []Filter               `json:"filters"`
	CalculatedColumns []CalculatedColumnSpec `json:"calculatedColumns,omitempty"`
}

// HistogramBucket counts the values from Low up to High. Every bucket but the
// last excludes High; the last includes it. Dates are in seconds since 1970.
type HistogramBucket struct {
	Low   float64 `json:"low"`
	High  float64 `json:"high"`
	Count int64   `json:"count"`
}

type ColumnStatistics struct {
	Column string `json:"column"`
	// Kind is "number", "date" or "text". Numbers and dates have a histogram;
	// text has its most common values.
	Kind     string `json:"kind"`
	Rows     int64  `json:"rows"`
	Blank    int64  `json:"blank"`
	Distinct int64  `json:"distinct"`
	// DistinctApproximate is true when the provider estimated the distinct
	// count rather than counting it exactly.
	DistinctApproximate bool `json:"distinctApproximate"`
	Minimum             any  `json:"minimum"`
	Maximum             any  `json:"maximum"`
	// Sum, Average, Median and the quartiles are filled for number columns only.
	Sum     any `json:"sum,omitempty"`
	Average any `json:"average,omitempty"`
	Median  any `json:"median,omitempty"`
	// LowerQuartile and UpperQuartile are the 25th and 75th percentiles.
	LowerQuartile any `json:"lowerQuartile,omitempty"`
	UpperQuartile any `json:"upperQuartile,omitempty"`
	// MedianApproximate is true when the provider estimated the median and
	// the quartiles.
	MedianApproximate bool              `json:"medianApproximate,omitempty"`
	Histogram         []HistogramBucket `json:"histogram,omitempty"`
	TopValues         []DistinctValue   `json:"topValues,omitempty"`
	QueryID           string            `json:"queryId"`
	ElapsedMS         int64             `json:"elapsedMs"`
}

type TableColumnStatistician interface {
	ColumnStatistics(context.Context, ColumnStatisticsSpec) (ColumnStatistics, error)
}

func ValidateColumnStatisticsSpec(spec *ColumnStatisticsSpec) error {
	spec.Column = strings.TrimSpace(spec.Column)
	if spec.Column == "" {
		return errors.New("column statistics require a column")
	}
	if len(spec.Search) > 500 {
		return errors.New("search cannot exceed 500 characters")
	}
	searchColumns, err := ValidateSearchColumns(spec.SearchColumns)
	if err != nil {
		return err
	}
	spec.SearchColumns = searchColumns
	query := QuerySpec{Limit: 25, Direction: "asc", Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns}
	if err := ValidateQuerySpec(&query); err != nil {
		return err
	}
	spec.Filters = query.Filters
	return nil
}

// StatisticsKind maps a column's display type to the kind of summary it gets.
func StatisticsKind(columnType string) string {
	switch strings.ToLower(strings.TrimSpace(columnType)) {
	case "number", "currency", "percent":
		return "number"
	case "date":
		return "date"
	default:
		return "text"
	}
}

// HistogramWidth is the width of each of the equal buckets between low and
// high. A column with a single value gets one bucket of width one.
func HistogramWidth(low, high float64) float64 {
	if high <= low {
		return 1
	}
	return (high - low) / ColumnStatisticsBuckets
}

// HistogramBucketIndex places a value in one of the buckets, putting the
// maximum in the last bucket rather than one past it.
func HistogramBucketIndex(value, low, width float64) int {
	index := int(math.Floor((value - low) / width))
	if index < 0 {
		return 0
	}
	if index >= ColumnStatisticsBuckets {
		return ColumnStatisticsBuckets - 1
	}
	return index
}

// Histogram turns bucket counts into the buckets shown, including empty ones
// so the bars keep their positions.
func Histogram(low, high float64, counts map[int]int64) []HistogramBucket {
	if high <= low {
		return []HistogramBucket{{Low: low, High: high, Count: counts[0]}}
	}
	width := HistogramWidth(low, high)
	buckets := make([]HistogramBucket, ColumnStatisticsBuckets)
	for index := range buckets {
		bucketHigh := low + width*float64(index+1)
		if index == ColumnStatisticsBuckets-1 {
			bucketHigh = high
		}
		buckets[index] = HistogramBucket{Low: low + width*float64(index), High: bucketHigh, Count: counts[index]}
	}
	return buckets
}
