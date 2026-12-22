package model

import "testing"

func TestCriteriaMatchTheSpreadsheetWay(t *testing.T) {
	cases := []struct {
		criterion string
		cell      any
		want      bool
	}{
		{"West", "west", true},
		{"West", "Western", false},
		{"=West", "WEST", true},
		{"<>Closed", "Open", true},
		{"<>Closed", nil, true},
		{"<>Closed", "closed", false},
		{">1000", 1500.5, true},
		{">1000", "1000", false},
		{">=1000", "1000", true},
		{">1000", "lots", false},
		{">1000", nil, false},
		{"<>5", "x", true},
		{"<>5", 5, false},
		{"5", "5.0", true},
		{"North*", "Northeast", true},
		{"North*", "South", false},
		{"?est", "West", true},
		{"?est", "Midwest", false},
		{"~*", "*", true},
		{"~*", "a", false},
		{"100%", "100%", true},
		{"100%", "1000", false},
		{"", nil, true},
		{"", "", true},
		{"", "x", false},
		{"<>", "x", true},
		{"<>", nil, false},
		{">m", "North", true},
		{">m", "East", false},
		{">m", nil, false},
	}
	for _, test := range cases {
		criterion, err := ParseCriterion(test.criterion)
		if err != nil {
			t.Fatalf("%q: %v", test.criterion, err)
		}
		if got := criterion.Matches(test.cell); got != test.want {
			t.Fatalf("%q matches %#v = %v, want %v", test.criterion, test.cell, got, test.want)
		}
	}
	if pattern := mustCriterion(t, `a_b%c*d?~*\`).LikePattern(); pattern != `a\_b\%c%d_*\\` {
		t.Fatalf("pattern %q", pattern)
	}
	if _, err := ParseCriterion(">"); err == nil {
		t.Fatal("a bare > needs a value")
	}
}

func mustCriterion(t *testing.T, text string) Criterion {
	t.Helper()
	criterion, err := ParseCriterion(text)
	if err != nil {
		t.Fatal(err)
	}
	return criterion
}
