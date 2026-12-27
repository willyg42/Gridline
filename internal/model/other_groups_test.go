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

// scale (round 32): a Top N inside a field may show the rest of each group as
// Other, which needs how many the rule leaves out of each, a group of blank
// values included, and the groups' whole totals.
func TestAnOtherRowInEachGroupIsCounted(t *testing.T) {
	key := AggregateColumnKey(salesSum)
	result, spec, _ := storePivot()
	blank := map[string]any{"region": "North", "store": "n1", key: nil}
	result.RowTotals.Rows = append(result.RowTotals.Rows, blank)
	spec.RowRule = &PivotRowRule{Direction: "desc", Limit: 2, Field: "store", Other: true}
	if err := ValidatePivotSpec(&spec); err != nil || spec.OtherLevel() != 1 {
		t.Fatalf("kept inside a field: %v, level %d", err, spec.OtherLevel())
	}
	ApplyPivotRowRule(result, spec, nil)
	counts := map[any]int64{}
	for _, other := range result.GroupOthers {
		counts[other.Group[0]] = other.Count
	}
	if len(counts) != 3 || counts["East"] != 0 || counts["West"] != 1 || counts["North"] != 0 {
		t.Fatalf("left out of each region: %v", result.GroupOthers)
	}
	if len(result.RowTotals.Rows) != 5 {
		t.Fatalf("two of East, two of West and the blank store of North: %v", result.RowTotals.Rows)
	}
	requests := PivotLevelRequests(spec)
	if len(requests) != 2 || len(requests[0].Dimensions) != 1 {
		t.Fatalf("the regions' own totals are read: %+v", requests)
	}
	spec.RowRule.Other = false
	if requests := PivotLevelRequests(spec); len(requests) != 0 {
		t.Fatalf("without Other they are the rows shown, added up: %+v", requests)
	}
}

func TestAnOtherRowInEachGroupNeedsATopN(t *testing.T) {
	_, spec, _ := storePivot()
	for name, rule := range map[string]PivotRowRule{"whole rows": {Direction: "desc", Limit: 2, Other: true}, "first field": {Direction: "desc", Limit: 2, Field: "region", Other: true}} {
		asked := spec
		asked.RowRule = &rule
		if err := ValidatePivotSpec(&asked); err != nil || asked.RowRule.Other || asked.OtherLevel() != 0 {
			t.Errorf("%s: Other needs only the grand total: %v %+v", name, err, asked.RowRule)
		}
	}
	for name, rule := range map[string]PivotRowRule{"value filter": {Direction: "desc", Limit: 2, Operator: "greater_than", Value: 5, Field: "store", Other: true}, "sort only": {Direction: "desc", Field: "store", Other: true}} {
		asked := spec
		asked.RowRule = &rule
		if err := ValidatePivotSpec(&asked); err == nil {
			t.Errorf("%s: a group may be left out whole, so Other is refused", name)
		}
	}
}
