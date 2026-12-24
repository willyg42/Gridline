package server

import (
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// A pivot by region and month, across by status, is laid out as it is shown:
// the months under each region with its subtotal, the statuses across with a
// total column, and a grand total row, the totals marked bold.
func TestAPivotIsLaidOutWithItsTotals(t *testing.T) {
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region", "business_date@month"}, Columns: []string{"status"}}}
	column := func(header, kind string) model.ExportColumn { return model.ExportColumn{Header: header, Type: kind} }
	lines := func(columns []model.ExportColumn, rows ...[]any) *pivotLines {
		return &pivotLines{columns: columns, lines: rows}
	}
	sales := column("Sales", "currency")
	leaf := lines([]model.ExportColumn{column("Region", "text"), column("Month", "date"), column("Status", "text"), sales},
		[]any{"West", "2026-02-01", "Open", 5.0}, []any{"West", "2026-01-01", "Open", 1.0}, []any{"West", "2026-01-01", "Closed", 2.0}, []any{"East", "2026-01-01", "Open", 3.0})
	levels := map[[2]int]*pivotLines{
		{2, 1}: leaf,
		{1, 1}: lines(nil, []any{"West", "Open", 6.0}, []any{"West", "Closed", 2.0}, []any{"East", "Open", 3.0}),
		{1, 0}: lines(nil, []any{"West", 8.0}, []any{"East", 3.0}),
		{2, 0}: lines(nil, []any{"West", "2026-01-01", 3.0}, []any{"West", "2026-02-01", 5.0}, []any{"East", "2026-01-01", 3.0}),
		{0, 1}: lines(nil, []any{"Open", 9.0}, []any{"Closed", 2.0}),
		{0, 0}: lines(nil, []any{11.0}),
	}
	level := func(rows int, columns bool) *pivotLines {
		key := [2]int{rows, 0}
		if columns {
			key[1] = 1
		}
		return levels[key]
	}
	ticket.PivotOptions.Layout.SubtotalsAt = "bottom"
	laid := buildLayout(ticket, leaf, level, 1)
	headers := []string{}
	for _, column := range laid.Header {
		headers = append(headers, column.Header)
	}
	if got := headers; len(got) != 5 || got[2] != "Closed" || got[3] != "Open" || got[4] != "Total" {
		t.Fatalf("the statuses across, in order, then the total: %v", got)
	}
	if laid.Header[1].Type != "date" || laid.Header[1].Format != "mmm yyyy" {
		t.Errorf("months are dates shown as months: %+v", laid.Header[1])
	}
	want := [][]any{
		{"East", "2026-01-01", nil, 3.0, totalCell{3.0}},
		{totalCell{"East"}, totalCell{"Total"}, nil, totalCell{3.0}, totalCell{3.0}},
		{"West", "2026-01-01", 2.0, 1.0, totalCell{3.0}},
		{"West", "2026-02-01", nil, 5.0, totalCell{5.0}},
		{totalCell{"West"}, totalCell{"Total"}, totalCell{2.0}, totalCell{6.0}, totalCell{8.0}},
		{totalCell{"Grand total"}, nil, totalCell{2.0}, totalCell{9.0}, totalCell{11.0}},
	}
	if len(laid.Rows) != len(want) {
		t.Fatalf("%d rows: %v", len(laid.Rows), laid.Rows)
	}
	for index, row := range want {
		for cell, value := range row {
			if laid.Rows[index][cell] != value {
				t.Errorf("row %d cell %d is %#v, want %#v", index+1, cell, laid.Rows[index][cell], value)
			}
		}
	}
	ticket.PivotOptions.Layout = model.PivotExportLayout{}
	if top := buildLayout(ticket, leaf, level, 1); top.Rows[0][1] != (totalCell{"Total"}) || top.Rows[0][0] != (totalCell{"East"}) {
		t.Errorf("as the grid shows them, subtotals sit over their group: %v", top.Rows[0])
	}
	ticket.PivotOptions.Layout = model.PivotExportLayout{HideSubtotals: true, HideGrandTotalRow: true, HideGrandTotalColumn: true}
	if bare := buildLayout(ticket, leaf, level, 1); len(bare.Rows) != 3 || len(bare.Header) != 4 {
		t.Errorf("with the totals off, only the rows of cells (West in January has two statuses): %d rows, %d columns", len(bare.Rows), len(bare.Header))
	}
}
