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

// Calendar buckets group dates by the day of the week or the month of the year
// they fall on, whatever the week or year: every Monday together, every
// October together. Their values are text that sorts in calendar order, "1"
// (Monday, as weeks start) to "7" and "01" to "12"; CalendarName names them.
// They are not periods: none is partial, latest or a year before another.
var calendarBucketLabels = map[string]string{"weekday": "day of week", "monthofyear": "month of year"}

// IsCalendarBucket says whether a bucket is the day of week or month of year.
func IsCalendarBucket(bucket string) bool { return calendarBucketLabels[bucket] != "" }

// CalendarName is the name of a calendar bucket's value: "Monday" for "1".
func CalendarName(value, bucket string) (string, bool) {
	number, err := strconv.Atoi(value)
	switch {
	case err != nil || number < 1:
	case bucket == "weekday" && number <= 7:
		return time.Weekday(number % 7).String(), true
	case bucket == "monthofyear" && number <= 12:
		return time.Month(number).String(), true
	}
	return "", false
}

// CalendarNumber reads a day or month name, in full or its first three
// letters, as its place in the week (Monday is 1) or the year.
func CalendarNumber(name, bucket string) (int, bool) {
	name = strings.TrimSpace(name)
	for number := 1; number <= 12; number++ {
		full, ok := CalendarName(strconv.Itoa(number), bucket)
		if ok && (strings.EqualFold(name, full) || strings.EqualFold(name, full[:3])) {
			return number, true
		}
	}
	return 0, false
}

// IsPeriodField says whether a pivot field is a date grouped into periods that
// follow one another (weeks, months, fiscal quarters).
func IsPeriodField(field string) bool {
	_, bucket := SplitDimension(field)
	return bucket != "" && !IsCalendarBucket(bucket) && !IsNumberBand(bucket)
}

func isBucket(name string) bool {
	if IsCalendarBucket(name) || IsNumberBand(name) {
		return true
	}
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
	if band, ok := ReadNumberBand(bucket); ok {
		base.Key = key
		base.Label = fmt.Sprintf("%s (%s)", base.Label, band.Name())
		base.Type = "text"
		base.Format = ""
		return base
	}
	if IsCalendarBucket(bucket) {
		base.Key = key
		base.Label = fmt.Sprintf("%s (%s)", base.Label, calendarBucketLabels[bucket])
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
	case "weekday":
		return strconv.Itoa((int(day.Weekday())+6)%7 + 1), true
	case "monthofyear":
		return fmt.Sprintf("%02d", int(day.Month())), true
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
