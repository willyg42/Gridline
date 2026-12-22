package model

import (
	"strings"
	"testing"
)

func TestFindWindowReadsPastTheStartingRow(t *testing.T) {
	down := FindRequest{Row: 250, Direction: "down"}
	if offset, length := FindWindow(down, 1000); offset != 250 || length != 750 {
		t.Fatalf("down = %d %d", offset, length)
	}
	if offset, length := FindWindow(FindRequest{Row: 0, Direction: "down"}, 5_000_000); offset != 0 || length != FindScanLimit {
		t.Fatalf("from the top = %d %d", offset, length)
	}
	up := FindRequest{Row: 251, Direction: "up"}
	if offset, length := FindWindow(up, 1000); offset != 0 || length != 250 {
		t.Fatalf("up = %d %d", offset, length)
	}
	if offset, length := FindWindow(FindRequest{Row: 1001, Direction: "up"}, 1000); offset != 0 || length != 1000 {
		t.Fatalf("up from past the end = %d %d", offset, length)
	}
	if _, length := FindWindow(FindRequest{Row: 1, Direction: "up"}, 1000); length != 0 {
		t.Fatalf("nothing before row 1: %d", length)
	}
}

func TestFindInWindowPicksTheNearestMatch(t *testing.T) {
	matches := map[int]bool{3: true, 7: true}
	matched := func(index int) bool { return matches[index] }
	if got := FindInWindow(FindRequest{Direction: "down"}, 100, 20, 10, matched); got.Row != 24 || !got.Found {
		t.Fatalf("down = %+v", got)
	}
	if got := FindInWindow(FindRequest{Direction: "up"}, 100, 20, 10, matched); got.Row != 28 || !got.Found {
		t.Fatalf("up = %+v", got)
	}
	none := func(int) bool { return false }
	if got := FindInWindow(FindRequest{Direction: "down"}, 100, 20, 10, none); got.Found || got.Exact || got.Row != 30 {
		t.Fatalf("no match, more rows beyond = %+v", got)
	}
	if got := FindInWindow(FindRequest{Direction: "down"}, 30, 20, 10, none); got.Found || !got.Exact {
		t.Fatalf("no match to the end = %+v", got)
	}
	if got := FindInWindow(FindRequest{Direction: "up"}, 100, 0, 10, none); got.Found || !got.Exact {
		t.Fatalf("no match to the start = %+v", got)
	}
}

func TestFindFormulaQuotesTheTextAndNestsLongLists(t *testing.T) {
	formula, ok := FindFormula(`say "hi"`, []string{"REGION", "odd]name", "STATUS"})
	if !ok || formula != `=OR(CONTAINS([REGION], "say ""hi"""), CONTAINS([STATUS], "say ""hi"""))` {
		t.Fatalf("formula = %s", formula)
	}
	many := make([]string, 45)
	for index := range many {
		many[index] = "C" + strings.Repeat("x", index%3)
	}
	formula, _ = FindFormula("a", many)
	if !strings.HasPrefix(formula, "=OR(OR(") || strings.Count(formula, "CONTAINS(") != 45 {
		t.Fatalf("nested = %s", formula)
	}
	if _, ok := FindFormula("a", []string{"[x]"}); ok {
		t.Fatal("no usable column")
	}
}

func TestFindRequestValidation(t *testing.T) {
	for _, request := range []FindRequest{{Columns: []string{"a"}, Direction: "down"}, {Text: "x", Direction: "down"}, {Text: "x", Columns: []string{"a"}, Row: -1, Direction: "down"}, {Text: "x", Columns: []string{"a"}, Direction: "left"}} {
		if request.Validate() == nil {
			t.Errorf("%+v should be refused", request)
		}
	}
}
