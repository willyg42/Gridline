package model

import (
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

	invalid = AggregateSpec{Dimensions: []string{"region"}, Measures: []AggregateMeasure{{Function: "median", Column: "net_sales"}}}
	if err := ValidateAggregateSpec(&invalid); err == nil {
		t.Fatal("expected unsupported function to fail")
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
