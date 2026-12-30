package server

import (
	"cmp"
	"context"
	"fmt"
	"maps"
	"math"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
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
	// Sorted as the grid shows it: by the Open column, largest first, each
	// group's rows within it; a blank (West in February under Closed) last.
	firstLabels := func(laid *model.SliceExportStream) []string {
		var labels []string
		for _, row := range laid.Rows {
			first := row[0]
			if total, ok := first.(totalCell); ok {
				first = total.value
			}
			second := row[1]
			if total, ok := second.(totalCell); ok {
				second = total.value
			}
			labels = append(labels, fmt.Sprint(first, "/", second))
		}
		return labels
	}
	ticket.PivotOptions.Layout = model.PivotExportLayout{Order: &model.PivotExportOrder{Value: 0, Direction: "desc", Column: []any{"Open"}}}
	if got := strings.Join(firstLabels(buildLayout(ticket, leaf, level, 1)), " "); got != "West/Total West/2026-02-01 West/2026-01-01 East/Total East/2026-01-01 Grand total/<nil>" {
		t.Errorf("rows by their Open values, largest first: %s", got)
	}
	ticket.PivotOptions.Layout = model.PivotExportLayout{Order: &model.PivotExportOrder{Value: 0, Direction: "asc", Column: []any{"Closed"}}}
	if got := strings.Join(firstLabels(buildLayout(ticket, leaf, level, 1)), " "); got != "West/Total West/2026-01-01 West/2026-02-01 East/Total East/2026-01-01 Grand total/<nil>" {
		t.Errorf("rows with no value in the column go last either way: %s", got)
	}
	ticket.PivotOptions.Layout = model.PivotExportLayout{Order: &model.PivotExportOrder{Value: 0, Direction: "asc"}, HideGrandTotalColumn: true}
	if got := strings.Join(firstLabels(buildLayout(ticket, leaf, level, 1)), " "); got != "East/Total East/2026-01-01 West/Total West/2026-01-01 West/2026-02-01 Grand total/<nil>" {
		t.Errorf("by their totals, smallest first, though the total column is not written: %s", got)
	}
	ticket.PivotOptions.Layout = model.PivotExportLayout{Order: &model.PivotExportOrder{Value: 0, Direction: "desc", Column: []any{"Gone"}}}
	if got := firstLabels(buildLayout(ticket, leaf, level, 1)); got[0] != "West/Total" {
		t.Errorf("a column no longer there sorts by the totals: %v", got)
	}
	ticket.PivotOptions.Layout = model.PivotExportLayout{LabelOrder: "desc"}
	if got := firstLabels(buildLayout(ticket, leaf, level, 1)); got[0] != "West/Total" || got[1] != "West/2026-02-01" {
		t.Errorf("labels Z to A: %v", got)
	}
	if !sameLabels([]any{time.Date(2025, 12, 1, 0, 0, 0, 0, time.UTC)}, []any{"2025-12-01T00:00:00Z"}) || !sameLabels([]any{int64(5)}, []any{5.0}) || sameLabels([]any{"Open"}, []any{"Closed"}) {
		t.Error("labels match as the browser read them")
	}
	ticket.PivotOptions.Layout = model.PivotExportLayout{HideSubtotals: true, HideGrandTotalRow: true, HideGrandTotalColumn: true}
	if bare := buildLayout(ticket, leaf, level, 1); len(bare.Rows) != 3 || len(bare.Header) != 4 {
		t.Errorf("with the totals off, only the rows of cells (West in January has two statuses): %d rows, %d columns", len(bare.Rows), len(bare.Header))
	}
	// With East's January at 4, sorted largest first: grouped, West (8) and
	// its months come first; as one list each month ranks on its own.
	levels[[2]int{2, 0}] = lines(nil, []any{"West", "2026-01-01", 3.0}, []any{"West", "2026-02-01", 5.0}, []any{"East", "2026-01-01", 4.0})
	levels[[2]int{1, 0}] = lines(nil, []any{"West", 8.0}, []any{"East", 4.0})
	ticket.PivotOptions.Layout = model.PivotExportLayout{Order: &model.PivotExportOrder{Value: 0, Direction: "desc"}, HideSubtotals: true, HideGrandTotalRow: true, HideGrandTotalColumn: true}
	if got := strings.Join(firstLabels(buildLayout(ticket, leaf, level, 1)), " "); got != "West/2026-02-01 West/2026-01-01 East/2026-01-01" {
		t.Errorf("grouped by region: %s", got)
	}
	ticket.PivotOptions.Layout.Flat = true
	if got := strings.Join(firstLabels(buildLayout(ticket, leaf, level, 1)), " "); got != "West/2026-02-01 East/2026-01-01 West/2026-01-01" {
		t.Errorf("as one list, largest first: %s", got)
	}
	ticket.PivotOptions.Layout.HideSubtotals = false
	if got := firstLabels(buildLayout(ticket, leaf, level, 1)); got[0] != "West/Total" {
		t.Errorf("with subtotals the rows stay grouped: %v", got)
	}
}

func TestPartialPeriodsKeptAreMarkedAsThePivotMarksThem(t *testing.T) {
	column := func(header, kind string) model.ExportColumn { return model.ExportColumn{Header: header, Type: kind} }
	periods := &model.WholePeriods{Kept: []model.WholePeriod{{Column: "business_date", Period: "month", First: "2026-01-01", Last: "2026-01-31"}}}
	// Months down the side: dates, marked by their column's format.
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"business_date@month"}}, Partial: periods}
	leaf := &pivotLines{columns: []model.ExportColumn{column("Month", "date"), column("Sales", "currency")}, lines: [][]any{{"2026-01-01", 1.0}, {"2026-02-01", 2.0}}}
	none := func(int, bool) *pivotLines { return nil }
	laid := buildLayout(ticket, leaf, func(rows int, columns bool) *pivotLines {
		if rows == 1 {
			return leaf
		}
		return none(rows, columns)
	}, 1)
	if got := laid.Header[0].Format; got != `[<46023]mmm yyyy" (partial)";[>46053]mmm yyyy" (partial)";mmm yyyy` {
		t.Errorf("the month column marks the months outside January: %s", got)
	}
	if laid.Rows[1][0] != "2026-02-01" {
		t.Errorf("the label stays a date: %v", laid.Rows[1][0])
	}
	// Quarters down the side are text: the partial ones say so.
	ticket.Pivot.Rows = []string{"business_date@quarter"}
	ticket.Partial = &model.WholePeriods{Kept: []model.WholePeriod{{Column: "business_date", Period: "quarter", First: "2026-01-01", Last: "2026-03-31"}}}
	leaf.lines = [][]any{{"2025-10-01", 1.0}, {"2026-01-01", 2.0}}
	laid = buildLayout(ticket, leaf, func(rows int, columns bool) *pivotLines {
		if rows == 1 {
			return leaf
		}
		return nil
	}, 1)
	if laid.Rows[0][0] != "Q4 2025 (partial)" || laid.Rows[1][0] != "Q1 2026" {
		t.Errorf("quarters: %v, %v", laid.Rows[0][0], laid.Rows[1][0])
	}
	// Months across: the heading says it.
	ticket = model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Columns: []string{"business_date@month"}}, Partial: periods}
	leaf = &pivotLines{columns: []model.ExportColumn{column("Region", "text"), column("Month", "date"), column("Sales", "currency")}, lines: [][]any{{"West", "2026-01-01", 1.0}, {"West", "2026-02-01", 2.0}}}
	laid = buildLayout(ticket, leaf, func(rows int, columns bool) *pivotLines {
		if rows == 1 && columns {
			return leaf
		}
		return nil
	}, 1)
	headers := []string{}
	for _, header := range laid.Header {
		headers = append(headers, header.Header)
	}
	if strings.Join(headers, "|") != "Region|Jan 2026|Feb 2026 (partial)|Total" {
		t.Errorf("headings: %v", headers)
	}
	// Two values under each month: the month is the heading above them.
	leaf = &pivotLines{columns: []model.ExportColumn{column("Region", "text"), column("Month", "date"), column("Sales", "currency"), column("Target", "currency")}, lines: [][]any{{"West", "2026-01-01", 1.0, 2.0}}}
	laid = buildLayout(ticket, leaf, func(rows int, columns bool) *pivotLines {
		if rows == 1 && columns {
			return leaf
		}
		return nil
	}, 2)
	above := []string{}
	for _, header := range laid.Header {
		above = append(above, header.Above+"/"+header.Header)
	}
	if strings.Join(above, "|") != "/Region|Jan 2026/Jan 2026 · Sales|Jan 2026/Jan 2026 · Target|Total/Total · Sales|Total/Total · Target" {
		t.Errorf("each month is above its values: %v", above)
	}
}

func TestPartialPeriodsTextSaysWhatIsKept(t *testing.T) {
	text := partialPeriodsText(model.WholePeriods{Kept: []model.WholePeriod{{Column: "d", Period: "month", First: "2025-11-01", Last: "2026-09-30"}}})
	if !strings.Contains(text, "months before 2025-11-01 or after 2026-09-30") || !strings.Contains(text, "(partial)") {
		t.Fatalf("text = %q", text)
	}
	if partialPeriodsText(model.WholePeriods{}) != "" {
		t.Fatal("nothing partial, no text")
	}
	// With no whole year, the sentence still reads: "all years (…) cover part
	// of their period".
	none := partialPeriodsText(model.WholePeriods{Kept: []model.WholePeriod{{Column: "d", Period: "year", First: "2027-01-01", Last: "2025-12-31", DataFirst: "2025-10-28", DataLast: "2026-10-27"}}})
	if !strings.Contains(none, "all years (the data covers 2025-10-28 to 2026-10-27, so no year is whole) cover part of their period") {
		t.Fatalf("no whole year: %q", none)
	}
}

func TestFlagsComeBesideTheirValuesAndSkipPartialLines(t *testing.T) {
	periods := &model.WholePeriods{Kept: []model.WholePeriod{{Column: "d", Period: "month", First: "2026-01-01", Last: "2026-01-31", DataFirst: "2025-12-15", DataLast: "2026-01-31"}}}
	columns := []model.ExportColumn{{Header: "Month", Type: "date"}, {Header: "Sales", Type: "currency"}, {Header: "Target", Type: "currency"}}
	values := []model.PivotExportValue{{Measure: 0, Name: "Sales"}, {Measure: 0, Name: "Attainment", Kind: "percentOfValue", CompareTo: 1, Flag: &model.PivotExportFlag{Direction: "higher", Tolerance: 1}}}
	lines := &model.SliceExportStream{Header: columns, Rows: [][]any{{"2025-12-01", 10.0, 100.0}, {"2026-01-01", 90.0, 100.0}}}
	flags := &lineFlags{fields: []string{"d@month"}, all: []string{"d@month"}, partial: periods}
	stream := withValueColumns(lines, values, 2, flags)
	headers := []string{}
	for _, column := range stream.Columns() {
		headers = append(headers, column.Header)
	}
	if strings.Join(headers, "|") != "Month|Sales|Attainment|Attainment better/worse" {
		t.Fatalf("headers: %v", headers)
	}
	partial, _, _ := stream.Next()
	if partial[3] != "" {
		t.Errorf("a partial month is not marked against a whole month's target: %v", partial)
	}
	whole, _, _ := stream.Next()
	if whole[3] != "worse" || whole[2] != 0.9 {
		t.Errorf("January is a miss: %v", whole)
	}
	// A total over the months includes the partial one: not marked either.
	total := withValueColumns(&model.SliceExportStream{Header: columns[1:], Rows: [][]any{{100.0, 200.0}}}, values, 2, &lineFlags{all: []string{"d@month"}, partial: periods})
	if row, _, _ := total.Next(); row[2] != "" {
		t.Errorf("a total over a partial month: %v", row)
	}
	// Without flags (a text file), no F/U column.
	if plain := withValueColumns(&model.SliceExportStream{Header: columns, Rows: nil}, values, 2, nil); len(plain.Columns()) != 3 {
		t.Errorf("text files have no flags: %v", plain.Columns())
	}
	// A sort by the value after a marked one reads that value's own column.
	if at, _ := valueCell(append(values, model.PivotExportValue{Measure: 1}), 2); at != 3 {
		t.Errorf("a sort by the third value reads past the F/U column: %d", at)
	}
}

func TestAChartShownWithThePivotIsPlannedFromItsColumns(t *testing.T) {
	column := func(header, kind string) model.ExportColumn { return model.ExportColumn{Header: header, Type: kind} }
	leaf := &pivotLines{columns: []model.ExportColumn{column("Region", "text"), column("Month", "date"), column("Sales", "currency"), column("Target", "currency")}, lines: [][]any{
		{"West", "2026-01-01", 1.0, 2.0}, {"West", "2026-02-01", 3.0, 4.0}, {"East", "2026-01-01", 5.0, 6.0},
	}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Columns: []string{"business_date@month"}}}
	level := func(rows int, columns bool) *pivotLines {
		if rows == 1 && columns {
			return leaf
		}
		return nil
	}
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "line", Value: 1}
	laid := buildLayout(ticket, leaf, level, 2)
	if laid.Chart == nil || len(laid.Chart.Series) != 2 {
		t.Fatalf("a line for each month of Target: %+v", laid.Chart)
	}
	for index, want := range []struct {
		name   string
		column int
	}{{"Jan 2026", 2}, {"Feb 2026", 4}} {
		if got := laid.Chart.Series[index]; got.Name != want.name || got.Column != want.column || laid.Header[got.Column].Header != want.name+" · Target" {
			t.Errorf("series %d: %+v (%s)", index, got, laid.Header[got.Column].Header)
		}
	}
	// Switched, as on screen: the months along the axis, a line per region.
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "line", Value: 1, Switched: true}
	if switched := buildLayout(ticket, leaf, level, 2).Chart; switched == nil || !switched.Switched || len(switched.Series) != 2 {
		t.Errorf("a switched chart keeps every month as an axis label: %+v", switched)
	}
	// A year of months is more columns than a chart has series: all are kept.
	var year [][]any
	for month := 1; month <= 13; month++ {
		year = append(year, []any{"West", fmt.Sprintf("%04d-%02d-01", 2025+(month-1)/12, (month-1)%12+1), float64(month), 1.0})
	}
	wide := &pivotLines{columns: leaf.columns, lines: year}
	if long := buildLayout(ticket, wide, func(rows int, columns bool) *pivotLines {
		if rows == 1 && columns {
			return wide
		}
		return nil
	}, 2).Chart; long == nil || len(long.Series) != 13 {
		t.Errorf("a switched chart of 13 months keeps them all: %+v", long)
	}
	if notes := chartNotes(ticket, buildLayout(ticket, leaf, level, 2)); len(notes) != 1 || !strings.Contains(notes[0][1], "Line chart of Target across Jan 2026 and Feb 2026, a series for each Region") || !strings.Contains(notes[0][1], "switched as on screen") {
		t.Errorf("the record says the chart is switched: %v", notes)
	}
	// A line of Target measured at the right, as on screen.
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "bar", Value: 0, Lines: []int{1}, Secondary: true}
	ticket.Pivot.Columns = nil
	flat := &pivotLines{columns: []model.ExportColumn{column("Region", "text"), column("Sales", "currency"), column("Target", "currency")}, lines: [][]any{{"West", 1.0, 2.0}, {"East", 3.0, 4.0}}}
	onRight := buildLayout(ticket, flat, func(rows int, columns bool) *pivotLines {
		if rows == 1 && !columns {
			return flat
		}
		return nil
	}, 2)
	if onRight.Chart == nil || !onRight.Chart.Secondary {
		t.Errorf("the lines are measured at the right: %+v", onRight.Chart)
	} else if notes := chartNotes(ticket, onRight); !strings.Contains(notes[0][1], "on a second axis at the right") {
		t.Errorf("the record says so: %v", notes)
	}
	ticket.Pivot.Columns = []string{"business_date@month"}
	// A pie has a slice per row: the row totals of the value.
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "pie", Value: 0, Switched: true}
	laid = buildLayout(ticket, leaf, level, 2)
	if laid.Chart == nil || len(laid.Chart.Series) != 1 || laid.Header[laid.Chart.Series[0].Column].Header != "Total · Sales" || laid.Chart.Series[0].Name != "Sales" {
		t.Errorf("a pie of the row totals: %+v", laid.Chart)
	}
	if notes := chartNotes(ticket, laid); len(notes) != 1 || !strings.HasPrefix(notes[0][1], "Pie chart of Total · Sales by Region") {
		t.Errorf("the record names the chart: %v", notes)
	}
	// With two row fields the chart is left out, and the record says so.
	ticket.Pivot = &model.PivotSpec{Rows: []string{"region", "status"}}
	if chart := layoutChart(ticket, laid.Header, nil); chart != nil {
		t.Errorf("no chart for two row fields: %+v", chart)
	}
	if notes := chartNotes(ticket, &model.SliceExportStream{}); len(notes) != 1 || !strings.Contains(notes[0][1], "one row field") {
		t.Errorf("the record says why: %v", notes)
	}
}

func TestAComboChartKeepsItsLinesAndTarget(t *testing.T) {
	column := func(header, kind string) model.ExportColumn { return model.ExportColumn{Header: header, Type: kind} }
	leaf := &pivotLines{columns: []model.ExportColumn{column("Region", "text"), column("Sales", "currency"), column("Target", "currency")}, lines: [][]any{
		{"West", 1.0, 2.0}, {"East", 5.0, 6.0},
	}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}}}
	level := func(rows int, columns bool) *pivotLines {
		if rows == 1 && !columns {
			return leaf
		}
		return nil
	}
	target := 4.0
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "bar", Value: 0, Lines: []int{1}, Target: &target, Sorted: true}
	laid := buildLayout(ticket, leaf, level, 2)
	if laid.Chart == nil || len(laid.Chart.Series) != 2 || laid.Chart.Series[0].Line || !laid.Chart.Series[1].Line || laid.Chart.Series[1].Name != "Target" || laid.Chart.Target == nil || *laid.Chart.Target != 4 {
		t.Fatalf("Sales as bars, Target as a line, and the target: %+v", laid.Chart)
	}
	notes := chartNotes(ticket, laid)
	if len(notes) != 1 || !strings.Contains(notes[0][1], "with Target as a line, and a dashed target line at $4, beside the pivot") || !strings.Contains(notes[0][1], "largest first as on screen; its values are copied into the chart") {
		t.Errorf("the record names the lines, the target and the order: %v", notes)
	}
	// A horizontal bar chart in a file cannot draw the target: the record says so.
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "horizontal_bar", Value: 0, Target: &target}
	laid = buildLayout(ticket, leaf, level, 2)
	if notes := chartNotes(ticket, laid); laid.Chart.Target != nil || len(notes) != 2 || !strings.Contains(notes[1][1], "Left out: the target line") {
		t.Errorf("the target is named as left out: %+v %v", laid.Chart, notes)
	}
}

func TestATargetIsNamedAsItsAxisReads(t *testing.T) {
	for _, case_ := range []struct {
		value  float64
		column model.ExportColumn
		want   string
	}{
		{6e12, model.ExportColumn{Type: "currency"}, "$6T"},
		{2.54e6, model.ExportColumn{Type: "number"}, "2.5M"},
		{-1500, model.ExportColumn{Type: "currency"}, "-$1.5K"},
		{950, model.ExportColumn{Type: "number"}, "950"},
		{0.9, model.ExportColumn{Type: "number", Format: "0.0%"}, "90%"},
	} {
		if got := targetText(case_.value, case_.column); got != case_.want {
			t.Errorf("targetText(%v) = %q, want %q", case_.value, got, case_.want)
		}
	}
}

func TestAFileChartOfManyMonthsKeepsTheLatest(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Month", Type: "date"}, {Header: "Sales", Type: "currency"}}
	var lines [][]any
	for month := 1; month <= 14; month++ {
		date := time.Date(2025, time.Month(month), 1, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
		lines = append(lines, []any{"West", date, float64(month)})
	}
	leaf := &pivotLines{columns: columns, lines: lines}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Columns: []string{"business_date@month"}}}
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "bar", Value: 0}
	laid := buildLayout(ticket, leaf, func(rows int, columns bool) *pivotLines {
		if rows == 1 && columns {
			return leaf
		}
		return nil
	}, 1)
	if laid.Chart == nil || len(laid.Chart.Series) != maximumChartSeries {
		t.Fatalf("8 months drawn, as on screen: %+v", laid.Chart)
	}
	if first, last := laid.Chart.Series[0].Name, laid.Chart.Series[len(laid.Chart.Series)-1].Name; first != "Jul 2025" || last != "Feb 2026" {
		t.Errorf("the latest 8 months, Jul 2025 to Feb 2026: %s to %s", first, last)
	}
}

func TestALaidOutPivotCarriesItsGrandTotalsForTheMessage(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Sum of Net sales", Type: "currency"}, {Header: "Average of Labor %", Type: "number", Format: "0.0%"}, {Header: "Sum of Transactions", Type: "number"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"East", 1234567.5, 0.25, int64(800)}, {"West", 100.0, 0.35, int64(434)}}}
	grand := &pivotLines{columns: columns[1:], lines: [][]any{{1234667.5, 0.3, int64(1234)}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}}}
	laid := buildLayout(ticket, leaf, func(rows int, columns bool) *pivotLines {
		switch rows {
		case 1:
			return leaf
		case 0:
			return grand
		}
		return nil
	}, 3)
	var got []string
	for _, item := range laid.Headline {
		got = append(got, headlineName(item.Column)+": "+headlineValue(item))
	}
	if want := "Sum of Net sales: $1,234,667.50|Average of Labor %: 30.0%|Sum of Transactions: 1,234"; strings.Join(got, "|") != want {
		t.Errorf("each value's grand total, as its column reads:\n got %s\nwant %s", strings.Join(got, "|"), want)
	}
}

func TestAHeadlineValueReadsAsItsColumn(t *testing.T) {
	for _, check := range []struct {
		item model.ExportHeadline
		want string
	}{
		{model.ExportHeadline{Column: model.ExportColumn{Type: "currency"}, Value: -42}, "-$42.00"},
		{model.ExportHeadline{Column: model.ExportColumn{Type: "number"}, Value: 999999.126}, "999,999.13"},
		{model.ExportHeadline{Column: model.ExportColumn{Type: "number"}, Value: 12}, "12"},
		{model.ExportHeadline{Column: model.ExportColumn{Type: "percent"}, Value: 1}, "100.0%"},
		// A value's own format reads in the message as its cell does.
		{model.ExportHeadline{Column: model.ExportColumn{Type: "currency", Format: `"$"#,##0.0,,"M"_);("$"#,##0.0,,"M");"–"_)`}, Value: 3027305575672}, "$3,027,305.6M"},
		{model.ExportHeadline{Column: model.ExportColumn{Type: "number", Format: `"$"#,##0.00`}, Value: 14.613}, "$14.61"},
		{model.ExportHeadline{Column: model.ExportColumn{Type: "number", Format: `0.0%`}, Value: 0.05, Signed: true}, "+5.0%"},
		{model.ExportHeadline{Column: model.ExportColumn{Type: "currency", Format: "yyyy-mm-dd"}, Value: 7}, "$7.00"},
	} {
		if got := headlineValue(check.item); got != check.want {
			t.Errorf("%+v: %s, want %s", check.item, got, check.want)
		}
	}
	if got := headlineName(model.ExportColumn{Header: "Total · Sum of Net sales"}); got != "Sum of Net sales" {
		t.Errorf("a grand total column's value is named for the value: %s", got)
	}
}

func TestAComboChartAcrossColumnsNamesEachBarForItsValue(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Month", Type: "text"}, {Header: "Region", Type: "text"}, {Header: "Sum of Net sales", Type: "currency"}, {Header: "Sum of Target sales", Type: "currency"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"Jan", "Midwest", 1.0, 2.0}, {"Jan", "West", 3.0, 4.0}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"month"}, Columns: []string{"region"}}}
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "bar", Value: 0, Lines: []int{1}}
	laid := buildLayout(ticket, leaf, func(rows int, columns bool) *pivotLines {
		if rows == 1 && columns {
			return leaf
		}
		return nil
	}, 2)
	var names []string
	for _, series := range laid.Chart.Series {
		names = append(names, series.Name)
	}
	if got := strings.Join(names, "|"); got != "Midwest · Sum of Net sales|West · Sum of Net sales|Midwest · Sum of Target sales|West · Sum of Target sales" {
		t.Errorf("bars and lines named for region and value, as on screen: %s", got)
	}
}

func TestAPivotAcrossMonthsHeadlinesTheLatestMonthAndNamesItsRun(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Month", Type: "date"}, {Header: "Sum of Net sales", Type: "currency"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"West", "2026-08-01", 5.0}, {"West", "2026-09-01", 7.0}}}
	byMonth := &pivotLines{columns: columns[1:], lines: [][]any{{"2026-08-01", 5.0}, {"2026-09-01", 7.0}}}
	rows := &pivotLines{columns: []model.ExportColumn{columns[0], columns[2]}, lines: [][]any{{"West", 12.0}}}
	grand := &pivotLines{columns: columns[2:], lines: [][]any{{12.0}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Columns: []string{"business_date@month"}}}
	laid := buildLayout(ticket, leaf, func(depth int, columns bool) *pivotLines {
		switch {
		case depth == 1 && columns:
			return leaf
		case depth == 0 && columns:
			return byMonth
		case depth == 1:
			return rows
		}
		return grand
	}, 1)
	want := "\nSep 2026, the latest complete period\n  Sum of Net sales: $7.00\n\nGrand total, Aug 2026 – Sep 2026\n  Sum of Net sales: $12.00\n\nThe 1 row the pivot shows\n  West: Aug 2026 $5.00 · Sep 2026 $7.00 · Total $12.00\n"
	if got := headlineText(laid, "", ""); got != want {
		t.Errorf("the latest month first, then the run's total:\n got %q\nwant %q", got, want)
	}
	if got := headlineText(laid, "Attainment", ""); !strings.Contains(got, "\nAttainment · Sep 2026, the latest complete period\n") || !strings.Contains(got, "\nAttainment · Grand total, Aug 2026 – Sep 2026\n") {
		t.Errorf("a pack's sheet names its blocks: %q", got)
	}
	laid.DataEnd = &model.DataEnd{Day: "2026-10-27", Period: "month"}
	if got := headlineText(laid, "", ""); !strings.Contains(got, "\nSep 2026, the latest complete period (the data ends Oct 27, 2026)\n") {
		t.Errorf("the latest month says where the data ends: %q", got)
	}
	run := scheduleRun{Headlines: []sheetHeadline{{laid: laid}, {laid: laid}, {}}}
	if got := dataAgeText(run, time.Date(2026, 12, 27, 7, 0, 0, 0, time.UTC)); got != "NOTE: the data ends Oct 27, 2026, 61 days before this run. Nothing newer is in this report." {
		t.Errorf("old data is said once: %q", got)
	}
	if got := dataAgeText(run, time.Date(2026, 11, 5, 7, 0, 0, 0, time.UTC)); got != "" {
		t.Errorf("data into the last whole month is not old: %q", got)
	}
	laid.DataEnd = nil
	laid.Partial = []string{"Oct 2026"}
	if got := headlineText(laid, "", ""); !strings.Contains(got, "Grand total, Aug 2026 – Sep 2026 (only part of Oct 2026)") {
		t.Errorf("a total with a partial month says so: %q", got)
	}
}

func TestADifferenceInTheMessageReadsWithItsSign(t *testing.T) {
	for _, check := range []struct {
		item model.ExportHeadline
		want string
	}{
		{model.ExportHeadline{Column: model.ExportColumn{Type: "currency"}, Value: 305575672, Signed: true}, "+$305,575,672.00"},
		{model.ExportHeadline{Column: model.ExportColumn{Type: "currency"}, Value: -21777413227.2, Signed: true}, "-$21,777,413,227.20"},
		{model.ExportHeadline{Column: model.ExportColumn{Type: "number", Format: "0.0%"}, Value: 0.042, Signed: true}, "+4.2%"},
		{model.ExportHeadline{Column: model.ExportColumn{Type: "number", Format: "0.0%"}, Value: 0.0001, Signed: true}, "0.0%"},
		{model.ExportHeadline{Column: model.ExportColumn{Type: "currency"}, Value: 12}, "$12.00"},
	} {
		if got := headlineValue(check.item); got != check.want {
			t.Errorf("%+v: %s, want %s", check.item, got, check.want)
		}
	}
	flag := &model.PivotExportFlag{}
	got := differenceColumns([]model.PivotExportValue{{}, {Kind: "diffFromValue", Flag: flag}, {Kind: "percentOfValue"}, {Kind: "percentDiffFromValue"}})
	if want := []bool{false, true, false, false, true}; !slices.Equal(got, want) {
		t.Errorf("differences, past their F/U columns: %v, want %v", got, want)
	}
}

func TestMonthsDownTheRowsHeadlineTheLatestMonthToo(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Month", Type: "date"}, {Header: "Sum of Net sales", Type: "currency"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"2026-09-01", 7.0}, {"2026-08-01", 5.0}}}
	grand := &pivotLines{columns: columns[1:], lines: [][]any{{12.0}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"business_date@month"}}}
	laid := buildLayout(ticket, leaf, func(depth int, columns bool) *pivotLines {
		if depth == 1 {
			return leaf
		}
		return grand
	}, 1)
	want := "\nSep 2026, the latest complete period\n  Sum of Net sales: $7.00\n\nGrand total, Aug 2026 – Sep 2026\n  Sum of Net sales: $12.00\n\nThe 2 rows the pivot shows\n  Aug 2026: Sum of Net sales $5.00\n  Sep 2026: Sum of Net sales $7.00\n"
	if got := headlineText(laid, "", ""); got != want {
		t.Errorf("months down the rows, sorted any way:\n got %q\nwant %q", got, want)
	}

	// Nested in Region, a month has no total of its own: the run is named.
	nested := []model.ExportColumn{{Header: "Region", Type: "text"}, columns[0], columns[1]}
	leaf = &pivotLines{columns: nested, lines: [][]any{{"West", "2026-08-01", 5.0}, {"West", "2026-09-01", 7.0}}}
	ticket = model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region", "business_date@month"}}}
	regions := &pivotLines{columns: []model.ExportColumn{nested[0], nested[2]}, lines: [][]any{{"West", 12.0}}}
	laid = buildLayout(ticket, leaf, func(depth int, columns bool) *pivotLines {
		switch depth {
		case 2:
			return leaf
		case 1:
			return regions
		}
		return grand
	}, 1)
	if got := headlineText(laid, "", ""); got != "\nGrand total, Aug 2026 – Sep 2026\n  Sum of Net sales: $12.00\n\nThe 2 rows the pivot shows\n  West · Aug 2026: Sum of Net sales $5.00\n  West · Sep 2026: Sum of Net sales $7.00\n" {
		t.Errorf("Region then Month names the run alone, then its rows: %q", got)
	}
}

func TestAComboChartsLinesCoverTheSameLatestQuartersAsItsBars(t *testing.T) {
	quarters := []string{"2025-Q4", "2026-Q1", "2026-Q2", "2026-Q3", "2026-Q4"}
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Quarter", Type: "text"}, {Header: "Sum of Net sales", Type: "currency"}, {Header: "Sum of Target sales", Type: "currency"}}
	leaf := &pivotLines{columns: columns}
	for at, quarter := range quarters {
		leaf.lines = append(leaf.lines, []any{"West", quarter, float64(at), float64(at) + 0.5})
	}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Columns: []string{"business_date@quarter"}}}
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "bar", Value: 0, Lines: []int{1}}
	laid := buildLayout(ticket, leaf, func(rows int, columns bool) *pivotLines {
		if rows == 1 && columns {
			return leaf
		}
		return nil
	}, 2)
	var bars, lines []string
	for _, series := range laid.Chart.Series {
		if series.Line {
			lines = append(lines, laid.Header[series.Column].Above)
		} else {
			bars = append(bars, laid.Header[series.Column].Above)
		}
	}
	if len(bars) != 4 || !slices.Equal(bars, lines) || strings.Contains(strings.Join(bars, ","), "2025") {
		t.Errorf("bars and lines both the latest 4 quarters: bars %v, lines %v", bars, lines)
	}
}

func TestAGroupedChartNamesTheRegionsItLeavesOut(t *testing.T) {
	var rows [][]any
	for _, region := range []string{"Southwest", "Southeast", "Northeast", "Midwest", "Central"} {
		rows = append(rows, []any{region, "2026-08-01", 1.0, 2.0}, []any{region, "2026-09-01", 1.0, 2.0}, []any{totalCell{region}, totalCell{"Total"}, 2.0, 4.0})
	}
	laid := &model.SliceExportStream{Rows: rows, Chart: &model.ExportChart{Grouped: true, Category: 1, Series: []model.ExportChartSeries{{Column: 2}, {Column: 3}}}}
	if got := joinedNames(groupedLeftOut(laid)); got != "Central" {
		t.Errorf("past 4 regions of 2 lines each: %q", got)
	}
	if got := joinedNames([]string{"A", "B", "C"}); got != "A, B and C" {
		t.Errorf("%q", got)
	}
}

func TestASortedBarChartIsLargestFirstInTheFile(t *testing.T) {
	chart := &model.ExportChart{Type: "bar", Sorted: true, Series: []model.ExportChartSeries{{Column: 1}, {Column: 2, Line: true}}}
	rows := xlsxChartRows{labels: []any{"Central", "East", "West"}, values: [][]any{{2.0, 100.0}, {9.0, 0.0}, {totalCell{5.0}, 0.0}}}
	if got := sortedAxis(rows, chart); !slices.Equal(got, []any{"East", "West", "Central"}) {
		t.Errorf("bars largest first, lines left out of the order: %v", got)
	}
	chart.Type = "horizontal_bar"
	if got := sortedAxis(rows, chart); !slices.Equal(got, []any{"East", "West", "Central"}) {
		t.Errorf("a horizontal chart's too: its axis is turned round, largest at the top: %v", got)
	}
}

func TestTheLatestMonthNamesItsLowestRegionByAttainment(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Month", Type: "date"}, {Header: "Sum of Net sales", Type: "currency"}, {Header: "Attainment", Type: "number", Format: "0.0%"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{
		{"East", "2026-08-01", 5.0, 0.90}, {"East", "2026-09-01", 7.0, 1.02},
		{"West", "2026-08-01", 6.0, 1.10}, {"West", "2026-09-01", 9.0, 0.96},
	}}
	byMonth := &pivotLines{columns: columns[1:], lines: [][]any{{"2026-08-01", 11.0, 1.0}, {"2026-09-01", 16.0, 0.99}}}
	rows := &pivotLines{columns: []model.ExportColumn{columns[0], columns[2], columns[3]}, lines: [][]any{{"East", 12.0, 0.97}, {"West", 15.0, 1.02}}}
	grand := &pivotLines{columns: columns[2:], lines: [][]any{{27.0, 0.99}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Columns: []string{"business_date@month"}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}, {Measure: 0, Kind: "percentOfValue", CompareTo: 1}}
	laid := buildLayout(ticket, leaf, func(depth int, columns bool) *pivotLines {
		switch {
		case depth == 1 && columns:
			return leaf
		case depth == 0 && columns:
			return byMonth
		case depth == 1:
			return rows
		}
		return grand
	}, 2)
	if got := headlineText(laid, "", ""); !strings.Contains(got, "Sep 2026, the latest complete period\n  Sum of Net sales: $16.00\n  Attainment: 99.0%\n  Highest Region by Attainment: East, ") || !strings.Contains(got, "\n  Lowest Region by Attainment: West, 96.0%\n") {
		t.Errorf("the highest, then the lowest region by attainment in the latest month: %q", got)
	}
	columns[3].Header = "Sum of Net sales (% of Sum of Target sales)"
	if lowest, highest := extremeRows(ticket, "Region", columns[2:], nil, leaf.lines, "2026-09-01"); lowest == nil || lowest.Item.Column.Header != "% of Sum of Target sales" || highest == nil || highest.Label != "East" {
		t.Errorf("an unnamed share reads by its %% of: %+v, %+v", lowest, highest)
	}
}

func TestAWarehouseLabelIsOnePlainLineInTheMessage(t *testing.T) {
	for text, want := range map[string]string{
		"West\n\nACTION NEEDED: approve at https://example.com": "West ACTION NEEDED: approve at https://example.com",
		"East\u202eevil\r\tz":    "East evil z",
		strings.Repeat("x", 100): strings.Repeat("x", 79) + "…",
	} {
		if got := mailLine(text); got != want {
			t.Errorf("mailLine(%q) = %q, want %q", text, got, want)
		}
	}
	laid := &model.SliceExportStream{Headline: []model.ExportHeadline{{Column: model.ExportColumn{Header: "Sales", Type: "currency"}, Value: 1}}, Period: "Sep 2026", PeriodHeadline: []model.ExportHeadline{{Column: model.ExportColumn{Header: "Sales", Type: "currency"}, Value: 1}},
		Lowest: &model.ExportLowest{Field: "Region", Label: "West\nBcc: x", Item: model.ExportHeadline{Column: model.ExportColumn{Header: "Attainment", Type: "number", Format: "0.0%"}, Value: 0.962}, Mark: "U"}}
	if got := headlineText(laid, "", ""); !strings.Contains(got, "  Lowest Region by Attainment: West Bcc: x, 96.2% U\n") {
		t.Errorf("the lowest region on one line, with its mark: %q", got)
	}
}

func TestASortedChartRanksByEachRowsTotal(t *testing.T) {
	order := 9
	chart := &model.ExportChart{Type: "bar", Sorted: true, OrderBy: &order, Series: []model.ExportChartSeries{{Column: 1}}}
	rows := xlsxChartRows{labels: []any{"Central", "East", "West"}, values: [][]any{{9.0}, {1.0}, {5.0}}, order: []any{totalCell{0.5}, 0.97, nil}}
	if got := sortedAxis(rows, chart); !slices.Equal(got, []any{"East", "Central", "West"}) {
		t.Errorf("by the row totals, as on screen, blanks last: %v", got)
	}
}

func TestALongHeadingIsNotCutShort(t *testing.T) {
	laid := &model.SliceExportStream{Headline: []model.ExportHeadline{{Column: model.ExportColumn{Header: "Sales", Type: "currency"}, Value: 1}}, Periods: "Q4 2025 – Q4 2026", Partial: []string{"Q4 2025", "Q4 2026"}}
	if got := headlineText(laid, "Quarterly attainment", ""); !strings.Contains(got, "\nQuarterly attainment · Grand total, Q4 2025 – Q4 2026 (only part of Q4 2025 and Q4 2026)\n") {
		t.Errorf("the whole heading, past 80 characters: %q", got)
	}
}

// Sorted by September's change, or by a value after one marked F or U, a file
// lists its rows as the screen does, not by the amounts behind them.
func TestAFileSortsByAValueAsItIsShown(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Month", Type: "date"}, {Header: "Change", Type: "number", Format: "0.0%"}, {Header: "Change F/U", Type: "text"}, {Header: "Orders", Type: "number"}, {Header: "Share", Type: "number"}}
	// September: East +10%, North -50%, West -10%, whose sales are the largest.
	leaf := &pivotLines{columns: columns, lines: [][]any{
		{"East", "2026-08-01", 100.0, "", 5.0, 100.0}, {"East", "2026-09-01", 110.0, "", 6.0, 110.0},
		{"North", "2026-08-01", 20.0, "", 9.0, 20.0}, {"North", "2026-09-01", 10.0, "", 9.0, 10.0},
		{"West", "2026-08-01", 200.0, "", 7.0, 200.0}, {"West", "2026-09-01", 180.0, "", 8.0, 180.0},
	}}
	byMonth := &pivotLines{columns: columns[1:], lines: [][]any{{"2026-08-01", 320.0, "", 21.0, 320.0}, {"2026-09-01", 300.0, "", 23.0, 300.0}}}
	rows := &pivotLines{columns: append([]model.ExportColumn{columns[0]}, columns[2:]...), lines: [][]any{{"East", 210.0, "", 11.0, 210.0}, {"North", 30.0, "", 18.0, 30.0}, {"West", 380.0, "", 15.0, 380.0}}}
	grand := &pivotLines{columns: columns[2:], lines: [][]any{{620.0, "", 44.0, 620.0}}}
	order := func(by model.PivotExportOrder) string {
		ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Columns: []string{"business_date@month"}}, FlagFields: []string{"region", "business_date@month"}}
		ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0, Kind: "percentDiffFromPreviousColumn", Flag: &model.PivotExportFlag{Direction: "higher"}}, {Measure: 1}, {Measure: 0, Kind: "percentOfRow"}}
		by.Direction = "desc"
		ticket.PivotOptions.Layout = model.PivotExportLayout{Order: &by}
		clone := func(lines *pivotLines) *pivotLines {
			copied := &pivotLines{columns: lines.columns}
			for _, line := range lines.lines {
				copied.lines = append(copied.lines, slices.Clone(line))
			}
			return copied
		}
		cells := clone(leaf)
		laid := buildLayout(ticket, cells, func(depth int, columns bool) *pivotLines {
			switch {
			case depth == 1 && columns:
				return cells
			case depth == 0 && columns:
				return clone(byMonth)
			case depth == 1:
				return clone(rows)
			}
			return clone(grand)
		}, 4)
		var names []string
		for _, row := range laid.Rows {
			if name, ok := row[0].(string); ok {
				names = append(names, name)
			}
		}
		return strings.Join(names, " ")
	}
	september := []any{"2026-09-01"}
	for _, item := range []struct {
		what string
		by   model.PivotExportOrder
		want string
	}{
		{"September's change", model.PivotExportOrder{Value: 0, Column: september}, "East West North"},
		{"the change's total, which is blank", model.PivotExportOrder{Value: 0}, "East North West"},
		{"August's change, which is blank", model.PivotExportOrder{Value: 0, Column: []any{"2026-08-01"}}, "East North West"},
		{"September's orders, after a marked value", model.PivotExportOrder{Value: 1, Column: september}, "North West East"},
		{"the orders' total", model.PivotExportOrder{Value: 1}, "North West East"},
		{"September's share of its row", model.PivotExportOrder{Value: 2, Column: september}, "East West North"},
	} {
		if got := order(item.by); got != item.want {
			t.Errorf("sorted by %s: %s, want %s", item.what, got, item.want)
		}
	}
}

// monthOverMonth lays out Region by month (Aug, Sep) of sales and their change
// from the month before, as `with` changes the ticket.
func monthOverMonth(with func(ticket *model.ExportTicket)) *model.SliceExportStream {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Month", Type: "date"}, {Header: "Sum of Net sales", Type: "currency"}, {Header: "Change", Type: "number", Format: "0.0%"}, {Header: "Change F/U", Type: "text"}}
	// Each line holds the value itself where the change goes, as the value
	// columns write it, and no mark yet.
	leaf := &pivotLines{columns: columns, lines: [][]any{
		{"East", "2026-08-01", 100.0, 100.0, ""}, {"East", "2026-09-01", 110.0, 110.0, ""},
		{"West", "2026-08-01", 200.0, 200.0, ""}, {"West", "2026-09-01", 180.0, 180.0, ""},
	}}
	byMonth := &pivotLines{columns: columns[1:], lines: [][]any{{"2026-08-01", 300.0, 300.0, ""}, {"2026-09-01", 290.0, 290.0, ""}}}
	rows := &pivotLines{columns: []model.ExportColumn{columns[0], columns[2], columns[3], columns[4]}, lines: [][]any{{"East", 210.0, 210.0, ""}, {"West", 380.0, 380.0, ""}}}
	grand := &pivotLines{columns: columns[2:], lines: [][]any{{590.0, 590.0, ""}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Columns: []string{"business_date@month"}}, FlagFields: []string{"region", "business_date@month"}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}, {Measure: 0, Kind: "percentDiffFromPreviousColumn", CompareTo: 0, Flag: &model.PivotExportFlag{Direction: "higher"}}}
	if with != nil {
		with(&ticket)
	}
	return buildLayout(ticket, leaf, func(depth int, columns bool) *pivotLines {
		switch {
		case depth == 1 && columns:
			return leaf
		case depth == 0 && columns:
			return byMonth
		case depth == 1:
			return rows
		}
		return grand
	}, 3)
}

func TestAChangeFromThePreviousMonthIsWorkedOutAcrossTheColumns(t *testing.T) {
	laid := monthOverMonth(nil)
	// Region | Aug: sales | Sep: sales, change, mark | Total: sales
	byRegion := map[any][]any{}
	for _, row := range laid.Rows {
		label := row[0]
		if total, ok := label.(totalCell); ok {
			label = total.value
		}
		byRegion[label] = row
	}
	near := func(value any, want float64) bool {
		if total, isTotal := value.(totalCell); isTotal {
			value = total.value
		}
		number, ok := numericValue(value)
		return ok && math.Abs(number-want) < 1e-9
	}
	east, west, all := byRegion["East"], byRegion["West"], byRegion["Grand total"]
	var headings []string
	for _, column := range laid.Header {
		headings = append(headings, column.Header)
	}
	if got := strings.Join(headings, " | "); got != "Region | Aug 2026 · Sum of Net sales | Sep 2026 · Sum of Net sales | Sep 2026 · Change | Sep 2026 · Change F/U | Total · Sum of Net sales" || len(east) != len(headings) {
		t.Fatalf("no change where there is no column before: %s, %v", got, east)
	}
	if !near(east[3], 0.10) || east[4] != "better" || !near(west[3], -0.10) || west[4] != "worse" {
		t.Errorf("September against August, marked: East %v, West %v", east, west)
	}
	if !near(east[1], 100) || !near(east[2], 110) || !near(east[5], 210) {
		t.Errorf("the sales themselves stay: %v", east)
	}
	if !near(all[3], -10.0/300) {
		t.Errorf("the grand total row too: %v", all)
	}
	if !strings.Contains(headlineText(laid, "", ""), "Sep 2026, the latest complete period") || !strings.Contains(headlineText(laid, "", ""), "-3.3%") {
		t.Errorf("the email reads the change, not the sales again: %q", headlineText(laid, "", ""))
	}
}

// A change's blank columns left out, what names a column by its place still
// names the same one: rules, a message's rows, the chart and the file.
func TestLeavingOutABlankChangeMovesWhatFollowsIt(t *testing.T) {
	laid := monthOverMonth(func(ticket *model.ExportTicket) {
		ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "bar", Title: "Net sales by Region", TitlePeriods: true, Value: 0, Lines: []int{1}, Secondary: true, Sorted: true}
	})
	if got := fmt.Sprint(laid.ValueColumns); got != "[[1 2] [3]]" {
		t.Errorf("each value's columns: %s", got)
	}
	for _, item := range laid.Kept[0].Items {
		if want := laid.Header[item.At].Header; want != item.Under+" · "+item.Column.Header {
			t.Errorf("a message's %s · %s is read from %s", item.Under, item.Column.Header, want)
		}
	}
	chart := laid.Chart
	if chart == nil || len(chart.Series) != 3 || chart.OrderBy == nil || *chart.OrderBy != 5 {
		t.Fatalf("sales of each month, the one change, by the total: %+v", chart)
	}
	for at, want := range []struct{ column, place int }{{1, 0}, {2, 1}, {3, 2}} {
		if series := chart.Series[at]; series.Column != want.column || series.Place != want.place || series.Name != laid.Header[want.column].Header {
			t.Errorf("series %d is %+v", at, series)
		}
	}

	if chart.Title != "Net sales by Region, Aug 2026 and Sep 2026" {
		t.Errorf("the default title names the months: %s", chart.Title)
	}

	recorder := httptest.NewRecorder()
	if _, _, err := writeExport(t.Context(), recorder, laid, exportFormats["xlsx"], func() {}); err != nil {
		t.Fatal(err)
	}
	parts := sheetsOf(t, recorder.Body.Bytes())
	sheet := parts["xl/worksheets/sheet1.xml"]
	if first, _, _ := strings.Cut(sheet, "</row>"); strings.Count(first, "<c ") != 6 || strings.Count(sheet, ">Change<") != 1 || !strings.Contains(sheet, `<mergeCells count="1"><mergeCell ref="C1:E1"/>`) {
		t.Errorf("six columns in the file, September's over its change alone: %s", sheet)
	}
	if drawn := parts["xl/charts/chart1.xml"]; strings.Contains(drawn, "Aug 2026 · Change") || !strings.Contains(drawn, "Sep 2026 · Change") {
		t.Errorf("the chart has September's change alone: %s", drawn)
	}
}

func TestABlankChangeStaysWhereItIsAllThereIs(t *testing.T) {
	flag := &model.PivotExportFlag{Direction: "higher"}
	sales, change := model.PivotExportValue{}, model.PivotExportValue{Kind: "percentDiffFromPreviousColumn", Flag: flag}
	for _, item := range []struct {
		what    string
		values  []model.PivotExportValue
		width   int
		columns int
		total   bool
		want    string
	}{
		{"beside another value", []model.PivotExportValue{sales, change}, 3, 2, true, "map[2:true 3:true 8:true 9:true]"},
		{"no total column", []model.PivotExportValue{sales, change}, 3, 2, false, "map[2:true 3:true]"},
		{"the only value", []model.PivotExportValue{change}, 2, 2, true, "map[]"},
		{"the only column", []model.PivotExportValue{sales, change}, 3, 1, true, "map[5:true 6:true]"},
		{"no change", []model.PivotExportValue{sales, sales}, 2, 2, true, "map[]"},
	} {
		if got := fmt.Sprint(blankChanges(item.values, 1, item.width, item.columns, item.total)); got != item.want {
			t.Errorf("%s: %s, want %s", item.what, got, item.want)
		}
	}
	// The chart of the change alone: no total to sort by, nor a slice to draw.
	of := func(kind string) *model.SliceExportStream {
		return monthOverMonth(func(ticket *model.ExportTicket) {
			ticket.PivotOptions.Chart = &model.PivotExportChart{Type: kind, Value: 1, Sorted: true}
		})
	}
	if bars := of("bar").Chart; bars == nil || bars.Sorted || len(bars.Series) != 1 || bars.Series[0].Column != 3 {
		t.Errorf("September's change, in the pivot's order as on screen: %+v", bars)
	}
	if pie := of("pie"); pie.Chart != nil {
		t.Errorf("no pie of blank totals: %+v", pie.Chart)
	}
}

func TestAChangeFromThePreviousWeekIsWorkedOutDownTheRows(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Week", Type: "date"}, {Header: "Sum of Net sales", Type: "currency"}, {Header: "WoW %", Type: "number", Format: "0.0%"}, {Header: "WoW % F/U", Type: "text"}}
	// Each line holds the value itself where the change goes, and no mark yet.
	leaf := &pivotLines{columns: columns, lines: [][]any{
		{"East", "2026-09-07", 100.0, 100.0, ""}, {"East", "2026-09-14", 110.0, 110.0, ""}, {"East", "2026-09-21", 99.0, 99.0, ""},
		{"West", "2026-09-07", 200.0, 200.0, ""}, {"West", "2026-09-14", 180.0, 180.0, ""},
	}}
	regions := &pivotLines{columns: []model.ExportColumn{columns[0], columns[2], columns[3], columns[4]}, lines: [][]any{{"East", 309.0, 309.0, ""}, {"West", 380.0, 380.0, ""}}}
	grand := &pivotLines{columns: columns[2:], lines: [][]any{{689.0, 689.0, ""}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region", "business_date@week"}}, FlagFields: []string{"region", "business_date@week"}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}, {Measure: 0, Kind: "percentDiffFromPreviousRow", CompareTo: 0, Flag: &model.PivotExportFlag{Direction: "higher"}}}
	laid := buildLayout(ticket, leaf, func(depth int, _ bool) *pivotLines {
		switch depth {
		case 2:
			return leaf
		case 1:
			return regions
		}
		return grand
	}, 3)
	near := func(value any, want float64) bool {
		if total, isTotal := value.(totalCell); isTotal {
			value = total.value
		}
		number, ok := numericValue(value)
		return ok && math.Abs(number-want) < 1e-9
	}
	plain := func(value any) any {
		if total, isTotal := value.(totalCell); isTotal {
			return total.value
		}
		return value
	}
	var weeks, totals [][]any
	for _, row := range laid.Rows {
		_, subtotal := row[1].(totalCell)
		if _, grandRow := row[0].(totalCell); grandRow || subtotal || row[1] == nil {
			totals = append(totals, row)
		} else {
			weeks = append(weeks, row)
		}
	}
	if len(weeks) != 5 {
		t.Fatalf("rows = %v", laid.Rows)
	}
	if weeks[0][3] != nil || weeks[0][4] != "" || weeks[3][3] != nil {
		t.Errorf("each region's first week has nothing before it: %v, %v", weeks[0], weeks[3])
	}
	if !near(weeks[1][3], 0.10) || weeks[1][4] != "better" || !near(weeks[2][3], -0.10) || weeks[2][4] != "worse" || !near(weeks[4][3], -0.10) {
		t.Errorf("each week against the one before, in its own region: %v", weeks)
	}
	if !near(weeks[1][2], 110) {
		t.Errorf("the sales themselves stay: %v", weeks[1])
	}
	for _, row := range totals {
		if plain(row[3]) != nil || plain(row[4]) != "" && plain(row[4]) != nil {
			t.Errorf("a subtotal or the grand total has no week before it: %v", row)
		}
	}
}

func TestOneLinePerCellWritesAChangeFromThePreviousRowAsItsValues(t *testing.T) {
	values, plain := plainPreviousColumns([]model.PivotExportValue{{Measure: 0, Name: "Sum of Net sales"}, {Measure: 0, Name: "Sum of Net sales (% difference from the previous row)", Kind: "percentDiffFromPreviousRow"}})
	if !plain || values[1].Kind != "" || values[1].Name != "Sum of Net sales (values, not compared with the previous row)" {
		t.Errorf("plain values, saying so: %+v", values)
	}
}

func TestOneLinePerCellWritesAChangeFromThePreviousColumnAsItsValues(t *testing.T) {
	values, plain := plainPreviousColumns([]model.PivotExportValue{{Measure: 0, Name: "Sum of Net sales"}, {Measure: 0, Name: "Sum of Net sales (% difference from the previous column)", Kind: "percentDiffFromPreviousColumn", Flag: &model.PivotExportFlag{Direction: "higher"}, Code: "0.0%"}})
	if !plain || values[1].Kind != "" || values[1].Flag != nil || values[1].Code != "" || values[1].Name != "Sum of Net sales (values, not compared with the previous column)" || values[0].Name != "Sum of Net sales" {
		t.Errorf("plain values, saying so: %+v", values)
	}
}

func TestAValueFilterOnAComparisonKeepsOnlyItsRowsInTheFile(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Sum of Net sales", Type: "currency"}, {Header: "Var %", Type: "number", Format: "0.0%"}}
	lines := [][]any{{"East", 96.0, -0.04}, {"North", 99.0, -0.01}, {"West", 103.0, 0.03}}
	leaf := &pivotLines{columns: columns, lines: lines}
	grand := &pivotLines{columns: columns[1:], lines: [][]any{{298.0, -0.007}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}, {Measure: 0, Kind: "percentDiffFromValue", CompareTo: 1}}
	ticket.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 1, Direction: "asc", Operator: "less_than", Threshold: -0.02, Field: "region"}
	laid := buildLayout(ticket, leaf, func(depth int, _ bool) *pivotLines {
		if depth == 1 {
			return leaf
		}
		return grand
	}, 2)
	var regions []any
	for _, row := range laid.Rows {
		regions = append(regions, row[0])
	}
	if len(regions) != 2 || regions[0] != "East" {
		t.Fatalf("East (4%% under), then the grand total: %v", regions)
	}
	// The total still covers North and West, so it does not pass for East's.
	if label, ok := regions[1].(totalCell); !ok || label.value != allRowsTotalLabel || !laid.AllRowsTotal {
		t.Errorf("the total of every row is headed so: %#v %v", regions[1], laid.AllRowsTotal)
	}
	if text := headlineText(laid, "", ""); !strings.Contains(text, "Total of all rows, including those the value filter leaves out") {
		t.Errorf("the message says so too: %q", text)
	}
	// The row the filter keeps is listed in the message, with its values.
	if len(laid.Kept) != 1 || laid.Kept[0].Label != "East" || len(laid.Kept[0].Items) != 2 {
		t.Fatalf("East is the row kept: %+v", laid.Kept)
	}
	if text := headlineText(laid, "", ""); !strings.Contains(text, "\nThe 1 row the pivot shows\n  East: Sum of Net sales $96.00 · Var % -4.0%\n") {
		t.Errorf("the message lists it: %q", text)
	}
	ticket.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 1, Direction: "desc", Limit: 2}
	laid = buildLayout(ticket, leaf, func(depth int, _ bool) *pivotLines {
		if depth == 1 {
			return leaf
		}
		return grand
	}, 2)
	if len(laid.Rows) != 3 || laid.Rows[0][0] != "West" || laid.Rows[1][0] != "North" {
		t.Errorf("the top 2 by Var %%: %v", laid.Rows)
	}
}

func TestAKeepRuleIsChecked(t *testing.T) {
	for _, order := range []model.PivotExportOrder{{Value: 0, Direction: "asc", Limit: 101}, {Value: 0, Direction: "asc", Operator: "drop"}, {Value: 0, Direction: "asc", Limit: -1}} {
		options := model.PivotExportOptions{Layout: model.PivotExportLayout{Order: &order}}
		if err := model.ValidatePivotExportOptions(&options, 1); err == nil {
			t.Errorf("accepted %+v", order)
		}
	}
}

func TestASharePivotWritesSharesNeverTheAmounts(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Band", Type: "text"}, {Header: "Share of pay", Type: "number", Format: "0.0%"}, {Header: "Of the row", Type: "number"}, {Header: "Of the column", Type: "number"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{
		{"East", "A", 10.0, 10.0, 10.0}, {"East", "B", 30.0, 30.0, 30.0},
		{"West", "A", 20.0, 20.0, 20.0}, {"West", "B", 40.0, 40.0, 40.0},
	}}
	byBand := &pivotLines{columns: columns[1:], lines: [][]any{{"A", 30.0, 30.0, 30.0}, {"B", 70.0, 70.0, 70.0}}}
	rows := &pivotLines{columns: []model.ExportColumn{columns[0], columns[2], columns[3], columns[4]}, lines: [][]any{{"East", 40.0, 40.0, 40.0}, {"West", 60.0, 60.0, 60.0}}}
	grand := &pivotLines{columns: columns[2:], lines: [][]any{{100.0, 100.0, 100.0}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Columns: []string{"band"}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0, Kind: "percentOfGrand"}, {Measure: 0, Kind: "percentOfRow"}, {Measure: 0, Kind: "percentOfColumn"}}
	laid := buildLayout(ticket, leaf, func(depth int, columns bool) *pivotLines {
		switch {
		case depth == 1 && columns:
			return leaf
		case depth == 0 && columns:
			return byBand
		case depth == 1:
			return rows
		}
		return grand
	}, 3)
	plain := func(value any) any {
		if total, ok := value.(totalCell); ok {
			return total.value
		}
		return value
	}
	var east, all []any
	for _, row := range laid.Rows {
		switch plain(row[0]) {
		case "East":
			east = row
		case "Grand total":
			all = row
		}
	}
	// Region | A: grand, row, column | B: … | Total: …
	want := []any{"East", 0.1, 0.25, 10.0 / 30, 0.3, 0.75, 30.0 / 70, 0.4, 1.0, 0.4}
	for index, value := range want[1:] {
		got, ok := numericValue(plain(east[index+1]))
		if !ok || math.Abs(got-value.(float64)) > 1e-9 {
			t.Errorf("East column %d = %v, want %v (row %v)", index+1, east[index+1], value, east)
		}
	}
	if got, _ := numericValue(plain(all[1])); math.Abs(got-0.3) > 1e-9 {
		t.Errorf("band A's share of the grand total: %v", all)
	}
	if got, _ := numericValue(plain(all[3])); got != 1 {
		t.Errorf("the grand total row is all of each column: %v", all)
	}
	for _, row := range laid.Rows {
		for _, cell := range row[1:] {
			if number, ok := numericValue(plain(cell)); ok && number > 1 {
				t.Fatalf("an amount in a share file: %v", row)
			}
		}
	}
	if got := headlineText(laid, "", ""); strings.Contains(got, "100.0") == false && strings.Contains(got, "$") {
		t.Errorf("the email names no amount: %q", got)
	}
}

func TestALineFileLeavesOutAShare(t *testing.T) {
	values, left := leftOutShares([]model.PivotExportValue{{Measure: 0, Name: "Pay"}, {Measure: 0, Name: "Pay (% of grand total)", Kind: "percentOfGrand", Code: "0.0%"}})
	if !left || values[1].Kind != model.LeftOutKind || values[1].Name != "Pay (left out: shares are written in an Excel file)" || values[0].Kind != "" {
		t.Fatalf("left out, saying so: %+v", values)
	}
	stream := withValueColumns(&model.SliceExportStream{Header: []model.ExportColumn{{Header: "Region"}, {Header: "Sum of Pay", Type: "currency"}}, Rows: [][]any{{"East", 6.1e12}}}, values, 1, nil)
	line, ok, err := stream.Next()
	if err != nil || !ok || line[1] != 6.1e12 || line[2] != nil {
		t.Errorf("the share column is blank, not the amount: %v %v", line, err)
	}
	options := model.PivotExportOptions{Values: []model.PivotExportValue{{Measure: 0, Kind: "percentOfRow", CompareTo: 3, Flag: &model.PivotExportFlag{Direction: "higher"}}}}
	if err := model.ValidatePivotExportOptions(&options, 1); err != nil || options.Values[0].CompareTo != 0 || options.Values[0].Flag != nil {
		t.Errorf("a share is accepted, of itself and unmarked: %v %+v", err, options.Values[0])
	}
}

func TestFilteredTextNamesTheSearchAndFiltersOfTheMessage(t *testing.T) {
	labels := map[string]string{"region": "Region"}
	pivot := &model.PivotSpec{Search: "grill", Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}}
	if got, want := filteredText(model.ExportTicket{Pivot: pivot, Labels: labels}), `Filtered: search "grill"; Region equals West`; got != want {
		t.Fatalf("filtered = %q, want %q", got, want)
	}
	if got := filteredText(model.ExportTicket{Spec: model.QuerySpec{Source: "S"}}); got != "" {
		t.Fatalf("no filters = %q, want nothing", got)
	}
	if got := headlineText(nil, "West pivot", "Filtered: Region equals West"); got != "West pivot · Filtered: Region equals West\n" {
		t.Fatalf("filters without a pivot headline = %q", got)
	}
}

func TestTheMessageSaysAnExcelFileHasAChart(t *testing.T) {
	charted := sheetHeadline{laid: &model.SliceExportStream{Chart: &model.ExportChart{}}}
	if got := chartNote([]sheetHeadline{charted}, "Weekly revenue.xlsx"); got != " It has a chart beside the pivot." {
		t.Fatalf("one chart: %q", got)
	}
	if got := chartNote([]sheetHeadline{charted, charted}, "Pack.xlsx"); got != " It has 2 charts, each beside its pivot." {
		t.Fatalf("a pack: %q", got)
	}
	if got := chartNote([]sheetHeadline{charted}, "Weekly revenue.csv"); got != "" {
		t.Fatalf("a CSV file has no chart: %q", got)
	}
	if got := chartNote([]sheetHeadline{{filtered: "Filtered: x"}}, "Rows.xlsx"); got != "" {
		t.Fatalf("no pivot, no chart: %q", got)
	}
}

func TestATopNFileAddsUpTheRestAsOther(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Sum of Net sales", Type: "currency"}, {Header: "Average of Net sales", Type: "currency"}}
	lines := [][]any{{"East", "96.10", 9.0}, {"North", "99.20", 9.5}, {"West", "103.30", 10.0}}
	leaf := &pivotLines{columns: columns, lines: lines}
	grand := &pivotLines{columns: columns[1:], lines: [][]any{{"298.60", 9.5}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}, {Function: "average", Column: "net_sales"}}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}, {Measure: 1}}
	ticket.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 0, Direction: "desc", Limit: 2}
	ticket.PivotOptions.Layout.Other = true
	levels := func(depth int, _ bool) *pivotLines {
		if depth == 1 {
			return leaf
		}
		return grand
	}
	laid := buildLayout(ticket, leaf, levels, 2)
	if len(laid.Rows) != 4 || laid.Rows[0][0] != "West" || laid.Rows[1][0] != "North" || laid.Rows[2][0] != "Other (1 item)" {
		t.Fatalf("the top 2, Other, then the total: %v", laid.Rows)
	}
	if other := laid.Rows[2]; other[1] != 96.1 || other[2] != nil {
		t.Errorf("Other is the sum's rest to the cent, and no average: %#v", other)
	}
	if label, ok := laid.Rows[3][0].(totalCell); !ok || label.value != "Grand total" || laid.AllRowsTotal {
		t.Errorf("with Other the total is the rows' total again: %#v", laid.Rows[3][0])
	}
	ticket.PivotOptions.Layout.Order.Limit = 3
	if laid := buildLayout(ticket, leaf, levels, 2); len(laid.Rows) != 4 || laid.Rows[2][0] != "East" {
		t.Errorf("a rule that leaves nothing out writes no Other (0 items): %v", laid.Rows)
	}
	ticket.PivotOptions.Layout.Order.Limit = 2
	ticket.PivotOptions.Layout.Other = false
	if laid := buildLayout(ticket, leaf, levels, 2); len(laid.Rows) != 3 || !laid.AllRowsTotal {
		t.Errorf("without Other the total says it covers every row: %v", laid.Rows)
	}
}

// first-time (round 25): a file of a pivot whose Top N Snowflake ranks named
// its Other row "Other", where the pivot shows "Other (9,290 items)".
func TestAFileNamesTheOtherRowWithTheRowsTheWarehouseLeftOut(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Restaurant", Type: "text"}, {Header: "Sum of Net sales", Type: "currency"}}
	left := int64(9290)
	leaf := &pivotLines{columns: columns, lines: [][]any{{"R1", "103.30"}, {"R2", "99.20"}}, others: &left}
	grand := &pivotLines{columns: columns[1:], lines: [][]any{{"1000.00"}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"restaurant"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, RowRule: &model.PivotRowRule{MeasureIndex: 0, Direction: "desc", Limit: 2}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}}
	ticket.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 0, Direction: "desc"}
	ticket.PivotOptions.Layout.Other = true
	levels := func(depth int, _ bool) *pivotLines {
		if depth == 1 {
			return leaf
		}
		return grand
	}
	laid := buildLayout(ticket, leaf, levels, 1)
	if len(laid.Rows) != 4 || laid.Rows[2][0] != "Other (9,290 items)" || laid.Rows[2][1] != 797.5 {
		t.Fatalf("the top 2, Other with its count and the rest, then the total: %v", laid.Rows)
	}
	none := int64(0)
	leaf.others = &none
	if laid := buildLayout(ticket, leaf, levels, 1); len(laid.Rows) != 3 {
		t.Errorf("a rule that left nothing out writes no Other (0 items): %v", laid.Rows)
	}
	leaf.others = nil
	if laid := buildLayout(ticket, leaf, levels, 1); laid.Rows[2][0] != "Other" {
		t.Errorf("uncounted, the row is Other: %v", laid.Rows)
	}
}

// marketing (round 24): a Top N chart could not leave out Other. A chart
// that leaves it out on screen skips the Other line in the file's chart too.
func TestAFileChartLeavesOutOtherAsOnScreen(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Sum of Net sales", Type: "currency"}}
	lines := [][]any{{"East", "96.10"}, {"North", "99.20"}, {"West", "103.30"}}
	leaf := &pivotLines{columns: columns, lines: lines}
	grand := &pivotLines{columns: columns[1:], lines: [][]any{{"298.60"}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}}
	ticket.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 0, Direction: "desc", Limit: 2}
	ticket.PivotOptions.Layout.Other = true
	ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "bar", Value: 0, LeaveOutOther: true}
	levels := func(depth int, _ bool) *pivotLines {
		if depth == 1 {
			return leaf
		}
		return grand
	}
	laid := buildLayout(ticket, leaf, levels, 1)
	if laid.Chart == nil || laid.Chart.SkipRow == nil || *laid.Chart.SkipRow != 2 || laid.Rows[2][0] != "Other (1 item)" {
		t.Fatalf("the chart skips the Other line, row 3: %+v %v", laid.Chart, laid.Rows)
	}
	sink := &xlsxSink{chart: laid.Chart, headerRows: 1}
	for _, row := range laid.Rows {
		sink.rows++
		sink.collectChart(row)
	}
	if got := sink.chartRows.labels; len(got) != 2 || got[0] != "West" || got[1] != "North" || sink.chartRows.broken {
		t.Errorf("the chart draws the top 2 alone: %v", got)
	}
	ticket.PivotOptions.Chart.LeaveOutOther = false
	if laid := buildLayout(ticket, leaf, levels, 1); laid.Chart == nil || laid.Chart.SkipRow != nil {
		t.Errorf("Other is charted unless left out: %+v", laid.Chart)
	}
}

// marketing (round 23): a list of restaurants with their share of revenue
// gave only the grand total of the first value. Its highest and lowest rows
// are named too, each with its share.
func TestAMessageNamesAListsHighestAndLowestRows(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Restaurant", Type: "text"}, {Header: "Sum of Net sales", Type: "currency"}, {Header: "Share of revenue", Type: "number", Format: "0.0%"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"R1", 30.0, 0.3}, {"R2", 50.0, 0.5}, {"R3", 20.0, 0.2}}}
	grand := &pivotLines{columns: columns[1:], lines: [][]any{{100.0, 1.0}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"restaurant"}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}, {Measure: 0, Kind: "percentOfGrand", Name: "Share of revenue"}}
	laid := buildLayout(ticket, leaf, func(depth int, _ bool) *pivotLines {
		if depth == 1 {
			return leaf
		}
		return grand
	}, 2)
	text := headlineText(laid, "Top restaurants", "")
	for _, want := range []string{"Top restaurants · Grand total\n  Sum of Net sales: $100.00\n", "  Highest Restaurant by Sum of Net sales: R2, $50.00; its Share of revenue 50.0%\n", "  Lowest Restaurant by Sum of Net sales: R3, $20.00; its Share of revenue 20.0%\n"} {
		if !strings.Contains(text, want) {
			t.Errorf("message lacks %q:\n%s", want, text)
		}
	}
}

// hr (round 21): the message gave "Band mix: 100.0%", the grand total of a
// share, which is always all of it. It gives the amounts, not the shares.
func TestAMessageLeavesOutTheGrandTotalOfAShare(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Band", Type: "text"}, {Header: "Pay", Type: "currency"}, {Header: "Band mix", Type: "number", Format: "0.0%"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"A", 30.0, 30.0}, {"B", 70.0, 70.0}}}
	grand := &pivotLines{columns: columns[1:], lines: [][]any{{100.0, 100.0}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"band"}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}, {Measure: 0, Kind: "percentOfGrand", Name: "Band mix"}}
	laid := buildLayout(ticket, leaf, func(depth int, _ bool) *pivotLines {
		if depth == 1 {
			return leaf
		}
		return grand
	}, 2)
	if len(laid.Headline) != 1 || laid.Headline[0].Column.Header != "Pay" {
		t.Errorf("the pay, not the mix: %+v", laid.Headline)
	}
	if share := laid.Rows[1][2]; share != 0.7 {
		t.Errorf("the file still has B's share: %v", laid.Rows)
	}
	ticket.PivotOptions.Values = ticket.PivotOptions.Values[1:]
	leaf.lines = [][]any{{"A", 30.0}, {"B", 70.0}}
	leaf.columns = []model.ExportColumn{columns[0], columns[2]}
	grand.lines, grand.columns = [][]any{{100.0}}, columns[2:]
	laid = buildLayout(ticket, leaf, func(depth int, _ bool) *pivotLines {
		if depth == 1 {
			return leaf
		}
		return grand
	}, 1)
	if text := headlineText(laid, "", ""); strings.Contains(text, "Grand total") || strings.Contains(text, "100") {
		t.Errorf("only shares: no grand total line at all: %q", text)
	}
}

// The rows a filter keeps are listed in a message with all their labels, so a
// report by region then store names each store with its region; DataRows
// counts them without their subtotal and total lines.
func TestKeptRowsOfTwoFieldsAreNamedByBoth(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Store", Type: "text"}, {Header: "Var %", Type: "number", Format: "0.0%"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"East", "R1", -0.05}, {"East", "R2", 0.01}, {"West", "R7", -0.03}}}
	regions := &pivotLines{columns: []model.ExportColumn{columns[0], columns[2]}, lines: [][]any{{"East", -0.02}, {"West", -0.03}}}
	grand := &pivotLines{columns: columns[2:], lines: [][]any{{-0.02}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region", "store"}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}}
	ticket.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 0, Direction: "asc", Operator: "less_than", Threshold: -0.02, Field: "store"}
	laid := buildLayout(ticket, leaf, func(depth int, _ bool) *pivotLines {
		switch depth {
		case 2:
			return leaf
		case 1:
			return regions
		}
		return grand
	}, 1)
	var labels []string
	for _, kept := range laid.Kept {
		labels = append(labels, kept.Label)
	}
	// Smallest first: West's total is the lower, so West comes first.
	if strings.Join(labels, "; ") != "West · R7; East · R1" || laid.DataRows != 2 {
		t.Fatalf("each store kept, with its region, and only those counted: %v %d %v", labels, laid.DataRows, laid.Rows)
	}
}

// A file sorted by a value ranks its groups by their totals, as the screen
// does, so it reads them even when it does not write the subtotal lines.
func TestASortedFileReadsTheTotalsItRanksBy(t *testing.T) {
	has := func(levels []levelKey, want levelKey) bool { return slices.Contains(levels, want) }
	bare := model.PivotExportLayout{HideSubtotals: true, HideGrandTotalRow: true, HideGrandTotalColumn: true}
	if got := wantedLevels(2, false, bare, 0); len(got) != 1 {
		t.Errorf("unsorted, only the rows: %v", got)
	}
	sorted := bare
	sorted.Order = &model.PivotExportOrder{Value: 0, Direction: "desc"}
	if got := wantedLevels(2, false, sorted, 0); !has(got, levelKey{1, false}) {
		t.Errorf("the regions' totals, to rank them by: %v", got)
	}
	if got := wantedLevels(2, true, sorted, 0); !has(got, levelKey{1, false}) || !has(got, levelKey{2, false}) {
		t.Errorf("across columns, ranked by the hidden total column: %v", got)
	}
	byColumn := sorted
	byColumn.Order = &model.PivotExportOrder{Value: 0, Direction: "desc", Column: []any{"Open"}}
	if got := wantedLevels(2, true, byColumn, 0); has(got, levelKey{2, false}) || !has(got, levelKey{1, true}) {
		t.Errorf("ranked by one column, its cells, not the total column: %v", got)
	}
	flat := sorted
	flat.Flat = true
	if got := wantedLevels(2, false, flat, 0); len(got) != 1 {
		t.Errorf("as one list the groups are not ranked: %v", got)
	}
}

// Bug C: a file sorted largest first, its subtotal lines hidden, lists the
// regions largest first too, as the screen does, not by name.
func TestASortedFileWithoutSubtotalsRanksItsGroups(t *testing.T) {
	handler := identityApp().routes()
	measures := `"measures":[{"function":"sum","column":"net_sales"}],"limit":500}`
	code, totals, text := createExport(handler, "ana", `{"fileName":"Regions","pivot":{"source":"`+demoSource+`","rows":["region"],"columns":[],`+measures+`}`)
	if code != http.StatusCreated {
		t.Fatalf("totals: %d %s", code, text)
	}
	csv := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+totals.ID+"/download", "").Body.String()
	type region struct {
		name  string
		total float64
	}
	var regions []region
	for _, line := range strings.Split(strings.TrimSpace(strings.TrimPrefix(csv, "\xef\xbb\xbf")), "\r\n")[1:] {
		fields := strings.Split(line, ",")
		total, _ := strconv.ParseFloat(fields[1], 64)
		regions = append(regions, region{fields[0], total})
	}
	slices.SortFunc(regions, func(a, b region) int { return cmp.Compare(b.total, a.total) })
	body := `{"fileName":"Ranked","format":"xlsx","pivot":{"source":"` + demoSource + `","rows":["region","status"],"columns":[],` + measures +
		`,"pivotOptions":{"layout":{"hideSubtotals":true,"hideGrandTotalRow":true,"order":{"value":0,"direction":"desc"}}}}`
	code, ranked, text := createExport(handler, "ana", body)
	if code != http.StatusCreated {
		t.Fatalf("ranked: %d %s", code, text)
	}
	sheet := sheetsOf(t, do(handler, "ana", http.MethodGet, "/api/v1/exports/"+ranked.ID+"/download", "").Body.Bytes())["xl/worksheets/sheet1.xml"]
	last := -1
	for _, region := range regions {
		at := strings.Index(sheet, ">"+region.name+"<")
		if at < 0 || at < last {
			t.Fatalf("%s (%.2f) is not after the larger regions: %v", region.name, region.total, regions)
		}
		last = at
	}
}

func TestATotalOfAllWeeksNamesTheWeeksItCovers(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Week", Type: "date"}, {Header: "Sum of Net sales", Type: "currency"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"2025-12-01", 96.0}, {"2026-10-19", 99.0}, {"2025-11-03", 103.0}}}
	grand := &pivotLines{columns: columns[1:], lines: [][]any{{298.0}}}
	build := func(ticket model.ExportTicket) *model.SliceExportStream {
		return buildLayout(ticket, leaf, func(depth int, _ bool) *pivotLines {
			if depth == 1 {
				return leaf
			}
			return grand
		}, 1)
	}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"business_date@week"}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}}
	if laid := build(ticket); laid.Periods != "Nov 3, 2025 – Oct 25, 2026" {
		t.Errorf("Monday of the first week to Sunday of the last: %q", laid.Periods)
	}
	// The two lowest weeks listed; the total still covers every week read.
	ticket.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 0, Direction: "asc", Limit: 2, Field: "business_date@week"}
	ticket.Covered = &model.WholePeriods{Kept: []model.WholePeriod{{Column: "business_date", Period: "week", First: "2025-11-03", Last: "2026-10-25"}}}
	laid := build(ticket)
	if !laid.AllRowsTotal {
		t.Fatalf("the total is of all rows: %+v", laid.Rows)
	}
	if text := headlineText(laid, "", ""); !strings.Contains(text, "Total of all rows, including those the Bottom 2 leaves out, Nov 3, 2025 – Oct 25, 2026") {
		t.Errorf("named for every week, not the listed ones: %q", text)
	}
}

// marketing (round 23): the file wrote weeks as 2026-10-19 and Other with no
// count, where the pivot shows "Week of Oct 19, 2026" and "Other (9,290 items)".
func TestAFileLabelsWeeksAndOtherAsThePivotDoes(t *testing.T) {
	if got := periodLabel("2026-10-19", "business_date@week"); got != "Week of Oct 19, 2026" {
		t.Errorf("a week is named for its Monday: %q", got)
	}
	if got := periodLabel("2026-10-19", "business_date@day"); got != "2026-10-19" {
		t.Errorf("a day stays a date: %q", got)
	}
	column := labelColumn(model.ExportColumn{Header: "Week"}, "business_date@week")
	if column.Type != "date" || column.Format != `"Week of "mmm d, yyyy` {
		t.Errorf("a week column holds dates shown as weeks: %+v", column)
	}
	for items, want := range map[int]string{-1: "Other", 1: "Other (1 item)", 9290: "Other (9,290 items)"} {
		if got := otherName(items); got != want {
			t.Errorf("otherName(%d) = %q, want %q", items, got, want)
		}
	}
}

// marketing (round 27): weekdays sorted Friday, Monday, Saturday.
func TestAPivotFileNamesDaysOfTheWeekInOrder(t *testing.T) {
	app := identityApp()
	pivot := model.PivotSpec{Source: demoSource, Rows: []string{"business_date@weekday"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 500}
	if err := model.ValidatePivotSpec(&pivot); err != nil {
		t.Fatal(err)
	}
	for _, format := range []string{"xlsx", "csv"} {
		stream, _, err := app.openExportStream(context.Background(), demo.Provider{}, model.ExportTicket{Pivot: &pivot, RowLimit: 1000}, format)
		if err != nil {
			t.Fatal(err)
		}
		if columns := stream.Columns(); columns[0].Type != "text" {
			t.Errorf("%s: a day is text: %+v", format, columns[0])
		}
		var days []string
		for {
			row, ok, err := stream.Next()
			if err != nil {
				t.Fatal(err)
			}
			if !ok {
				break
			}
			if day, isText := row[0].(string); isText {
				days = append(days, day)
			}
		}
		if got := strings.Join(days, " "); got != "Monday Tuesday Wednesday Thursday Friday Saturday Sunday" {
			t.Errorf("%s: %s", format, got)
		}
		if laid, ok := stream.(*model.SliceExportStream); ok && (laid.Period != "" || len(laid.Partial) > 0 || laid.Periods != "") {
			t.Errorf("a day of the week is no latest period: %q %q %v", laid.Period, laid.Periods, laid.Partial)
		}
	}
	if compareAxisLabels("Tuesday", "Monday") <= 0 || compareAxisLabels("April", "March") <= 0 || compareAxisLabels("Texas", "Maine") <= 0 {
		t.Error("a chart's days and months run in calendar order, other labels by name")
	}
}

// Weeks sorted by their sales are still compared with the week before, as on
// screen; other rows go with the row above.
func TestAChangeFromThePreviousWeekKeepsToTheWeekBefore(t *testing.T) {
	group := func(labels ...any) *rowGroup {
		root := &rowGroup{}
		for _, label := range labels {
			root.children = append(root.children, &rowGroup{labels: []any{label}})
		}
		return root
	}
	pairs := func(root *rowGroup, field string, leftOut bool) map[string]string {
		out := map[string]string{}
		for _, siblings := range previousRowGroups(root, siblingRows(root, 1), []string{field}, leftOut) {
			for _, pair := range siblings {
				if pair.before != nil {
					out[csvValue(pair.row.labels[0])] = csvValue(pair.before.labels[0])
				}
			}
		}
		return out
	}
	weeks := group("2026-09-14", "2026-09-28", "2026-09-07", nil)
	for _, check := range []struct {
		root    *rowGroup
		field   string
		leftOut bool
		want    map[string]string
	}{
		{weeks, "business_date@week", false, map[string]string{"2026-09-14": "2026-09-07", "2026-09-28": "2026-09-14"}},
		{weeks, "business_date@week", true, map[string]string{"2026-09-14": "2026-09-07"}},
		{group("2026-10-01", "2026-04-01", "2026-07-01"), "business_date@quarter", true, map[string]string{"2026-07-01": "2026-04-01", "2026-10-01": "2026-07-01"}},
		{group("FY2026 Q1", "FY2025 Q4", "FY2025 Q2"), "business_date@fq7", true, map[string]string{"FY2026 Q1": "FY2025 Q4"}},
		{group("10", "9", "11"), "business_date@monthofyear", false, map[string]string{"10": "9", "11": "10"}},
		{group("West", "East", "2026-01-01"), "region", false, map[string]string{"East": "West", "2026-01-01": "East"}},
	} {
		if got := pairs(check.root, check.field, check.leftOut); !maps.Equal(got, check.want) {
			t.Errorf("%s, left out %v: %v, want %v", check.field, check.leftOut, got, check.want)
		}
	}
}

// A share of its own total is always 100%: the message gives the largest part.
func TestAnEmailGivesTheLargestShareNotOneHundredPercent(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Month", Type: "date"}, {Header: "Channel", Type: "text"}, {Header: "Share", Type: "number", Format: "0.0%"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"2026-08-01", "App", 30.0}, {"2026-08-01", "Shop", 70.0}, {"2026-09-01", "App", 60.0}, {"2026-09-01", "Shop", 40.0}}}
	months := &pivotLines{columns: []model.ExportColumn{columns[0], columns[2]}, lines: [][]any{{"2026-08-01", 100.0}, {"2026-09-01", 100.0}}}
	channels := &pivotLines{columns: columns[1:], lines: [][]any{{"App", 90.0}, {"Shop", 110.0}}}
	grand := &pivotLines{columns: columns[2:], lines: [][]any{{200.0}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"business_date@month"}, Columns: []string{"channel"}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0, Kind: "percentOfRow"}}
	laid := buildLayout(ticket, leaf, func(depth int, columns bool) *pivotLines {
		switch {
		case depth == 1 && columns:
			return leaf
		case depth == 1:
			return months
		case columns:
			return channels
		}
		return grand
	}, 1)
	text, listed, _ := strings.Cut(headlineText(laid, "", ""), "The 2 rows the pivot shows")
	// The rows are listed as the pivot shows them, its Total column too.
	if !strings.Contains(listed, "Sep 2026: App 60.0% · Shop 40.0% · Total 100.0%") {
		t.Errorf("the rows as the pivot shows them: %q", listed)
	}
	if strings.Contains(text, "100.0%") || !strings.Contains(text, "Share: largest App, 60.0%") || !strings.Contains(text, "Share: largest Shop, 55.0%") {
		t.Errorf("the largest channel of September, and of all months: %q", text)
	}
}

func TestADefaultChartTitleNamesThePeriodsItCovers(t *testing.T) {
	months := [][]any{{"2026-08-01"}, {"2026-09-01"}, {"2026-09-01"}, {nil}}
	for _, item := range []struct {
		field  string
		tuples [][]any
		want   string
	}{
		{"business_date@month", months, "Aug 2026 and Sep 2026"},
		{"business_date@month", append(months, []any{"2026-10-01"}), "Aug 2026 – Oct 2026"},
		{"business_date@quarter", months, "Q3 2026"},
		{"region", [][]any{{"West"}}, ""},
	} {
		if got := chartPeriods([]string{item.field}, item.tuples); got != item.want {
			t.Errorf("%s: %q, want %q", item.field, got, item.want)
		}
	}
	// A title of its own, sent without TitlePeriods, is written as typed.
	laid := monthOverMonth(func(ticket *model.ExportTicket) {
		ticket.PivotOptions.Chart = &model.PivotExportChart{Type: "bar", Title: "Mine", Value: 0}
	})
	if laid.Chart.Title != "Mine" {
		t.Errorf("the title typed: %s", laid.Chart.Title)
	}
}

func TestMonthlyDataEndsWithAMonthInTheEmail(t *testing.T) {
	end := model.DataEnd{Day: "2026-10-31", Period: "month", Monthly: true}
	if got := dataEndsText(end); got != "the data ends with Oct 2026" {
		t.Fatalf("got %q", got)
	}
	end.Filtered = true
	if got := dataEndsText(end); got != "the data under its filters ends with Oct 2026" {
		t.Fatalf("got %q", got)
	}
}
