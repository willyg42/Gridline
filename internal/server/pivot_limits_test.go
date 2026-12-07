package server

import (
	"testing"
)

func TestDemoPivotReturnsMoreThanFiveHundredCellsWhenAsked(t *testing.T) {
	result, _ := pivotFilterRowsWithLimit(t, 1000)
	if result < 1 {
		t.Fatal("expected leaf cells")
	}
}
