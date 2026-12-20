package model

import (
	"strings"
	"testing"
)

func TestNewIDIsLongRandomHex(t *testing.T) {
	first, err := NewID()
	if err != nil || len(first) != 32 || strings.Trim(first, "0123456789abcdef") != "" {
		t.Fatalf("got %q %v", first, err)
	}
	if second, _ := NewID(); second == first {
		t.Fatal("two identifiers should differ")
	}
}

func TestValidateDistinctValueSpec(t *testing.T) {
	spec := DistinctValueSpec{Column: "  region "}
	if err := ValidateDistinctValueSpec(&spec); err != nil || spec.Column != "region" || spec.Limit != 50 {
		t.Fatalf("defaults: %+v %v", spec, err)
	}
	for name, bad := range map[string]DistinctValueSpec{
		"no column":      {},
		"long search":    {Column: "region", Search: strings.Repeat("x", 201)},
		"limit too high": {Column: "region", Limit: maximumDistinctValues + 1},
		"negative limit": {Column: "region", Limit: -1},
		"bad filter set": {Column: "region", Filters: make([]Filter, 100)},
	} {
		if err := ValidateDistinctValueSpec(&bad); err == nil {
			t.Errorf("%s should be refused", name)
		}
	}
	atLimit := DistinctValueSpec{Column: "region", Limit: maximumDistinctValues}
	if err := ValidateDistinctValueSpec(&atLimit); err != nil {
		t.Fatalf("the maximum limit is allowed: %v", err)
	}
}

func TestValidateRowDiffKeys(t *testing.T) {
	if err := ValidateRowDiffKeys([]string{"order_id", "line"}); err != nil {
		t.Fatalf("two keys are fine: %v", err)
	}
	for name, keys := range map[string][]string{
		"none":     nil,
		"too many": {"a", "b", "c", "d", "e"},
		"blank":    {"a", "  "},
		"repeated": {"a", "A "},
	} {
		if err := ValidateRowDiffKeys(keys); err == nil {
			t.Errorf("%s should be refused", name)
		}
	}
}
