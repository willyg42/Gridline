package model

import "testing"

// The same bands and labels are tested in web/app/field-keys.test.js.
func TestNumberBandsLeaveNoGapAndNoOverlap(t *testing.T) {
	for _, test := range []struct {
		bucket string
		number float64
		value  float64
		label  string
	}{
		{"by5000$", 17800, 15000, "$15,000 to under $20,000"},
		{"by5000$", 19999.99, 15000, "$15,000 to under $20,000"},
		{"by5000$", 20000, 20000, "$20,000 to under $25,000"},
		{"by5000$", -1, -5000, "-$5,000 to under $0"},
		{"by5000from15000to22000$", 14999.5, 10000, "Under $15,000"},
		{"by5000from15000to22000$", 21999, 20000, "$20,000 to under $22,000"},
		{"by5000from15000to22000$", 22000, 22000, "$22,000 or more"},
		{"by5000from2500", 7499, 2500, "2,500 to under 7,500"},
		{"by5000to10000", -5001, -10000, "-10,000 to under -5,000"},
		{"by0.1", 0.3, 0.3, "0.3 to under 0.4"},
		{"by0.5$", 0.75, 0.5, "$0.50 to under $1.00"},
		{"by0.05%", 0.205, 0.2, "20% to under 25%"},
	} {
		band, ok := ReadNumberBand(test.bucket)
		if !ok {
			t.Fatalf("%s is not read", test.bucket)
		}
		if got := band.Of(test.number); got != test.value {
			t.Errorf("%s: %v is in the band of %v, want %v", test.bucket, test.number, got, test.value)
		}
		if got := band.Label(test.value); got != test.label {
			t.Errorf("%s: %v reads %q, want %q", test.bucket, test.value, got, test.label)
		}
	}
	for _, bucket := range []string{"by0", "by-5", "by", "by5from10to10", "by5from10to1", "by1from0to5000", "by1e3", "by5000;", "by5'", "by5from", "by.5", "by1.1234567"} {
		if _, ok := ReadNumberBand(bucket); ok {
			t.Errorf("%q is taken as bands", bucket)
		}
	}
	if column, bucket := SplitDimension("NET_SALES@by5000from15000$"); column != "NET_SALES" || bucket != "by5000from15000$" {
		t.Fatalf("split as %q and %q", column, bucket)
	}
	if IsPeriodField("NET_SALES@by5000") {
		t.Fatal("a band is no period")
	}
	if got := BucketedColumn(Column{Label: "Net sales", Type: "currency"}, "k", "by5000from15000to150000$"); got.Label != "Net sales (by $5,000 from $15,000 to $150,000)" || got.Type != "text" {
		t.Fatalf("named %+v", got)
	}
	for _, refused := range [][2]string{{"text", "by5"}, {"date", "by5"}, {"currency", "month"}} {
		if GroupingRefusal("X", refused[0], refused[1]) == nil {
			t.Errorf("%v is allowed", refused)
		}
	}
}
