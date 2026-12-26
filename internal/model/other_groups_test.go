package model

import "testing"

func TestARowRuleCountsTheItemsItLeavesOut(t *testing.T) {
	measure := AggregateMeasure{Function: "sum", Column: "net_sales"}
	key := AggregateColumnKey(measure)
	rows := []map[string]any{{"region": "West", key: 30.0}, {"region": "East", key: 20.0}, {"region": "North", key: 10.0}, {"region": "South", key: 5.0}}
	spec := PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{measure}, RowRule: &PivotRowRule{MeasureIndex: 0, Direction: "desc", Limit: 2}}
	result := PivotResult{RowTotals: AggregateResult{Rows: rows}, Leaf: AggregateResult{Rows: rows}}
	ApplyPivotRowRule(&result, spec, nil)
	if result.OtherGroups == nil || *result.OtherGroups != 2 {
		t.Fatalf("other groups = %v", result.OtherGroups)
	}
	// A value filter leaves out what it does not keep.
	spec.RowRule = &PivotRowRule{MeasureIndex: 0, Direction: "desc", Operator: "greater_than", Value: 8}
	result = PivotResult{RowTotals: AggregateResult{Rows: rows}, Leaf: AggregateResult{Rows: rows}}
	ApplyPivotRowRule(&result, spec, nil)
	if result.OtherGroups == nil || *result.OtherGroups != 1 {
		t.Fatalf("other groups under a value filter = %v", result.OtherGroups)
	}
	// Ranked within a parent, the items are not one group: no count.
	nested := []map[string]any{{"region": "West", "city": "A", key: 3.0}, {"region": "West", "city": "B", key: 2.0}, {"region": "East", "city": "C", key: 1.0}}
	spec = PivotSpec{Rows: []string{"region", "city"}, Measures: []AggregateMeasure{measure}, RowRule: &PivotRowRule{MeasureIndex: 0, Direction: "desc", Limit: 1, Field: "city"}}
	result = PivotResult{RowTotals: AggregateResult{Rows: nested}, Leaf: AggregateResult{Rows: nested}}
	ApplyPivotRowRule(&result, spec, nested)
	if result.OtherGroups != nil {
		t.Fatalf("a rule within each parent has no single count: %v", *result.OtherGroups)
	}
}
