package model

import (
	"strings"
	"testing"
)

func TestValidateAggregateSpec(t *testing.T) {
	spec := AggregateSpec{Dimensions: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}}
	if err := ValidateAggregateSpec(&spec); err != nil {
		t.Fatalf("valid aggregate spec: %v", err)
	}
	if spec.Limit != MaximumAggregateRows {
		t.Fatalf("default limit = %d, want %d", spec.Limit, MaximumAggregateRows)
	}
	normalized := AggregateSpec{Dimensions: []string{" region "}, Measures: []AggregateMeasure{{Function: " SUM ", Column: " net_sales "}}}
	if err := ValidateAggregateSpec(&normalized); err != nil {
		t.Fatalf("normalize aggregate spec: %v", err)
	}
	if normalized.Dimensions[0] != "region" || normalized.Measures[0].Function != "sum" || normalized.Measures[0].Column != "net_sales" {
		t.Fatalf("aggregate spec was not normalized: %#v", normalized)
	}

	invalid := AggregateSpec{Dimensions: []string{"region", "region"}, Measures: []AggregateMeasure{{Function: "sum", Column: "net_sales"}}}
	if err := ValidateAggregateSpec(&invalid); err == nil {
		t.Fatal("expected duplicate dimensions to fail")
	}

	invalid = AggregateSpec{Dimensions: []string{"region"}, Measures: []AggregateMeasure{{Function: "stddev", Column: "net_sales"}}}
	if err := ValidateAggregateSpec(&invalid); err == nil {
		t.Fatal("expected unsupported function to fail")
	}
	for _, function := range []string{"distinct", "median"} {
		valid := AggregateSpec{Dimensions: []string{"region"}, Measures: []AggregateMeasure{{Function: function, Column: "net_sales"}}}
		if err := ValidateAggregateSpec(&valid); err != nil {
			t.Fatalf("%s: %v", function, err)
		}
		missing := AggregateSpec{Dimensions: []string{"region"}, Measures: []AggregateMeasure{{Function: function}}}
		if err := ValidateAggregateSpec(&missing); err == nil {
			t.Fatalf("%s without a column should fail", function)
		}
	}
}

func TestValidatePivotSpec(t *testing.T) {
	decimals := 2
	spec := PivotSpec{Rows: []string{" region "}, Columns: []string{" status "}, Measures: []AggregateMeasure{{Function: " SUM ", Column: " net_sales ", Format: "currency", Decimals: &decimals}}, RowRule: &PivotRowRule{MeasureIndex: 0, Direction: " DESC ", Limit: 10, Operator: "greater_than", Value: 100}}
	if err := ValidatePivotSpec(&spec); err != nil {
		t.Fatalf("valid pivot spec: %v", err)
	}
	if spec.Rows[0] != "region" || spec.Columns[0] != "status" || spec.Measures[0].Function != "sum" || spec.Measures[0].Format != "currency" || spec.RowRule.Direction != "desc" {
		t.Fatalf("pivot spec was not normalized: %#v", spec)
	}
	invalid := PivotSpec{Rows: []string{"region"}, Columns: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}}
	if err := ValidatePivotSpec(&invalid); err == nil {
		t.Fatal("expected a field repeated across pivot axes to fail")
	}
	fielded := PivotSpec{Rows: []string{"region", "restaurant"}, Measures: []AggregateMeasure{{Function: "count"}}, RowRule: &PivotRowRule{Direction: "desc", Field: " REGION "}}
	if err := ValidatePivotSpec(&fielded); err != nil || fielded.RowRule.Field != "region" || fielded.RowRuleLevel() != 0 {
		t.Fatalf("a ranked row field is matched to its row: %v %#v", err, fielded.RowRule)
	}
	single := PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{{Function: "count"}}, RowRule: &PivotRowRule{Direction: "desc", Field: "region"}}
	if err := ValidatePivotSpec(&single); err != nil || single.RowRule.Field != "" || single.RowRuleLevel() != -1 {
		t.Fatalf("ranking the only row field is ranking whole rows: %v %#v", err, single.RowRule)
	}
	invalid = PivotSpec{Rows: []string{"region"}, Columns: []string{"status"}, Measures: []AggregateMeasure{{Function: "count"}}, RowRule: &PivotRowRule{MeasureIndex: 2, Direction: "desc"}}
	if err := ValidatePivotSpec(&invalid); err == nil {
		t.Fatal("expected an invalid row-rule measure to fail")
	}
}

func TestPivotMeasuresAcceptFinanceDisplayFormats(t *testing.T) {
	for _, format := range []string{"accounting", "thousands", "millions", " Millions "} {
		spec := PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{{Function: "sum", Column: "net_sales", Format: format}}}
		if err := ValidatePivotSpec(&spec); err != nil {
			t.Fatalf("format %q: %v", format, err)
		}
	}
	spec := PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{{Function: "sum", Column: "net_sales", Format: "bitcoin"}}}
	if err := ValidatePivotSpec(&spec); err == nil {
		t.Fatal("expected an unknown display format to fail")
	}
}

func TestPivotMeasureConditions(t *testing.T) {
	open := &Filter{Column: " status ", Operator: "Equals", Value: "Open"}
	spec := PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{
		{Function: "sum", Column: "net_sales"},
		{Function: "sum", Column: "net_sales", When: open},
		{Function: "sum", Column: "net_sales", When: &Filter{Column: "status", Operator: "equals", Value: "Closed"}},
	}}
	if err := ValidatePivotSpec(&spec); err != nil {
		t.Fatalf("the same value with different conditions is allowed: %v", err)
	}
	keys := map[string]bool{}
	for _, measure := range spec.Measures {
		keys[AggregateColumnKey(measure)] = true
	}
	if len(keys) != 3 {
		t.Fatalf("each condition has its own key: %v", keys)
	}
	if got := AggregateColumnKey(spec.Measures[1]); got != "__aggregate__sum__net_sales__if__status__equals__Open" {
		t.Fatalf("key = %q", got)
	}
	if spec.Measures[1].When.Column != "status" || spec.Measures[1].When.Operator != "equals" {
		t.Fatalf("condition not cleaned: %#v", spec.Measures[1].When)
	}
	if got := AggregateColumnLabel(spec.Measures[1], Column{Label: "Net sales"}); got != "Sum of Net sales where status equals Open" {
		t.Fatalf("label = %q", got)
	}
	if got := AggregateColumnKey(AggregateMeasure{Function: "count", When: &Filter{Column: "net_sales", Operator: "between", Value: "1", ValueTo: "9"}}); got != "__aggregate__count__rows__if__net_sales__between__1__9" {
		t.Fatalf("range key = %q", got)
	}
	if got := AggregateColumnKey(AggregateMeasure{Function: "count", When: &Filter{Column: "status", Operator: "is_blank"}}); got != "__aggregate__count__rows__if__status__is_blank" {
		t.Fatalf("blank key = %q", got)
	}
	if got := AggregateColumnKey(AggregateMeasure{Function: "count", When: &Filter{Column: "business_date", Operator: "last_month", Value: "ignored"}}); got != "__aggregate__count__rows__if__business_date__last_month" {
		t.Fatalf("a span from today takes no value in its key, as in the browser: %q", got)
	}

	duplicate := PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{{Function: "sum", Column: "net_sales", When: open}, {Function: "sum", Column: "net_sales", When: &Filter{Column: "status", Operator: "equals", Value: "Open"}}}}
	if err := ValidatePivotSpec(&duplicate); err == nil {
		t.Fatal("the same condition twice is a duplicate value")
	}
	for name, when := range map[string]*Filter{
		"no column":   {Operator: "equals", Value: "x"},
		"no operator": {Column: "status"},
		"a list":      {Column: "status", Operator: "in_list", Value: "a,b"},
		"values":      {Column: "status", Operator: "equals", Values: []string{"a"}},
		"too long":    {Column: "status", Operator: "equals", Value: strings.Repeat("x", 201)},
	} {
		bad := PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{{Function: "count", When: when}}}
		if err := ValidatePivotSpec(&bad); err == nil {
			t.Fatalf("%s: expected the condition to be refused", name)
		}
	}
}
