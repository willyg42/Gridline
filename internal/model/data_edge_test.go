package model

import (
	"strings"
	"testing"
)

// cells turns "x.xx" into values: x is filled, . is blank.
func cells(pattern string) []any {
	values := make([]any, len(pattern))
	for index, mark := range pattern {
		if mark == 'x' {
			values[index] = "v"
		} else if index%2 == 0 {
			values[index] = nil
		} else {
			values[index] = ""
		}
	}
	return values
}

func TestFindDataEdgeFollowsTheSpreadsheetRule(t *testing.T) {
	cases := []struct {
		pattern    string
		from, step int
		want       int
		end        bool
	}{
		{"xxx..xx", 0, 1, 2, false}, // filled run: its last cell
		{"xxx..xx", 2, 1, 5, false}, // from a run's end: the next filled cell
		{"x....", 0, 1, 4, true},    // nothing filled below: the end
		{"..x.", 0, 1, 2, false},    // from a blank: the next filled cell
		{"xx..xx", 5, -1, 4, false}, // up, within a run
		{"xx..xx", 4, -1, 1, false}, // up, from a run's start
		{"xxxx", 3, 1, 3, true},     // already at the end
	}
	for _, c := range cases {
		values := cells(c.pattern)
		got, end := FindDataEdge(func(at int) bool { return FilledValue(values[at]) }, len(values), c.from, c.step)
		if got != c.want || end != c.end {
			t.Errorf("%s from %d step %d = %d, %v; want %d, %v", c.pattern, c.from, c.step, got, end, c.want, c.end)
		}
	}
}

func TestDataEdgeFromCountsSettlesColumnsWithoutBlanks(t *testing.T) {
	down := DataEdgeRequest{Column: "a", Row: 5, Direction: "down"}
	if got, ok := DataEdgeFromCounts(down, 1_248_395_172, 0); !ok || got.Row != 1_248_395_172 || !got.Exact {
		t.Fatalf("no blanks, down = %+v, %v", got, ok)
	}
	up := DataEdgeRequest{Column: "a", Row: 5, Direction: "up"}
	if got, ok := DataEdgeFromCounts(up, 10, 10); !ok || got.Row != 1 {
		t.Fatalf("only blanks, up = %+v, %v", got, ok)
	}
	if got, ok := DataEdgeFromCounts(DataEdgeRequest{Column: "a", Row: 10, Direction: "down"}, 10, 3); !ok || got.Row != 10 {
		t.Fatalf("at the last row = %+v, %v", got, ok)
	}
	if _, ok := DataEdgeFromCounts(down, 10, 3); ok {
		t.Fatal("a column with some blanks needs its rows read")
	}
}

func TestDataEdgeWindowsAndRowNumbers(t *testing.T) {
	down := DataEdgeRequest{Column: "a", Row: 3, Direction: "down"}
	offset, length, from := DataEdgeWindow(down, 9)
	if offset != 2 || length != 7 || from != 0 {
		t.Fatalf("down window = %d %d %d", offset, length, from)
	}
	// Rows 3 to 9: x x . . x x x; from row 3 the run ends at row 4.
	if got := DataEdgeInWindow(down, 9, offset, cells("xx..xxx"), from); got.Row != 4 || !got.Exact {
		t.Fatalf("down = %+v", got)
	}
	up := DataEdgeRequest{Column: "a", Row: DataEdgeScanLimit + 50, Direction: "up"}
	offset, length, from = DataEdgeWindow(up, DataEdgeScanLimit+100)
	if offset != 49 || length != DataEdgeScanLimit+1 || from != DataEdgeScanLimit {
		t.Fatalf("up window = %d %d %d", offset, length, from)
	}
	// A run that fills the whole window stops at its edge and says it is not done.
	got := DataEdgeInWindow(up, DataEdgeScanLimit+100, offset, cells(strings.Repeat("x", length)), from)
	if got.Row != 50 || got.Exact {
		t.Fatalf("a full window = %+v", got)
	}
}

func TestDataEdgeRequestValidation(t *testing.T) {
	for _, request := range []DataEdgeRequest{{Row: 1, Direction: "down"}, {Column: "a", Row: 0, Direction: "down"}, {Column: "a", Row: 1, Direction: "left"}} {
		if request.Validate() == nil {
			t.Errorf("%+v should be refused", request)
		}
	}
}
