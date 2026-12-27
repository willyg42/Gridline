package model

import (
	"reflect"
	"testing"
)

var salesSum = AggregateMeasure{Function: "sum", Column: "sales"}

func regionRows(measure AggregateMeasure, values map[string]float64, order []string) []map[string]any {
	rows := make([]map[string]any, 0, len(order))
	for _, region := range order {
		rows = append(rows, map[string]any{"region": region, AggregateColumnKey(measure): values[region]})
	}
	return rows
}

func regionNames(rows []map[string]any) []string {
	names := make([]string, len(rows))
	for index, row := range rows {
		names[index] = row["region"].(string)
	}
	return names
}

func regionPivot() (*PivotResult, PivotSpec) {
	totals := map[string]float64{"A": 10, "B": 30, "C": 20, "D": 5}
	order := []string{"A", "B", "C", "D"}
	leaf := []map[string]any{}
	for _, region := range order {
		for _, status := range []string{"Open", "Closed"} {
			leaf = append(leaf, map[string]any{"region": region, "status": status, AggregateColumnKey(salesSum): totals[region] / 2})
		}
	}
	result := &PivotResult{RowTotals: AggregateResult{Rows: regionRows(salesSum, totals, order)}, Leaf: AggregateResult{Rows: leaf}}
	return result, PivotSpec{Rows: []string{"region"}, Columns: []string{"status"}, Measures: []AggregateMeasure{salesSum}, Limit: 500}
}

func TestPivotRowRuleKeepsTheLargestRowsInRankOrder(t *testing.T) {
	result, spec := regionPivot()
	spec.RowRule = &PivotRowRule{Direction: "desc", Limit: 2}
	ApplyPivotRowRule(result, spec, nil)
	if got := regionNames(result.RowTotals.Rows); !reflect.DeepEqual(got, []string{"B", "C"}) {
		t.Fatalf("row totals: %v", got)
	}
	leaves := regionNames(result.Leaf.Rows)
	if !reflect.DeepEqual(leaves, []string{"B", "B", "C", "C"}) {
		t.Fatalf("leaf rows follow the ranked rows: %v", leaves)
	}
}

func TestPivotRowRuleValueFilterAndAscendingOrder(t *testing.T) {
	for operator, want := range map[string][]string{
		"greater_than":          {"A", "C", "B"},
		"greater_than_or_equal": {"A", "C", "B"},
		"less_than":             {"D"},
		"less_than_or_equal":    {"D", "A"},
	} {
		result, spec := regionPivot()
		value := 8.0
		if operator == "greater_than_or_equal" {
			value = 10
		}
		if operator == "less_than_or_equal" {
			value = 10
		}
		if operator == "less_than" {
			value = 10
		}
		spec.RowRule = &PivotRowRule{Direction: "asc", Operator: operator, Value: value}
		ApplyPivotRowRule(result, spec, nil)
		if got := regionNames(result.RowTotals.Rows); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: got %v, want %v", operator, got, want)
		}
	}
}

func TestPivotRowRuleBreaksTiesByLabelAndSkipsNonNumbers(t *testing.T) {
	result, spec := regionPivot()
	key := AggregateColumnKey(salesSum)
	result.RowTotals.Rows[0][key] = 20.0  // A ties C
	result.RowTotals.Rows[3][key] = "n/a" // D cannot be ranked
	spec.RowRule = &PivotRowRule{Direction: "desc"}
	ApplyPivotRowRule(result, spec, nil)
	if got := regionNames(result.RowTotals.Rows); !reflect.DeepEqual(got, []string{"B", "A", "C"}) {
		t.Fatalf("ties keep label order and an unranked row is dropped: %v", got)
	}
}

func TestApplyPivotRowRuleDoesNothingWithoutAResultOrRule(t *testing.T) {
	ApplyPivotRowRule(nil, PivotSpec{}, nil)
	result, spec := regionPivot()
	ApplyPivotRowRule(result, spec, nil)
	if len(result.RowTotals.Rows) != 4 || len(result.Leaf.Rows) != 8 {
		t.Fatal("without a rule nothing changes")
	}
}

func storePivot() (*PivotResult, PivotSpec, []map[string]any) {
	key := AggregateColumnKey(salesSum)
	row := func(region, store string, value float64) map[string]any {
		return map[string]any{"region": region, "store": store, key: value}
	}
	stores := []map[string]any{row("East", "e1", 5), row("East", "e2", 9), row("West", "w1", 7), row("West", "w2", 2), row("West", "w3", 8)}
	result := &PivotResult{RowTotals: AggregateResult{Rows: stores}, Leaf: AggregateResult{Rows: append([]map[string]any(nil), stores...)}}
	spec := PivotSpec{Rows: []string{"region", "store"}, Measures: []AggregateMeasure{salesSum}, Limit: 500}
	return result, spec, []map[string]any{{"region": "East", key: 14.0}, {"region": "West", key: 17.0}}
}

func TestPivotRowRuleOnTheInnerFieldKeepsTopMembersWithinEachParent(t *testing.T) {
	result, spec, _ := storePivot()
	spec.RowRule = &PivotRowRule{Direction: "desc", Limit: 1, Field: "store"}
	if spec.RowRuleLevel() != 1 {
		t.Fatal("store is the second row field")
	}
	if _, needed := PivotRankRequest(spec); needed {
		t.Fatal("the pivot's own row totals already rank the innermost field")
	}
	ApplyPivotRowRule(result, spec, nil)
	got := []string{}
	for _, row := range result.RowTotals.Rows {
		got = append(got, row["store"].(string))
	}
	if !reflect.DeepEqual(got, []string{"e2", "w3"}) {
		t.Fatalf("each region keeps its best store: %v", got)
	}
	if len(result.Leaf.Rows) != 2 {
		t.Fatalf("leaf rows beneath dropped members go too: %d", len(result.Leaf.Rows))
	}
}

func TestPivotRowRuleOnTheOuterFieldNeedsSubtotalsAndKeepsEverythingBeneath(t *testing.T) {
	result, spec, subtotals := storePivot()
	spec.RowRule = &PivotRowRule{Direction: "desc", Limit: 1, Field: "region"}
	request, needed := PivotRankRequest(spec)
	if !needed || !reflect.DeepEqual(request.Dimensions, []string{"region"}) {
		t.Fatalf("the outer field needs its own subtotals: %v %+v", needed, request)
	}
	if request.Limit != MaximumAggregateRows {
		t.Fatalf("the request is capped at the grouping default: %d", request.Limit)
	}
	ApplyPivotRowRule(result, spec, subtotals)
	for _, row := range result.RowTotals.Rows {
		if row["region"] != "West" {
			t.Fatalf("only West should remain: %v", row)
		}
	}
	if len(result.RowTotals.Rows) != 3 || len(result.Leaf.Rows) != 3 {
		t.Fatalf("every store under West stays: %d %d", len(result.RowTotals.Rows), len(result.Leaf.Rows))
	}
}

func TestPivotRankRequestIsEmptyWithoutAFieldRule(t *testing.T) {
	if _, needed := PivotRankRequest(PivotSpec{Rows: []string{"region"}}); needed {
		t.Fatal("no rule, no extra request")
	}
	if _, needed := PivotRankRequest(PivotSpec{Rows: []string{"region"}, RowRule: &PivotRowRule{Direction: "desc"}}); needed {
		t.Fatal("a whole-row rule needs no extra request")
	}
}

func TestPivotRequestsAndCaps(t *testing.T) {
	if PivotCap(100) != MaximumAggregateRows || PivotCap(MaximumAggregateRows+1) != MaximumAggregateRows+1 {
		t.Fatal("a pivot level is never below the grouping default and may rise to the leaf cap")
	}
	spec := PivotSpec{Source: "s", Rows: []string{"region"}, Columns: []string{"status"}, Measures: []AggregateMeasure{salesSum}, Limit: 5000}
	requests := PivotAggregateRequests(spec)
	if len(requests) != 4 {
		t.Fatalf("leaf, row totals, column totals and grand total: %d", len(requests))
	}
	if !reflect.DeepEqual(requests[0].Dimensions, []string{"region", "status"}) || requests[0].Limit != 5000 {
		t.Fatalf("leaf: %+v", requests[0])
	}
	if !reflect.DeepEqual(requests[1].Dimensions, []string{"region"}) || !reflect.DeepEqual(requests[2].Dimensions, []string{"status"}) {
		t.Fatalf("totals: %+v %+v", requests[1], requests[2])
	}
	if len(requests[3].Dimensions) != 0 || requests[3].Limit != 1 {
		t.Fatalf("grand total: %+v", requests[3])
	}
}

func TestAggregateColumnKeysAndLabels(t *testing.T) {
	if AggregateColumnKey(AggregateMeasure{Function: " Count "}) != "__aggregate__count__rows" {
		t.Fatal("a measure with no column counts rows")
	}
	if AggregateColumnKey(salesSum) != "__aggregate__sum__sales" {
		t.Fatal("a column measure keys on function and column")
	}
	if got := AggregateColumnLabel(salesSum, Column{Label: "Net sales"}); got != "Sum of Net sales" {
		t.Fatalf("got %q", got)
	}
	if got := AggregateColumnLabel(AggregateMeasure{Function: "average", Column: "sales"}, Column{Label: "Net sales"}); got != "Average of Net sales" {
		t.Fatalf("got %q", got)
	}
	if got := AggregateColumnLabel(AggregateMeasure{Function: "count"}, Column{Label: "ignored"}); got != "Count of Rows" {
		t.Fatalf("got %q", got)
	}
}

func TestAPivotRowRuleLeavesTheRowsItWasGivenInTheirOrder(t *testing.T) {
	result, spec := regionPivot()
	// The rows may be shared with the aggregate cache, which a later pivot
	// without the ranking reads in the warehouse's order.
	cachedLeaves, cachedTotals := result.Leaf.Rows, result.RowTotals.Rows
	spec.RowRule = &PivotRowRule{Direction: "desc"}
	ApplyPivotRowRule(result, spec, nil)
	if got := regionNames(result.Leaf.Rows); !reflect.DeepEqual(got, []string{"B", "B", "C", "C", "A", "A", "D", "D"}) {
		t.Fatalf("ranked leaves: %v", got)
	}
	if got := regionNames(cachedLeaves); !reflect.DeepEqual(got, []string{"A", "A", "B", "B", "C", "C", "D", "D"}) {
		t.Fatalf("the shared leaf rows were reordered: %v", got)
	}
	if got := regionNames(cachedTotals); !reflect.DeepEqual(got, []string{"A", "B", "C", "D"}) {
		t.Fatalf("the shared row totals were reordered: %v", got)
	}
}

// scale (round 26): ties at the Nth place were broken by label order with
// nothing saying so. The rule counts the items it leaves out that tie.
func TestATopNCountsTheTiesItLeavesOut(t *testing.T) {
	totals := map[string]float64{"A": 10, "B": 30, "C": 10, "D": 10, "E": 5}
	order := []string{"A", "B", "C", "D", "E"}
	result := &PivotResult{RowTotals: AggregateResult{Rows: regionRows(salesSum, totals, order)}}
	spec := PivotSpec{Rows: []string{"region"}, Measures: []AggregateMeasure{salesSum}, RowRule: &PivotRowRule{Direction: "desc", Limit: 2}}
	ApplyPivotRowRule(result, spec, nil)
	if got := regionNames(result.RowTotals.Rows); !reflect.DeepEqual(got, []string{"B", "A"}) {
		t.Fatalf("kept %v", got)
	}
	if result.TiedPastLimit == nil || *result.TiedPastLimit != 2 {
		t.Fatalf("C and D tie with A: %v", result.TiedPastLimit)
	}
	result = &PivotResult{RowTotals: AggregateResult{Rows: regionRows(salesSum, totals, order)}}
	spec.RowRule.Limit = 1
	ApplyPivotRowRule(result, spec, nil)
	if result.TiedPastLimit == nil || *result.TiedPastLimit != 0 {
		t.Fatalf("nothing ties with B: %v", result.TiedPastLimit)
	}
	result = &PivotResult{RowTotals: AggregateResult{Rows: regionRows(salesSum, totals, order)}}
	spec.RowRule = &PivotRowRule{Direction: "desc", Operator: "greater_than", Value: 1}
	ApplyPivotRowRule(result, spec, nil)
	if result.TiedPastLimit != nil {
		t.Fatalf("a value filter alone has no Nth place: %v", *result.TiedPastLimit)
	}
}

// The cells of a Top N are read for its kept rows alone, through a list
// filter on each plain text row field.
func TestARankingNarrowsItsCellsToTheRowsItKeeps(t *testing.T) {
	spec := PivotSpec{Rows: []string{"region", "restaurant", "business_date@month", "units"}}
	kept := []map[string]any{
		{"region": "West", "restaurant": "R1", "business_date@month": "2025-01-01", "units": 4.0},
		{"region": "West", "restaurant": nil, "business_date@month": "2025-02-01", "units": 5.0},
	}
	columns := []Column{{Key: "region", Type: "text"}, {Key: "restaurant", Type: "status"}, {Key: "business_date@month", Type: "date"}, {Key: "units", Type: "number"}}
	filters := PivotRankNarrowing(spec, kept, columns)
	if len(filters) != 2 || filters[0].Column != "region" || !reflect.DeepEqual(filters[0].Values, []string{"West"}) || filters[1].Column != "restaurant" || !reflect.DeepEqual(filters[1].Values, []string{"R1", ""}) {
		t.Fatalf("narrowing: %#v", filters)
	}
	if filters[0].Operator != "in_list" || filters[0].Group == filters[1].Group || filters[0].Group == "" {
		t.Fatalf("each list is a filter group of its own: %#v", filters)
	}
	if filters := PivotRankNarrowing(spec, nil, columns); len(filters) != 0 {
		t.Fatalf("nothing kept narrows nothing: %#v", filters)
	}
}
