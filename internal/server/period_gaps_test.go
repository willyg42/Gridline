package server

import (
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestMonthsWithNoRowsInsideTheRangeAreNamed(t *testing.T) {
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"business_date@month"}}}
	lines := [][]any{{"2025-11-01", 1}, {"2026-02-01", 2}, {"2026-05-01", 3}}
	if got, want := periodGapsText(ticket, lines), "no rows in Dec 2025, Jan 2026, Mar 2026 or Apr 2026"; got != want {
		t.Errorf("across years: %q", got)
	}
	ticket.Covered = &model.WholePeriods{Kept: []model.WholePeriod{{Column: "business_date", Period: "month", First: "2026-02-01", Last: "2026-09-30"}}}
	if got, want := periodGapsText(ticket, lines[1:]), "no rows in Mar, Apr, Jun, Jul, Aug or Sep 2026"; got != want {
		t.Errorf("the whole periods kept: %q", got)
	}
	ticket.Pivot.RowRule = &model.PivotRowRule{Limit: 2}
	if got := periodGapsText(ticket, lines); got != "" {
		t.Errorf("a Top N leaves rows out itself: %q", got)
	}
}

// A CSV of shares of each group's total has the subtotals and grand total the
// screen shows, not only the lines whose shares say nothing without them.
func TestACSVOfParentSharesIsThePivotAsShown(t *testing.T) {
	spec := model.PivotSpec{Source: demoSource, Limit: 5000, Rows: []string{"region", "status"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}}
	if err := model.ValidatePivotSpec(&spec); err != nil {
		t.Fatal(err)
	}
	ticket := model.ExportTicket{Pivot: &spec, RowLimit: 10000, Format: "csv", PivotOptions: model.PivotExportOptions{Values: []model.PivotExportValue{{Measure: 0, Name: "Share", Kind: "percentOfParentRow"}}}}
	text, stream := writtenText(t, othersApp, ticket)
	lines := strings.Split(strings.TrimSpace(text), "\r\n")
	leaves := 0
	for _, line := range lines[1:] {
		if strings.Count(line, ",") != 2 {
			t.Errorf("line %q", line)
		}
		if !strings.Contains(line, "total") && !strings.Contains(line, "Total") {
			leaves++
		}
	}
	laid, ok := stream.(*model.SliceExportStream)
	if !ok || len(lines)-1 != len(laid.Rows) || leaves == len(lines)-1 || !strings.Contains(text, ",1\r\n") {
		t.Errorf("laid %v, %d lines:\n%s", ok, len(lines), text)
	}
	if strings.Contains(text, "{") {
		t.Errorf("a total is written as its wrapper:\n%s", text)
	}
	if text := parentTotalsAbsentText(ticket); text != "" {
		t.Errorf("it has them: %q", text)
	}
}
