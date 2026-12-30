package server

import (
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// weeksAcross is a pivot of regions by weeks (or another column field), with
// Net sales and its Var % against a forecast, flagged F or U.
func weeksAcross(field string, columns []any, order *model.PivotExportOrder) *model.SliceExportStream {
	regions := []string{"Central", "East", "West"}
	// Net sales is highest in the last region, Var % in the first.
	cells := func(region, column int) []any {
		return []any{float64(100*(region+1) + column), 0.05 - 0.04*float64(region), "F"}
	}
	values := []model.ExportColumn{{Header: "Net sales", Type: "currency"}, {Header: "Var %", Type: "number", Format: "0.0%"}, {Header: "Var % F/U", Type: "text"}}
	labels := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Week", Type: "date"}}
	leaf := &pivotLines{columns: append(append([]model.ExportColumn{}, labels...), values...)}
	byColumn := &pivotLines{columns: append([]model.ExportColumn{labels[1]}, values...)}
	byRow := &pivotLines{columns: append([]model.ExportColumn{labels[0]}, values...)}
	for at, name := range regions {
		for column, label := range columns {
			// West has no first column.
			if at == 2 && column == 0 {
				continue
			}
			leaf.lines = append(leaf.lines, append([]any{name, label}, cells(at, column)...))
		}
		byRow.lines = append(byRow.lines, append([]any{name}, cells(at, 900)...))
	}
	for column, label := range columns {
		byColumn.lines = append(byColumn.lines, append([]any{label}, cells(0, column)...))
	}
	grand := &pivotLines{columns: values, lines: [][]any{{5000.0, 0.01, ""}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Columns: []string{field}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}, {Measure: 0, Kind: "percentDiffFromValue", CompareTo: 1, Flag: &model.PivotExportFlag{Direction: "higher"}}}
	ticket.PivotOptions.Layout.Order = order
	return buildLayout(ticket, leaf, func(depth int, columns bool) *pivotLines {
		switch {
		case depth == 1 && columns:
			return leaf
		case depth == 0 && columns:
			return byColumn
		case depth == 1:
			return byRow
		}
		return grand
	}, 3)
}

// supply (round 29): the email of a weeks-across pivot left its rows out, and
// named the highest and lowest region by Net sales, not by Var %.
func TestAMessageListsTheRowsOfAPivotWithWeeksAcross(t *testing.T) {
	var weeks []any
	for day := 7; day <= 28; day += 7 {
		weeks = append(weeks, fmt.Sprintf("2026-09-%02d", day))
	}
	weeks = append(weeks, "2026-10-05")
	laid := weeksAcross("business_date@week", weeks, nil)
	text, tables := headlineParts(laid, "", "", nil)
	for _, want := range []string{
		"\n  Highest Region by Var %: Central, Var % +5.0% F\n",
		"\n  Lowest Region by Var %: West, Var % -3.0% F\n",
		"\nThe 3 rows the pivot shows, for the latest 3 of 5 weeks and the total\n  Central\n    Week of Sep 21, 2026: Net sales $102.00 · Var % +5.0% F\n",
		"    Week of Oct 5, 2026: Net sales $104.00 · Var % +5.0% F\n    Total: Net sales $1,000.00 · Var % +5.0% F\n  East\n",
		"  the other 2 weeks are in the file\n",
	} {
		if !strings.Contains(text, want) {
			t.Errorf("the message lacks %q:\n%s", want, text)
		}
	}
	table := tables[len(tables)-1]
	if len(table.Head) != 9 || table.Head[1] != "Net sales" || table.Head[8] != "Var %" || !slices.Equal(table.Groups, []mailHeadGroup{{"Week of Sep 21, 2026", 2}, {"Week of Sep 28, 2026", 2}, {"Week of Oct 5, 2026", 2}, {"Total", 2}}) || len(table.Rows) != 3 || table.Rows[0][7] != "$1,000.00" {
		t.Errorf("a column for each week's values and the total's: %q %q", table.Head, table.Rows)
	}
	page := table.page()
	if strings.Count(page, "Week of Sep 21, 2026") != 1 || !strings.Contains(page, `rowspan="2"`) || !strings.Contains(page, `scope="colgroup" colspan="2"`) || !strings.Contains(page, "+5.0% F</td>") {
		t.Errorf("each week is named once, over its values: %s", page)
	}
	if !slices.Equal(table.Notes, []string{"the other 2 weeks are in the file"}) || !strings.Contains(text, table.Text) {
		t.Errorf("the table says what was left out: %q", table.Notes)
	}
}

func TestAMessageKeepsEveryValueUnderItsOwnWeek(t *testing.T) {
	// Two weeks fit whole; West lacks the first.
	laid := weeksAcross("business_date@week", []any{"2026-09-28", "2026-10-05"}, nil)
	text, tables := headlineParts(laid, "", "", nil)
	table := tables[len(tables)-1]
	if !strings.Contains(text, "\nThe 3 rows the pivot shows\n") || len(table.Notes) > 0 {
		t.Errorf("nothing left out, nothing said:\n%s", text)
	}
	if got := table.Rows[2]; got[0] != "West" || got[1] != "" || got[2] != "" || got[3] != "$301.00" {
		t.Errorf("a week West lacks stays empty: %q", got)
	}
}

func TestAMessageListsTheFirstColumnsOfAFieldWithoutDates(t *testing.T) {
	laid := weeksAcross("status", []any{"A", "B", "C", "D"}, nil)
	if text := headlineText(laid, "", ""); !strings.Contains(text, "for the first 3 of 4 columns and the total\n  Central\n    A: ") || !strings.Contains(text, "  the other column is in the file\n") {
		t.Errorf("the first columns, as the pivot shows them:\n%s", text)
	}
}

func TestTheValueAMessageRanksBy(t *testing.T) {
	flag := &model.PivotExportFlag{Direction: "higher"}
	sales, variance, difference := model.PivotExportValue{Measure: 0}, model.PivotExportValue{Measure: 0, Kind: "percentDiffFromValue", CompareTo: 1, Flag: flag}, model.PivotExportValue{Measure: 0, Kind: "diffFromValue", CompareTo: 1, Flag: flag}
	target := model.PivotExportValue{Measure: 1}
	for name, test := range map[string]struct {
		values        []model.PivotExportValue
		order         *model.PivotExportOrder
		rule          *model.PivotRowRule
		value, column int
	}{
		"the first":                         {values: []model.PivotExportValue{sales, target}},
		"the value sorted by":               {values: []model.PivotExportValue{sales, target}, order: &model.PivotExportOrder{Value: 1}, value: 1, column: 1},
		"the value ranked by":               {values: []model.PivotExportValue{sales, target}, rule: &model.PivotRowRule{MeasureIndex: 1}, value: 1, column: 1},
		"the variance":                      {values: []model.PivotExportValue{sales, target, difference, variance}, value: 3, column: 4},
		"the variance, sorted by an amount": {values: []model.PivotExportValue{sales, variance}, order: &model.PivotExportOrder{Value: 0}, value: 1, column: 1},
		"the variance sorted by":            {values: []model.PivotExportValue{sales, variance, difference}, order: &model.PivotExportOrder{Value: 3}, value: 2, column: 3},
	} {
		ticket := model.ExportTicket{Pivot: &model.PivotSpec{RowRule: test.rule}}
		ticket.PivotOptions.Values = test.values
		ticket.PivotOptions.Layout.Order = test.order
		if value, column := rankedValue(ticket); value != test.value || column != test.column {
			t.Errorf("%s: value %d in column %d, want %d in %d", name, value, column, test.value, test.column)
		}
	}
}

func TestAListsHighestAndLowestAreByItsVariance(t *testing.T) {
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}, {Measure: 0, Kind: "percentDiffFromValue", CompareTo: 1, Flag: &model.PivotExportFlag{Direction: "higher"}}}
	columns := []model.ExportColumn{{Header: "Net sales", Type: "currency"}, {Header: "Net sales (% difference from Target)", Format: "0.0%"}, {Header: "F/U", Type: "text"}}
	lowest, highest := extremeLeaves(ticket, "Region", columns, []bool{false, true, false}, [][]any{{"East", 10.0, 0.02, "F"}, {"West", 90.0, -0.04, "U"}}, []int{0, 1})
	if lowest == nil || lowest.Label != "West" || lowest.Mark != "U" || lowest.Item.Column.Header != "% difference from Target" || len(lowest.Also) != 1 || lowest.Also[0].Value != 90 || highest.Label != "East" {
		t.Errorf("by Var %%, with the other values after it: %+v, %+v", lowest, highest)
	}
}

// supply (round 29): "-0.0%" where the cell shows "0.0%".
func TestAValueThatRoundsToNothingHasNoSign(t *testing.T) {
	for _, test := range []struct {
		value  float64
		column model.ExportColumn
		want   string
	}{
		{-0.0004, model.ExportColumn{Format: "0.0%"}, "0.0%"},
		{-0.0004, model.ExportColumn{Type: "percent"}, "0.0%"},
		{-0.001, model.ExportColumn{Type: "currency"}, "$0.00"},
		{-0.001, model.ExportColumn{Type: "number"}, "0.00"},
		{0.001, model.ExportColumn{Type: "number"}, "0.00"},
		{-0.2, model.ExportColumn{Format: "#,##0;(#,##0)"}, "(0)"},
		{-0.2, model.ExportColumn{Format: "0.00;-0"}, "-0"},
		{-2, model.ExportColumn{Format: "#,##0;(#,##0)"}, "(2)"},
		{-0.02, model.ExportColumn{Type: "percent"}, "-2.0%"},
	} {
		if got := headlineValue(model.ExportHeadline{Value: test.value, Column: test.column, Signed: true}); got != test.want {
			t.Errorf("%v as %+v reads %q, want %q", test.value, test.column, got, test.want)
		}
	}
	if got := shortValue(-0.0001, 1, axisKind{percent: true}); got != "0.0%" {
		t.Errorf("a chart's label: %q", got)
	}
}
