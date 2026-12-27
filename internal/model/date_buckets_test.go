package model

import (
	"testing"
)

func TestSplitDimensionOnlyRecognizesKnownBuckets(t *testing.T) {
	if c, b := SplitDimension("business_date@month"); c != "business_date" || b != "month" {
		t.Fatalf("got %q %q", c, b)
	}
	if c, b := SplitDimension("owner@home"); c != "owner@home" || b != "" {
		t.Fatalf("an unknown suffix stays part of the column name: %q %q", c, b)
	}
	if c, b := SplitDimension("@month"); c != "@month" || b != "" {
		t.Fatalf("got %q %q", c, b)
	}
}

func TestBucketDateTextStartsEachBucket(t *testing.T) {
	cases := map[string]string{"day": "2026-10-28", "week": "2026-10-26", "month": "2026-10-01", "quarter": "2026-10-01", "year": "2026-01-01"}
	for bucket, want := range cases {
		if got, ok := BucketDateText("2026-10-28 13:45:00", bucket); !ok || got != want {
			t.Errorf("%s: got %q want %q", bucket, got, want)
		}
	}
	if _, ok := BucketDateText("soon", "month"); ok {
		t.Fatal("non-dates are not bucketed")
	}
}

func TestFiscalBucketsNameTheYearByTheCalendarYearItEndsIn(t *testing.T) {
	cases := []struct {
		date, bucket, want string
	}{
		{"2026-03-31", "fy4", "FY2026"},
		{"2026-04-01", "fy4", "FY2027"},
		{"2026-03-31", "fq4", "FY2026 Q4"},
		{"2026-04-01", "fq4", "FY2027 Q1"},
		{"2026-06-30", "fq4", "FY2027 Q1"},
		{"2026-07-01", "fq4", "FY2027 Q2"},
		{"2027-01-15", "fq4", "FY2027 Q4"},
		{"2026-04-01", "fp4", "FY2027 P01"},
		{"2027-03-31", "fp4", "FY2027 P12"},
		{"2026-12-31", "fy1", "FY2026"},
		{"2026-12-31", "fq1", "FY2026 Q4"},
		{"2026-01-01", "fp1", "FY2026 P01"},
		{"2026-10-01", "fy10", "FY2027"},
		{"2026-09-30", "fp10", "FY2026 P12"},
		{"2026-10-15T08:00:00", "fq10", "FY2027 Q1"},
	}
	for _, test := range cases {
		got, ok := BucketDateText(test.date, test.bucket)
		if !ok || got != test.want {
			t.Errorf("%s in %s = %q, want %q", test.date, test.bucket, got, test.want)
		}
	}
	for _, bad := range []string{"fy0", "fy13", "fy", "fy04", "fx4", "fq-1", "fy4x", "FY4"} {
		if _, _, ok := FiscalBucket(bad); ok && bad != "FY4" {
			t.Errorf("%q should not be a fiscal bucket", bad)
		}
	}
	if column, bucket := SplitDimension("business_date@FQ4"); column != "business_date" || bucket != "fq4" {
		t.Fatalf("split = %q %q", column, bucket)
	}
	if column, bucket := SplitDimension("business_date@fq13"); column != "business_date@fq13" || bucket != "" {
		t.Fatalf("an invalid start month is not a bucket: %q %q", column, bucket)
	}
	bucketed := BucketedColumn(Column{Label: "Business date", Type: "date", Format: "date"}, "business_date@fq4", "fq4")
	if bucketed.Type != "text" || bucketed.Label != "Business date (fiscal quarter)" {
		t.Fatalf("column = %+v", bucketed)
	}
}

func TestCalendarBucketsGroupAcrossWeeksAndYearsInCalendarOrder(t *testing.T) {
	for _, test := range []struct{ date, bucket, value, name string }{
		{"2026-10-26", "weekday", "1", "Monday"},
		{"2026-10-25", "weekday", "7", "Sunday"},
		{"2025-01-31 09:00:00", "monthofyear", "01", "January"},
		{"2026-10-26", "monthofyear", "10", "October"},
	} {
		value, ok := BucketDateText(test.date, test.bucket)
		name, named := CalendarName(value, test.bucket)
		if !ok || !named || value != test.value || name != test.name {
			t.Errorf("%s by %s = %q %q, want %q %q", test.date, test.bucket, value, name, test.value, test.name)
		}
	}
	if place, ok := CalendarNumber(" sun ", "weekday"); !ok || place != 7 {
		t.Errorf("Sun is %d", place)
	}
	for _, bad := range []string{"", "8", "Noday", "January"} {
		if _, ok := CalendarNumber(bad, "weekday"); ok {
			t.Errorf("%q is no day", bad)
		}
	}
	column := BucketedColumn(Column{Label: "Business date", Type: "date", Format: "date"}, "business_date@weekday", "weekday")
	if column.Type != "text" || column.Label != "Business date (day of week)" {
		t.Errorf("column = %+v", column)
	}
	// They are no periods: no partial marks, no latest one.
	if IsPeriodField("business_date@weekday") || IsPeriodField("business_date") || !IsPeriodField("business_date@month") || !IsPeriodField("business_date@fq4") {
		t.Error("periods are the buckets that follow one another")
	}
	spans := []DateSpan{{Column: "business_date", First: "2025-10-28", Last: "2026-10-27"}}
	if spans := PivotSpans(PivotSpec{Rows: []string{"business_date@monthofyear"}}); len(spans) != 0 {
		t.Errorf("no span is read for partial marks: %v", spans)
	}
	// Their first and last dates are read, to say when they compare unequal amounts of time.
	if spans := PivotDateSpans(PivotSpec{Rows: []string{"business_date@monthofyear"}, Columns: []string{"business_date@year", "shipped@day"}}); len(spans) != 1 || spans[0] != "business_date" {
		t.Errorf("date spans = %v", spans)
	}
	if whole := WholePeriodsOf([]string{"business_date@weekday"}, spans); whole.None || len(whole.Kept) != 0 {
		t.Errorf("whole periods = %+v", whole)
	}
	if err := ValidateFilter(Column{Key: "d", Type: "date"}, Filter{Column: "d", Operator: "on_weekday", Value: "Monday"}); err != nil {
		t.Error(err)
	}
	for _, bad := range []Filter{{Operator: "on_weekday", Value: "October"}, {Operator: "in_month", Value: "13"}} {
		if err := ValidateFilter(Column{Key: "d", Type: "date"}, bad); err == nil {
			t.Errorf("%+v is refused", bad)
		}
	}
	if err := ValidateFilter(Column{Key: "t", Type: "text"}, Filter{Operator: "on_weekday", Value: "Monday"}); err == nil {
		t.Error("only a date falls on a weekday")
	}
}
