package main

import (
	"fmt"
	"strings"
	"time"
)

// Date buckets let a group or pivot dimension be a date column truncated to a
// day, week, month, quarter or year. A bucketed dimension is written as
// "<column>@<bucket>" (for example "business_date@month"); the server resolves
// it to DATE_TRUNC over the column, so the browser still sends no SQL.

var dateBuckets = map[string]string{"day": "DAY", "week": "WEEK", "month": "MONTH", "quarter": "QUARTER", "year": "YEAR"}

var dateBucketLabels = map[string]string{"day": "day", "week": "week", "month": "month", "quarter": "quarter", "year": "year"}

// splitDimension separates "column@bucket" into its parts. A key without a
// known bucket suffix is returned whole with an empty bucket.
func splitDimension(key string) (column, bucket string) {
	position := strings.LastIndex(key, "@")
	if position <= 0 {
		return key, ""
	}
	if _, ok := dateBuckets[strings.ToLower(key[position+1:])]; !ok {
		return key, ""
	}
	return key[:position], strings.ToLower(key[position+1:])
}

// bucketedColumn is the result column for a bucketed dimension: the same
// label with the bucket named, typed as a date.
func bucketedColumn(base Column, key, bucket string) Column {
	base.Key = key
	base.Label = fmt.Sprintf("%s (%s)", base.Label, dateBucketLabels[bucket])
	base.Type = "date"
	base.Format = ""
	return base
}

// resolveDimension resolves a group or pivot dimension to its result column and
// SQL expression, supporting date buckets.
func (provider *SnowflakeProvider) resolveDimension(key string) (Column, string, error) {
	base, bucket := splitDimension(key)
	column, found := provider.resolveColumn(base)
	if !found {
		return Column{}, "", fmt.Errorf("unknown group column %q", key)
	}
	identifier := quoteSnowflakeIdentifier(column.name)
	if bucket == "" {
		return column.ui, identifier, nil
	}
	if column.ui.Type != "date" {
		return Column{}, "", fmt.Errorf("column %q is not a date and cannot be grouped by %s", base, bucket)
	}
	return bucketedColumn(column.ui, key, bucket), fmt.Sprintf("DATE_TRUNC('%s', TO_DATE(%s))", dateBuckets[bucket], identifier), nil
}

// bucketDateText truncates an ISO date (or timestamp) text to a bucket start.
func bucketDateText(value, bucket string) (string, bool) {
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
