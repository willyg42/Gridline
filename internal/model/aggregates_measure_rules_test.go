package model

import (
	"strings"
	"testing"
)

func TestMeasureTimeRulesAndRatiosValidate(t *testing.T) {
	ok := AggregateSpec{Measures: []AggregateMeasure{
		{Function: "SUM", Column: " balance ", TimeRule: "Last", TimeColumn: " day "},
		{Function: "ratio", Column: "sales", Denominator: " orders "},
		{Function: "sum", Column: "balance"},
	}}
	if err := ValidateAggregateSpec(&ok); err != nil {
		t.Fatal(err)
	}
	if got := ok.Measures[0]; got.TimeRule != "last" || got.TimeColumn != "day" || got.Column != "balance" {
		t.Fatalf("not cleaned: %#v", got)
	}
	if ok.Measures[1].Denominator != "orders" {
		t.Fatalf("not cleaned: %#v", ok.Measures[1])
	}
	if AggregateColumnKey(ok.Measures[0]) == AggregateColumnKey(ok.Measures[2]) {
		t.Fatal("a last-date sum must not share a key with a plain sum")
	}
	if label := AggregateColumnLabel(ok.Measures[0], Column{Label: "Balance"}); label != "Sum of Balance (last date)" {
		t.Fatalf("label = %q", label)
	}
	if label := AggregateColumnLabel(ok.Measures[1], Column{Label: "Sales"}, "Orders"); label != "Sales per Orders" {
		t.Fatalf("label = %q", label)
	}
	for name, measure := range map[string]AggregateMeasure{
		"a rule on an average":   {Function: "average", Column: "a", TimeRule: "last", TimeColumn: "d"},
		"an unknown rule":        {Function: "sum", Column: "a", TimeRule: "median", TimeColumn: "d"},
		"a rule without a date":  {Function: "sum", Column: "a", TimeRule: "last"},
		"a date without a rule":  {Function: "sum", Column: "a", TimeColumn: "d"},
		"a ratio without a base": {Function: "ratio", Column: "a"},
		"a divisor on a sum":     {Function: "sum", Column: "a", Denominator: "b"},
		"a rule on a ratio":      {Function: "ratio", Column: "a", Denominator: "b", TimeRule: "last", TimeColumn: "d"},
	} {
		spec := AggregateSpec{Measures: []AggregateMeasure{measure}}
		if err := ValidateAggregateSpec(&spec); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
	duplicate := AggregateSpec{Measures: []AggregateMeasure{{Function: "sum", Column: "a", TimeRule: "last", TimeColumn: "d"}, {Function: "sum", Column: "A", TimeRule: "LAST", TimeColumn: "D"}}}
	if err := ValidateAggregateSpec(&duplicate); err == nil || !strings.Contains(err.Error(), "unique") {
		t.Fatalf("duplicate: %v", err)
	}
}
