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
	// Three of eight rows kept: the lowest of them is not the lowest of all.
	some := func(row *model.ExportLowest, name string) string {
		label, _ := extremeLine(name, row, true)
		return label
	}
	value := model.ExportHeadline{Column: model.ExportColumn{Header: "Net sales"}, Value: 1}
	north := &model.ExportLowest{Item: value, Field: "Region", Label: "North", Of: 3}
	if got := some(north, "Lowest"); got != "Lowest Region of the 3 shown by Net sales: North" {
		t.Errorf("a pivot cut to its Top 3 says %q", got)
	}
	if got := some(&model.ExportLowest{Item: value, Field: "Region", Label: "North", Tied: []string{"East", "West"}, All: true, Of: 3}, "Lowest"); got != "Highest and lowest Region of the 3 shown by Net sales: all 3 are equal" {
		t.Errorf("equal rows of a cut pivot say %q", got)
	}
	left := int64(5)
	none := int64(0)
	for _, c := range []struct {
		laid model.SliceExportStream
		want bool
	}{
		{model.SliceExportStream{}, false}, {model.SliceExportStream{OtherLines: 1}, true}, {model.SliceExportStream{Cut: true}, true},
		{model.SliceExportStream{Rule: &model.RuleCount{Left: &left}}, true}, {model.SliceExportStream{Rule: &model.RuleCount{Left: &none}}, false},
	} {
		if got := rowsLeftOut(&c.laid); got != c.want {
			t.Errorf("rows left out of %+v: %v", c.laid, got)
		}
	}
	for _, c := range []struct {
		counts []float64
		want   []string
		never  string
	}{
		{[]float64{13, 13, 13}, []string{"  Highest and lowest Region by Count of Rows: all 3 are equal, Count of Rows 13\n"}, "Highest Region by"},
		{[]float64{14, 14, 13}, []string{"  Highest Region by Count of Rows: Central and East (tied), Count of Rows 14\n", "  Lowest Region by Count of Rows: North, Count of Rows 13; its Share 20.0%\n"}, "equal"},
		{[]float64{20, 5, 5, 5}, []string{"  Highest Region by Count of Rows: Central, Count of Rows 20; its Share 20.0%\n", "  Lowest Region by Count of Rows: East, North and South (tied), Count of Rows 5\n"}, "equal"},
		{[]float64{20, 5, 5, 5, 5, 5}, []string{"  Lowest Region by Count of Rows: East, North, South and 2 more (tied), Count of Rows 5\n"}, "equal"},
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

// hr (round 35): "Highest Region: West, 25th percentile ... · 90th percentile
// ..." read as West leading by both, when it was the lowest by the other.
func TestTheHighestRowIsHighestByOneValueOnly(t *testing.T) {
	at := func(name string, value float64) model.ExportHeadline {
		return model.ExportHeadline{Column: model.ExportColumn{Header: name}, Value: value}
	}
	row := &model.ExportLowest{Item: at("25th percentile", 24), Field: "Region", Label: "West", Of: 6, Also: []model.ExportHeadline{at("90th percentile", 38), at("Headcount", 13)}}
	label, value := extremeLine("Highest", row, false)
	if label != "Highest Region by 25th percentile: West" || value != "25th percentile 24; its other values: 90th percentile 38 · Headcount 13" {
		t.Errorf("%q, %q", label, value)
	}
}
