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

// A criterion that is the column tested is each row's own group, as WITHIN.
func TestACriterionThatIsTheTestedColumnGroupsByIt(t *testing.T) {
	for expression, want := range map[string]WholeColumn{
		"=COUNTIF([Region], [Region])":             {Function: "COUNT", Column: "Region", Groups: []string{"Region"}},
		"=SUMIF([Region], [region], [Pay])":        {Function: "SUM", Column: "Pay", Groups: []string{"Region"}},
		"=WITHIN(AVERAGEIF([R], [R], [Pay]), [M])": {Function: "AVERAGE", Column: "Pay", Groups: []string{"M", "R"}},
	} {
		node, err := Parse(expression)
		if err != nil {
			t.Fatal(err)
		}
		var got []WholeColumn
		if _, err := ReplaceWholeColumns(node, func(call WholeColumn) (*Node, error) {
			got = append(got, call)
			return &Node{Kind: "number", Value: "1"}, nil
		}); err != nil {
			t.Fatalf("%s: %v", expression, err)
		}
		if len(got) != 1 || got[0].Key() != want.Key() {
			t.Errorf("%s: %+v", expression, got)
		}
	}
	for _, expression := range []string{"=COUNTIF([Region], [Status])", "=WITHIN(COUNTIF([R], [R]), [A], [B], [C], [D])"} {
		node, err := Parse(expression)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := ReplaceWholeColumns(node, func(WholeColumn) (*Node, error) { return &Node{Kind: "number", Value: "1"}, nil }); err == nil {
			t.Errorf("%s was taken", expression)
		}
	}
}
