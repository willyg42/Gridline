package server

import (
	"fmt"
	"testing"
)

func TestAChangeIsHeadedByTheColumnItIsFrom(t *testing.T) {
	long := "Sum of Net sales (% difference from the previous column)"
	for _, test := range []struct {
		header string
		alone  bool
		want   string
	}{
		{long, true, "% change from Aug 2026"},
		{long, false, "Sum of Net sales, % change from Aug 2026"},
		{long + " better/worse", true, "% change from Aug 2026 better/worse"},
		{"Sum of Net sales (Difference from the previous column)", true, "Change from Aug 2026"},
		{long + " (2)", true, long + " (2)"},
		{"MoM %", true, "MoM %"},
		{"Sum of Net sales", false, "Sum of Net sales"},
	} {
		if got := previousHeading(test.header, "Aug 2026", test.alone); got != test.want {
			t.Errorf("%q reads %q, want %q", test.header, got, test.want)
		}
	}
	name := func(label any, _ int) string { return fmt.Sprint(label) }
	if got := changeFrom([]any{"West", "Aug"}, []any{"West", "Sep"}, name); got != "Aug" {
		t.Errorf("under the same region: %q", got)
	}
	if got := changeFrom([]any{"East", "Dec"}, []any{"West", "Jan"}, name); got != "East · Dec" {
		t.Errorf("across regions: %q", got)
	}
}
