package server

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestWhatOnlyTheComparedTableHasIsNamed(t *testing.T) {
	var cases []struct {
		Name, Text     string
		Fields, Others []string
		Own, Theirs    [][]any
	}
	data, err := os.ReadFile("testdata/compared_left_out.json")
	if err == nil {
		err = json.Unmarshal(data, &cases)
	}
	if err != nil {
		t.Fatal(err)
	}
	for _, each := range cases {
		cells := &comparedCells{fields: len(each.Fields)}
		for _, line := range each.Theirs {
			cells.lines = append(cells.lines, append(line, 5.0))
		}
		ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: each.Fields, Search: "x"}, Labels: map[string]string{"region": "Region", "business_date": "Business date"}}
		ticket.PivotOptions.Compare = &model.PivotSpec{Source: "DEMO.PUBLIC.SALES_TARGETS", Rows: each.Others}
		found, err := application{}.comparedLeftOutOf(t.Context(), nil, ticket, cells, false)
		if err != nil || found == nil {
			t.Fatalf("%s: %v, %v", each.Name, found, err)
		}
		for _, line := range each.Own {
			found.see(append(line, 1.0))
		}
		if got := found.text(); got != each.Text {
			t.Errorf("%s: %q, want %q", each.Name, got, each.Text)
		}
	}
}

// steward (round 36): R1001 had sales in four of its last six whole months, and
// nothing said that two months with a target were left out.
func TestMonthsWithATargetAndNoSalesAreNamed(t *testing.T) {
	const rows, theirs = `"rows":["business_date@month"],"columns":[]`, `"rows":["month@month"],"columns":[]`
	_, record := comparedFile(t, rows, theirs, oneRestaurant, "", false)
	if text := record[leftOutItem]; text != "4 months (Oct 2025, Mar 2026, Apr 2026 and Sep 2026) have values in SALES_TARGETS and no rows here, so they are left out" {
		t.Errorf("left out: %q", text)
	}
	if all := record[allIncludedItem]; all != "yes for RESTAURANT_PERFORMANCE; not what only the compared table has (see "+leftOutItem+")" {
		t.Errorf("all matching rows included: %q", all)
	}
	// Every restaurant has a month of its own for each target.
	if _, record := comparedFile(t, rows, theirs, "", "", false); record[leftOutItem] != "" {
		t.Errorf("nothing is left out: %q", record[leftOutItem])
	}
	laid := &model.SliceExportStream{Period: "Aug 2026", PeriodNewer: "Sep 2026", PeriodHeadline: []model.ExportHeadline{{Column: model.ExportColumn{Header: "Sales"}, Value: 5.0}}}
	if text := headlineText(laid, "", ""); !strings.Contains(text, "Aug 2026, the latest complete period with rows here; Sep 2026 has none") {
		t.Errorf("the message: %q", text)
	}
}
