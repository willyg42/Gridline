package server

import (
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// hr (round 32): with 13 rows in every region the message gave Central as the
// highest and Central as the lowest.
func TestAMessageSaysWhenTheHighestOrLowestAreTied(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Count of Rows", Type: "number"}, {Header: "Share", Type: "number", Format: "0.0%"}}
	message := func(counts ...float64) string {
		names := []string{"Central", "East", "North", "South", "West", "Yukon"}
		lines, total := [][]any{}, 0.0
		for at, count := range counts {
			lines = append(lines, []any{names[at], count, 0.2})
			total += count
		}
		leaf := &pivotLines{columns: columns, lines: lines}
		grand := &pivotLines{columns: columns[1:], lines: [][]any{{total, 1.0}}}
		ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}}}
		ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}, {Measure: 0, Kind: "percentOfGrand", Name: "Share"}}
		laid := buildLayout(ticket, leaf, func(depth int, _ bool) *pivotLines {
			if depth == 1 {
				return leaf
			}
			return grand
		}, 2)
		text, tables := headlineParts(laid, "", "", nil)
		if len(tables) == 0 || !strings.Contains(tables[0].Text, "Region") {
			t.Errorf("the page has the same lines: %+v", tables)
		}
		return text
	}
	for _, c := range []struct {
		counts []float64
		want   []string
		never  string
	}{
		{[]float64{13, 13, 13}, []string{"  Highest and lowest Region: all 3 are equal, Count of Rows 13\n"}, "Highest Region"},
		{[]float64{14, 14, 13}, []string{"  Highest Region: Central and East (tied), Count of Rows 14\n", "  Lowest Region: North, Count of Rows 13 · Share 20.0%\n"}, "equal"},
		{[]float64{20, 5, 5, 5}, []string{"  Highest Region: Central, Count of Rows 20 · Share 20.0%\n", "  Lowest Region: East, North and South (tied), Count of Rows 5\n"}, "equal"},
		{[]float64{20, 5, 5, 5, 5, 5}, []string{"  Lowest Region: East, North, South and 2 more (tied), Count of Rows 5\n"}, "equal"},
	} {
		got := message(c.counts...)
		for _, want := range c.want {
			if !strings.Contains(got, want) {
				t.Errorf("%v: message lacks %q:\n%s", c.counts, want, got)
			}
		}
		if strings.Contains(got, c.never) {
			t.Errorf("%v: message has %q:\n%s", c.counts, c.never, got)
		}
	}
}
