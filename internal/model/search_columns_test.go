package model

import (
	"fmt"
	"reflect"
	"testing"
)

func TestValidateSearchColumns(t *testing.T) {
	got, err := ValidateSearchColumns([]string{" Region ", "Name", "Region"})
	if err != nil || !reflect.DeepEqual(got, []string{"Region", "Name"}) {
		t.Fatalf("cleaned list = %v, %v", got, err)
	}
	if got, err := ValidateSearchColumns(nil); got != nil || err != nil {
		t.Fatalf("no columns means the default: %v, %v", got, err)
	}
	if _, err := ValidateSearchColumns([]string{"a", " "}); err == nil {
		t.Fatal("a blank name must be refused")
	}
	many := make([]string, MaximumSearchColumns+1)
	for i := range many {
		many[i] = fmt.Sprintf("c%d", i)
	}
	if _, err := ValidateSearchColumns(many); err == nil {
		t.Fatal("more than the maximum must be refused")
	}
}

func TestSearchColumnsAreCheckedByEverySpec(t *testing.T) {
	bad := []string{""}
	if err := ValidateQuerySpec(&QuerySpec{Source: "s", SearchColumns: bad}); err == nil {
		t.Error("query spec accepted a blank search column")
	}
	if err := ValidateAggregateSpec(&AggregateSpec{Source: "s", SearchColumns: bad, Measures: []AggregateMeasure{{Function: "count"}}}); err == nil {
		t.Error("aggregate spec accepted a blank search column")
	}
	if err := ValidateColumnStatisticsSpec(&ColumnStatisticsSpec{Source: "s", Column: "c", SearchColumns: bad}); err == nil {
		t.Error("column statistics accepted a blank search column")
	}
}
