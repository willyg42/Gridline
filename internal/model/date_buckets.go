package model

import (
	"fmt"
	"strings"
	"time"
)

// Date buckets let a group or pivot dimension be a date column truncated to a
// day, week, month, quarter or year. A bucketed dimension is written as
// "<column>@<bucket>" (for example "business_date@month"); the server resolves
// it to DATE_TRUNC over the column, so the browser still sends no SQL.

var DateBuckets = map[string]string{"day": "DAY", "week": "WEEK", "month": "MONTH", "quarter": "QUARTER", "year": "YEAR"}

var dateBucketLabels = map[string]string{"day": "day", "week": "week", "month": "month", "quarter": "quarter", "year": "year"}

// SplitDimension separates "column@bucket" into its parts. A key without a
// known bucket suffix is returned whole with an empty bucket.
func SplitDimension(key string) (column, bucket string) {
	position := strings.LastIndex(key, "@")
	if position <= 0 {
		return key, ""
	}
	if _, ok := DateBuckets[strings.ToLower(key[position+1:])]; !ok {
		return key, ""
	}
	return key[:position], strings.ToLower(key[position+1:])
}

// BucketedColumn is the result column for a bucketed dimension: the same
// label with the bucket named, typed as a date.
func BucketedColumn(base Column, key, bucket string) Column {
	base.Key = key
	base.Label = fmt.Sprintf("%s (%s)", base.Label, dateBucketLabels[bucket])
	base.Type = "date"
	base.Format = "date"
	return base
}

// BucketDateText truncates an ISO date (or timestamp) text to a bucket start.
func BucketDateText(value, bucket string) (string, bool) {
	if len(value) < 10 {
		return "", false
	}
	day, err := time.Parse("2006-01-02", value[:10])
	if err != nil {
		return "", false
	}
	switch bucket {
	case "week":
		day = day.AddDate(0, 0, -((int(day.Weekday()) + 6) % 7))
	case "month":
		day = time.Date(day.Year(), day.Month(), 1, 0, 0, 0, 0, time.UTC)
	case "quarter":
		day = time.Date(day.Year(), time.Month((int(day.Month())-1)/3*3+1), 1, 0, 0, 0, 0, time.UTC)
	case "year":
		day = time.Date(day.Year(), time.January, 1, 0, 0, 0, 0, time.UTC)
	}
	return day.Format("2006-01-02"), true
}
