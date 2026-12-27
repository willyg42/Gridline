package model

import (
	"strings"
	"testing"
)

func TestValidateQuerySpecDefaultsAndLimits(t *testing.T) {
	spec := QuerySpec{}
	if err := ValidateQuerySpec(&spec); err != nil || spec.Limit != 250 || spec.Direction != "asc" {
		t.Fatalf("defaults: spec=%+v err=%v", spec, err)
	}
	bad := map[string]QuerySpec{
		"limit too small":     {Limit: 10},
		"limit too large":     {Limit: 501},
		"bad direction":       {Limit: 50, Direction: "sideways"},
		"empty column name":   {Limit: 50, Columns: []string{"ok", " "}},
		"filter missing op":   {Limit: 50, Filters: []Filter{{Column: "a"}}},
		"filter missing val":  {Limit: 50, Filters: []Filter{{Column: "a", Operator: "equals"}}},
		"between needs two":   {Limit: 50, Filters: []Filter{{Column: "a", Operator: "between", Value: "1"}}},
		"mixed group logic":   {Limit: 50, Filters: []Filter{{Column: "a", Operator: "equals", Value: "1", Group: "g", GroupLogic: "and"}, {Column: "b", Operator: "equals", Value: "1", Group: "g", GroupLogic: "or"}}},
		"invalid group logic": {Limit: 50, Filters: []Filter{{Column: "a", Operator: "equals", Value: "1", GroupLogic: "xor"}}},
	}
	for name, spec := range bad {
		spec := spec
		if err := ValidateQuerySpec(&spec); err == nil {
			t.Errorf("%s: expected a validation error", name)
		}
	}
}

func TestValidateQuerySpecChecksCalculatedColumns(t *testing.T) {
	valid := CalculatedColumnSpec{Key: "__calculated__1", Name: "Margin", Type: "number", Expression: "=[A]*2"}
	cases := map[string][]CalculatedColumnSpec{
		"bad key":        {{Key: "nope", Name: "X", Type: "number"}},
		"empty name":     {{Key: "__calculated__1", Name: " ", Type: "number"}},
		"bad type":       {{Key: "__calculated__1", Name: "X", Type: "blob"}},
		"long formula":   {{Key: "__calculated__1", Name: "X", Type: "number", Expression: strings.Repeat("1", 5000)}},
		"duplicate name": {valid, {Key: "__calculated__2", Name: "margin", Type: "number"}},
		"duplicate key":  {valid, {Key: "__calculated__1", Name: "Other", Type: "number"}},
	}
	for name, columns := range cases {
		spec := QuerySpec{Limit: 50, CalculatedColumns: columns}
		if err := ValidateQuerySpec(&spec); err == nil {
			t.Errorf("%s: expected a validation error", name)
		}
	}
	ok := QuerySpec{Limit: 50, CalculatedColumns: []CalculatedColumnSpec{valid}}
	if err := ValidateQuerySpec(&ok); err != nil {
		t.Fatalf("a valid calculated column was rejected: %v", err)
	}
}

func TestValidateQuerySpecChecksFurtherSorts(t *testing.T) {
	good := QuerySpec{Sort: "region", ThenBy: []SortKey{{Column: "net_sales"}}}
	if err := ValidateQuerySpec(&good); err != nil || good.ThenBy[0].Direction != "asc" {
		t.Fatalf("expected a default direction, got %v %+v", err, good.ThenBy)
	}
	for name, spec := range map[string]QuerySpec{
		"no first sort": {ThenBy: []SortKey{{Column: "a"}}},
		"repeated":      {Sort: "a", ThenBy: []SortKey{{Column: "A"}}},
		"bad direction": {Sort: "a", ThenBy: []SortKey{{Column: "b", Direction: "up"}}},
		"too many":      {Sort: "a", ThenBy: []SortKey{{Column: "b"}, {Column: "c"}, {Column: "d"}, {Column: "e"}}},
	} {
		if err := ValidateQuerySpec(&spec); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}

func TestADirectionWithoutASortColumnIsDropped(t *testing.T) {
	spec := QuerySpec{Source: "A.B.C", Limit: 25, Direction: "desc"}
	if err := ValidateQuerySpec(&spec); err != nil || spec.Direction != "asc" {
		t.Fatalf("direction = %q, err = %v; want asc", spec.Direction, err)
	}
	spec.Sort, spec.Direction = "amount", "desc"
	if err := ValidateQuerySpec(&spec); err != nil || spec.Direction != "desc" {
		t.Fatalf("direction = %q, err = %v; want desc", spec.Direction, err)
	}
}
