package model

import (
	"strings"
	"testing"
)

func TestSheetRangesAreSmallAndPlain(t *testing.T) {
	if err := validateSheetRanges("Quota", map[string][]any{"quotas!A2:A3": {"Avery", 120000.0, true, nil}}); err != nil {
		t.Fatalf("plain values: %v", err)
	}
	big := make([]any, maximumSheetRangeCells+1)
	for name, ranges := range map[string]map[string][]any{
		"more than 1000 cells":    {"quotas!A1:A1001": big},
		"not text, a number":      {"quotas!A1:A1": {map[string]any{"x": 1}}},
		"longer than":             {"quotas!A1:A1": {strings.Repeat("x", maximumSheetRangeText+1)}},
		"more than 8 sheet range": {"a!A1:A1": nil, "b!A1:A1": nil, "c!A1:A1": nil, "d!A1:A1": nil, "e!A1:A1": nil, "f!A1:A1": nil, "g!A1:A1": nil, "h!A1:A1": nil, "i!A1:A1": nil},
	} {
		if err := validateSheetRanges("Quota", ranges); err == nil || !strings.Contains(err.Error(), name) {
			t.Fatalf("want an error with %q, got %v", name, err)
		}
	}
}
