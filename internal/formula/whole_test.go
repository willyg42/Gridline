package formula

import (
	"strings"
	"testing"
)

func TestCriteriaMatchAsASpreadsheetsDo(t *testing.T) {
	read := func(text string) Criteria {
		criteria, err := readCriteria("Status", &Node{Kind: "string", Value: text})
		if err != nil {
			t.Fatal(err)
		}
		return *criteria
	}
	cases := []struct {
		criterion string
		value     any
		want      bool
	}{
		{"Active", "active", true},
		{"Active", "Inactive", false},
		{"<>Closed", nil, true},
		{"<>Closed", "closed", false},
		{">=40", 40.0, true},
		{">=40", "39", false},
		{">=40", "n/a", false},
		{"<>40", "n/a", true},
		{"", nil, true},
		{"", "  ", true},
		{"", "x", false},
		{"<>", "x", true},
		{"<>", nil, false},
		{"=b", "B", true},
		{">b", "c", true},
	}
	for _, c := range cases {
		if got := read(c.criterion).Match(c.value); got != c.want {
			t.Fatalf("%q against %v: got %v, want %v", c.criterion, c.value, got, c.want)
		}
	}
	number, err := readCriteria("Pay", &Node{Kind: "number", Value: "100"})
	if err != nil || !number.Numeric || !number.Match(100.0) || number.Match(99.0) {
		t.Fatalf("a number criterion is equality: %+v %v", number, err)
	}
}

func TestAMisplacedWithinSaysTheFormThatWorks(t *testing.T) {
	for _, expression := range []string{"=[Pay]/SUM([Pay] WITHIN [Department])", "=SUM([Pay]) within [Department]"} {
		if _, err := Parse(expression); err == nil || !strings.Contains(err.Error(), "WITHIN(SUM([Pay]), [Department])") {
			t.Errorf("%s: %v", expression, err)
		}
	}
	if _, err := Parse("=[Pay] / WITHIN(SUM([Pay]), [Department])"); err != nil {
		t.Error(err)
	}
}
