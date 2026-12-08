package model

import "testing"

func TestColumnStatisticsSpecNeedsAColumnAndValidFilters(t *testing.T) {
	if err := ValidateColumnStatisticsSpec(&ColumnStatisticsSpec{Column: "  "}); err == nil {
		t.Fatal("a blank column must be refused")
	}
	spec := ColumnStatisticsSpec{Column: " region ", Filters: []Filter{{Column: "region", Operator: "not_an_operator"}}}
	if err := ValidateColumnStatisticsSpec(&spec); err == nil {
		t.Fatal("filters are validated like a page query's")
	}
	spec = ColumnStatisticsSpec{Column: " region "}
	if err := ValidateColumnStatisticsSpec(&spec); err != nil || spec.Column != "region" {
		t.Fatalf("column = %q err = %v", spec.Column, err)
	}
}

func TestStatisticsKindFollowsTheColumnType(t *testing.T) {
	for columnType, kind := range map[string]string{"number": "number", "currency": "number", "percent": "number", "date": "date", "text": "text", "status": "text", "": "text"} {
		if got := StatisticsKind(columnType); got != kind {
			t.Fatalf("StatisticsKind(%q) = %q, want %q", columnType, got, kind)
		}
	}
}

func TestHistogramHasTenEqualBucketsAndKeepsTheMaximum(t *testing.T) {
	width := HistogramWidth(0, 100)
	if width != 10 {
		t.Fatalf("width = %v", width)
	}
	counts := map[int]int64{}
	for _, value := range []float64{0, 9.99, 10, 55, 100} {
		counts[HistogramBucketIndex(value, 0, width)]++
	}
	buckets := Histogram(0, 100, counts)
	if len(buckets) != ColumnStatisticsBuckets {
		t.Fatalf("buckets = %d", len(buckets))
	}
	if buckets[0].Count != 2 || buckets[1].Count != 1 || buckets[5].Count != 1 || buckets[9].Count != 1 {
		t.Fatalf("buckets = %+v", buckets)
	}
	if buckets[9].Low != 90 || buckets[9].High != 100 || buckets[3].Count != 0 {
		t.Fatalf("empty buckets keep their place and the last ends at the maximum: %+v", buckets)
	}
}

func TestHistogramOfASingleValueIsOneBucket(t *testing.T) {
	buckets := Histogram(7, 7, map[int]int64{HistogramBucketIndex(7, 7, HistogramWidth(7, 7)): 4})
	if len(buckets) != 1 || buckets[0].Count != 4 || buckets[0].Low != 7 || buckets[0].High != 7 {
		t.Fatalf("buckets = %+v", buckets)
	}
}
