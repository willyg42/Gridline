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
