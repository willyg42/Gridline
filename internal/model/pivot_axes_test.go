package model

import (
	"strings"
	"testing"
)

func TestPivotMayHaveOnlyRowsOrOnlyColumnsButNotNeither(t *testing.T) {
	count := []AggregateMeasure{{Function: "count"}}
	for name, spec := range map[string]PivotSpec{
		"rows only":    {Rows: []string{"region"}, Measures: count},
		"columns only": {Columns: []string{"status"}, Measures: count},
	} {
		if err := ValidatePivotSpec(&spec); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	empty := PivotSpec{Measures: count}
	if err := ValidatePivotSpec(&empty); err == nil {
		t.Error("a pivot with no fields at all must be refused")
	}
	ranked := PivotSpec{Columns: []string{"status"}, Measures: count, RowRule: &PivotRowRule{Direction: "desc"}}
	if err := ValidatePivotSpec(&ranked); err == nil || !strings.Contains(err.Error(), "row field") {
		t.Errorf("a row ranking without row fields must be refused, got %v", err)
	}
}
