package model

import (
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Date buckets let a group or pivot dimension be a date column truncated to a
// day, week, month, quarter or year. A bucketed dimension is written as
// "<column>@<bucket>" (for example "business_date@month"); the server resolves
// it to DATE_TRUNC over the column, so the browser still sends no SQL.

var DateBuckets = map[string]string{"day": "DAY", "week": "WEEK", "month": "MONTH", "quarter": "QUARTER", "year": "YEAR"}

var dateBucketLabels = map[string]string{"day": "day", "week": "week", "month": "month", "quarter": "quarter", "year": "year"}

// Fiscal buckets group a date by the fiscal year, quarter or period it falls in,
// for a fiscal year that starts in a given month. They are written "fy4", "fq4"
// and "fp4" (year, quarter, period; the digits are the start month, 1 to 12), so
// "business_date@fq4" is the fiscal quarter of a year that starts in April. A
// fiscal year is named by the calendar year in which it ends, and a value reads
// "FY2026", "FY2026 Q3" or "FY2026 P09" (the period is the fiscal month).

// FiscalBucket reads a fiscal bucket name: its kind ('y', 'q' or 'p') and the
// month the fiscal year starts in.
func FiscalBucket(bucket string) (kind byte, startMonth int, ok bool) {
	if len(bucket) < 3 || bucket[0] != 'f' || !strings.ContainsRune("yqp", rune(bucket[1])) {
		return 0, 0, false
	}
	month, err := strconv.Atoi(bucket[2:])
	if err != nil || month < 1 || month > 12 || strconv.Itoa(month) != bucket[2:] {
		return 0, 0, false
	}
	return bucket[1], month, true
}

// FiscalLabel names the fiscal year, quarter or period a day falls in.
func FiscalLabel(day time.Time, kind byte, startMonth int) string {
	month := int(day.Month())
	year := day.Year()
	if startMonth > 1 && month >= startMonth {
		year++
	}
	label := fmt.Sprintf("FY%d", year)
	position := (month-startMonth+12)%12 + 1
	switch kind {
	case 'q':
		label += fmt.Sprintf(" Q%d", (position-1)/3+1)
	case 'p':
		label += fmt.Sprintf(" P%02d", position)
	}
	return label
}

func isBucket(name string) bool {
	if _, ok := DateBuckets[name]; ok {
		return true
	}
	_, _, ok := FiscalBucket(name)
	return ok
}

// SplitDimension separates "column@bucket" into its parts. A key without a
// known bucket suffix is returned whole with an empty bucket.
func SplitDimension(key string) (column, bucket string) {
	position := strings.LastIndex(key, "@")
	if position <= 0 {
		return key, ""
	}
	if !isBucket(strings.ToLower(key[position+1:])) {
		return key, ""
	}
	return key[:position], strings.ToLower(key[position+1:])
}

// BucketedColumn is the result column for a bucketed dimension: the same
// label with the bucket named, typed as a date.
func BucketedColumn(base Column, key, bucket string) Column {
	if kind, _, ok := FiscalBucket(bucket); ok {
		base.Key = key
		base.Label = fmt.Sprintf("%s (fiscal %s)", base.Label, map[byte]string{'y': "year", 'q': "quarter", 'p': "period"}[kind])
		base.Type = "text"
		base.Format = ""
		return base
	}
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
	if kind, start, ok := FiscalBucket(bucket); ok {
		return FiscalLabel(day, kind, start), true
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
