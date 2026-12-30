package model

import "testing"

func TestLookupRequestValidate(t *testing.T) {
	good := LookupRequest{Column: " region ", Value: "West", Returns: []string{" net_sales "}}
	if err := good.Validate(); err != nil || good.Column != "region" || good.Returns[0] != "net_sales" {
		t.Fatalf("%+v %v", good, err)
	}
	for _, bad := range []LookupRequest{
		{Value: "x", Returns: []string{"a"}},
		{Column: "a", Value: true, Returns: []string{"a"}},
		{Column: "a", Value: "x"},
		{Column: "a", Value: "x", Returns: []string{" "}},
		{Column: "a", Value: "x", Values: []any{"y"}, Returns: []string{"a"}},
		{Column: "a", Values: []any{"y", 1.0}, Returns: []string{"a"}},
		{Column: "a", Values: make([]any, MaximumLookupValues+1), Returns: []string{"a"}},
	} {
		if err := bad.Validate(); err == nil {
			t.Fatalf("%+v should be refused", bad)
		}
	}
}

func TestLookupMatches(t *testing.T) {
	cases := []struct {
		cell, value any
		want        bool
	}{
		{"West", "west", true},
		{" West ", "West", true},
		{"Western", "West", false},
		{"1234.50", float64(1234.5), true},
		{int64(7), float64(7), true},
		{"seven", float64(7), false},
		{nil, "", true},
		{nil, float64(0), false},
	}
	for _, c := range cases {
		if got := LookupMatches(c.cell, c.value); got != c.want {
			t.Fatalf("LookupMatches(%#v, %#v) = %v", c.cell, c.value, got)
		}
	}
}
