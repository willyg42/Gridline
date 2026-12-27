package server

import (
	"context"
	"math"
	"slices"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// othersApp remembers the totals these tests read again and again.
var othersApp = identityApp()

// othersLaidOut lays a demo pivot out as a workbook's sheet has it.
func othersLaidOut(t *testing.T, spec model.PivotSpec, options model.PivotExportOptions) *model.SliceExportStream {
	t.Helper()
	spec.Source, spec.Limit = demoSource, 50000
	spec.Filters = []model.Filter{{Column: "region", Operator: "in_list", Values: []string{"West", "Central"}}}
	if err := model.ValidatePivotSpec(&spec); err != nil {
		t.Fatal(err)
	}
	stream, _, err := othersApp.openExportStream(context.Background(), demo.Provider{}, model.ExportTicket{Pivot: &spec, RowLimit: 1000000, PivotOptions: options}, "xlsx")
	if err != nil {
		t.Fatal(err)
	}
	laid, ok := stream.(*model.SliceExportStream)
	if !ok {
		t.Fatalf("not laid out: %T", stream)
	}
	return laid
}

// labelOf is a line's label, whether or not it is a total's.
func labelOf(value any) any {
	if total, ok := value.(totalCell); ok {
		return total.value
	}
	return value
}

func isOtherLine(row []any, at int) bool {
	text, ok := row[at].(string)
	return ok && strings.HasPrefix(text, "Other (")
}

func closeTo(left, right float64) bool {
	return math.Abs(left-right) <= 1e-6*math.Max(1, math.Abs(right))
}

// scale (round 32): "Show the rest as Other" was not offered for a Top 10
// inside each region. Each region has its own Other line, which with the rows
// kept makes the region's whole total, in every column.
func TestEachGroupOfATopNHasItsOtherLine(t *testing.T) {
	measures := []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}, {Function: "average", Column: "net_sales"}, {Function: "count"}}
	for name, columns := range map[string][]string{"rows only": nil, "across months": {"business_date@month"}} {
		whole := othersLaidOut(t, model.PivotSpec{Rows: []string{"region"}, Columns: columns, Measures: measures}, model.PivotExportOptions{})
		totals := map[any][]any{}
		for _, row := range whole.Rows {
			totals[row[0]] = row[1:]
		}
		every := othersLaidOut(t, model.PivotSpec{Rows: []string{"region", "restaurant"}, Measures: measures}, model.PivotExportOptions{Layout: model.PivotExportLayout{HideSubtotals: true}})
		members := map[any]int{}
		for _, at := range every.Leaves {
			members[labelOf(every.Rows[at][0])]++
		}
		for _, layout := range []model.PivotExportLayout{{}, {SubtotalsAt: "bottom"}, {HideSubtotals: true}, {HideSubtotals: true, Flat: true}, {HideGrandTotalColumn: true, HideGrandTotalRow: true}} {
			if columns != nil && layout.SubtotalsAt == "" && !layout.HideGrandTotalColumn {
				continue
			}
			spec := model.PivotSpec{Rows: []string{"region", "restaurant"}, Columns: columns, Measures: measures, RowRule: &model.PivotRowRule{Direction: "desc", Limit: 3, Field: "restaurant", Other: true}}
			laid := othersLaidOut(t, spec, model.PivotExportOptions{Layout: layout})
			sums := map[any][]float64{}
			others := 0
			for at, row := range laid.Rows {
				if row[0] == (totalCell{"Grand total"}) {
					continue
				}
				if label, total := row[1].(totalCell); total {
					if label.value != "Total" {
						t.Errorf("%s %+v: a whole region is headed %v", name, layout, label.value)
					}
					for column := 2; column < len(row); column++ {
						got, gotOK := cellNumber(row, column)
						want, wantOK := cellNumber(totals[labelOf(row[0])], column-2)
						if gotOK != wantOK || !closeTo(got, want) {
							t.Errorf("%s %+v: %v column %d is %v, the region's is %v", name, layout, row[0], column, got, want)
						}
					}
					continue
				}
				if sums[row[0]] == nil {
					sums[row[0]] = make([]float64, len(row))
				}
				for column := 2; column < len(row); column++ {
					value, _ := cellNumber(row, column)
					sums[row[0]][column] += value
				}
				if !isOtherLine(row, 1) {
					continue
				}
				others++
				if want := otherName(members[row[0]] - 3); row[1] != want {
					t.Errorf("%s: %v is named %v, want %v", name, row[0], row[1], want)
				}
				if slices.Contains(laid.Leaves, at) {
					t.Errorf("%s: Other is not a row of data", name)
				}
				for column := 3; column < len(row); column += 3 {
					if row[column] != nil {
						t.Errorf("%s: an average has no rest: %v", name, row[column])
					}
				}
				if layout.Flat && at < len(laid.Leaves) {
					t.Errorf("%s: as one list the Other lines come last, not at %d", name, at)
				}
			}
			if others != len(members) || laid.OtherLines != others || laid.DataRows != int64(3*len(members)) {
				t.Fatalf("%s %+v: %d Other lines (%d counted) over %d rows of %d regions", name, layout, others, laid.OtherLines, laid.DataRows, len(members))
			}
			for region, sum := range sums {
				for column := 2; column < len(sum); column++ {
					if (column-3)%3 == 0 {
						continue
					}
					if want, ok := cellNumber(totals[region], column-2); ok && !closeTo(sum[column], want) {
						t.Errorf("%s %+v: %v column %d adds up to %v, the region has %v", name, layout, region, column, sum[column], want)
					}
				}
			}
		}
	}
}

// A field ranked in the middle: Other closes each region, after its
// restaurants and what is below them, and has no rows of its own below.
func TestAMiddleFieldsOtherLineClosesItsGroup(t *testing.T) {
	measures := []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}
	laid := othersLaidOut(t, model.PivotSpec{Rows: []string{"region", "restaurant", "status"}, Measures: measures, RowRule: &model.PivotRowRule{Direction: "desc", Limit: 2, Field: "restaurant", Other: true}}, model.PivotExportOptions{})
	var region, parts float64
	checked := 0
	for _, row := range laid.Rows {
		value, _ := cellNumber(row, 3)
		regionTotal, restaurantTotal := row[1] == any(totalCell{"Total"}), row[2] == any(totalCell{"Total"})
		switch {
		case row[0] == (totalCell{"Grand total"}):
		case regionTotal:
			region, parts = value, 0
		case restaurantTotal:
			parts += value
		case isOtherLine(row, 1):
			if row[2] != nil || !closeTo(parts+value, region) {
				t.Errorf("%v: %v and Other %v make %v", row, parts, value, region)
			}
			checked++
		}
	}
	if checked < 2 {
		t.Fatalf("%d regions checked", checked)
	}
}

// Other's share of a total and its change from the column before are worked
// out from its amounts; a share of its parent, or a rank, is left blank.
func TestAnOtherLineShownAsAShareOrAChange(t *testing.T) {
	sum := []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}
	spec := func() model.PivotSpec {
		return model.PivotSpec{Rows: []string{"region", "restaurant"}, Columns: []string{"business_date@quarter"}, Measures: sum, RowRule: &model.PivotRowRule{Direction: "desc", Limit: 3, Field: "restaurant", Other: true}}
	}
	amounts := othersLaidOut(t, spec(), model.PivotExportOptions{Values: []model.PivotExportValue{{Measure: 0}}})
	grand := amounts.Rows[len(amounts.Rows)-1]
	last := len(grand) - 1
	number := func(row []any, column int) float64 {
		value, ok := cellNumber(row, column)
		if !ok {
			t.Fatalf("no number at %d of %v", column, row)
		}
		return value
	}
	for kind, want := range map[string]func(row []any, column int) float64{
		"percentOfGrand":  func(row []any, column int) float64 { return number(row, column) / number(grand, last) },
		"percentOfColumn": func(row []any, column int) float64 { return number(row, column) / number(grand, column) },
		"percentOfRow":    func(row []any, column int) float64 { return number(row, column) / number(row, last) },
		"diffFromPreviousColumn": func(row []any, column int) float64 {
			return number(row, column) - number(row, column-1)
		},
	} {
		shown := othersLaidOut(t, spec(), model.PivotExportOptions{Values: []model.PivotExportValue{{Measure: 0, Kind: kind}}})
		checked := 0
		for at, row := range amounts.Rows {
			if !isOtherLine(row, 1) {
				continue
			}
			for column := 3; column < last; column++ {
				if got := number(shown.Rows[at], column); !closeTo(got, want(row, column)) {
					t.Errorf("%s: %v column %d is %v, want %v", kind, row[0], column, got, want(row, column))
				}
				checked++
			}
		}
		if checked == 0 {
			t.Errorf("%s: nothing checked", kind)
		}
	}
}

// A chart of a line for each region draws its periods, not the region's Other.
func TestAGroupedChartLeavesOutTheGroupsOther(t *testing.T) {
	options := model.PivotExportOptions{Values: []model.PivotExportValue{{Measure: 0}}, Chart: &model.PivotExportChart{Type: "line"}}
	laid := othersLaidOut(t, model.PivotSpec{Rows: []string{"region", "business_date@month"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, RowRule: &model.PivotRowRule{Direction: "desc", Limit: 3, Field: "business_date@month", Other: true}}, options)
	if laid.OtherLines == 0 || laid.Chart == nil || !laid.Chart.Grouped {
		t.Fatalf("%d Other lines, chart %+v", laid.OtherLines, laid.Chart)
	}
	sink := &xlsxSink{chart: laid.Chart, headerRows: 1}
	for _, row := range laid.Rows {
		sink.rows++
		sink.collectChart(row)
	}
	if sink.chartRows.broken || len(sink.chartRows.blocks) == 0 {
		t.Fatalf("not drawn: %+v", sink.chartRows)
	}
	for _, block := range sink.chartRows.blocks {
		if len(block.labels) != 3 {
			t.Errorf("%v draws %v", block.name, block.labels)
		}
	}
}

// A message lists each group's Other where it is, and counts them apart from
// the rows and the total lines.
func TestAMessageListsEachGroupsOther(t *testing.T) {
	laid := othersLaidOut(t, model.PivotSpec{Rows: []string{"region", "restaurant"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}},
		RowRule: &model.PivotRowRule{Direction: "desc", Limit: 1, Field: "restaurant", Other: true}}, model.PivotExportOptions{Values: []model.PivotExportValue{{Measure: 0}}})
	text, _ := headlineParts(laid, "", "", nil)
	if !strings.Contains(text, "The 2 rows the pivot shows and the Other lines\n") || strings.Count(text, " · Other (") != 2 {
		t.Errorf("each region's Other is listed: %s", text)
	}
	summary := runSummary(scheduleRun{Outcome: "Written", Rows: int64(len(laid.Rows)), Headlines: []sheetHeadline{{laid: laid}}}, "S", "Demo")
	if !strings.Contains(summary, "2 rows, 2 Other lines and 3 total lines from S") {
		t.Errorf("and counted: %s", summary)
	}
}

// A status only the restaurants left out have is a column of the file all the
// same: its amounts are in Other and in the totals.
func TestAColumnOnlyOtherHasIsWritten(t *testing.T) {
	text := func(name string) model.ExportColumn { return model.ExportColumn{Header: name, Type: "text"} }
	sales := model.ExportColumn{Header: "Sum of Net sales", Type: "currency"}
	levels := map[levelKey]*pivotLines{
		{2, true}: {columns: []model.ExportColumn{text("Region"), text("Restaurant"), text("Status"), sales}, lines: [][]any{{"West", "R1", "Open", "60.10"}},
			groupOthers: []model.PivotGroupOther{{Group: []any{"West"}, Count: 2}}},
		{2, false}: {columns: []model.ExportColumn{text("Region"), text("Restaurant"), sales}, lines: [][]any{{"West", "R1", "60.10"}}},
		{1, true}:  {columns: []model.ExportColumn{text("Region"), text("Status"), sales}, lines: [][]any{{"West", "Open", "70.30"}, {"West", "Closed", "9.50"}}},
		{1, false}: {columns: []model.ExportColumn{text("Region"), sales}, lines: [][]any{{"West", "79.80"}}},
		{0, true}:  {columns: []model.ExportColumn{text("Status"), sales}, lines: [][]any{{"Open", "70.30"}, {"Closed", "9.50"}}},
		{0, false}: {columns: []model.ExportColumn{sales}, lines: [][]any{{"79.80"}}},
	}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region", "restaurant"}, Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}},
		RowRule: &model.PivotRowRule{Direction: "desc", Limit: 1, Field: "restaurant", Other: true}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0}}
	laid := buildLayout(ticket, levels[levelKey{2, true}], func(depth int, columns bool) *pivotLines { return levels[levelKey{depth, columns}] }, 1)
	if len(laid.Header) != 5 || laid.Header[2].Header != "Closed" || len(laid.Rows) != 4 {
		t.Fatalf("region, restaurant, the two statuses and the total: %+v %v", laid.Header, laid.Rows)
	}
	other := laid.Rows[2]
	if other[1] != "Other (2 items)" || other[2] != 9.5 || other[3] != 10.2 || labelOf(other[4]) != 19.7 {
		t.Errorf("Other holds the rest of each, to the cent: %v", other)
	}
}
