package server

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

type shareCell struct {
	Region, Status, Year, Quarter string
	Amount, Count                 float64
}

func (cell shareCell) label(field string) string {
	return map[string]string{"region": cell.Region, "status": cell.Status, "year": cell.Year, "quarter": cell.Quarter}[field]
}

// shareLines are the cells by fields, with their sum and average twice.
func shareLinesOf(cells []shareCell, fields []string) *pivotLines {
	out := &pivotLines{}
	for _, field := range fields {
		out.columns = append(out.columns, model.ExportColumn{Header: field, Type: "text"})
	}
	for _, name := range []string{"a", "b", "c", "d"} {
		out.columns = append(out.columns, model.ExportColumn{Header: name, Type: "number"})
	}
	type sums struct{ amount, count float64 }
	var order [][]any
	found := map[string]*sums{}
	for _, cell := range cells {
		var labels []any
		for _, field := range fields {
			labels = append(labels, cell.label(field))
		}
		key := labelKey(labels)
		if found[key] == nil {
			found[key] = &sums{}
			order = append(order, labels)
		}
		found[key].amount += cell.Amount
		found[key].count += cell.Count
	}
	for _, labels := range order {
		at := found[labelKey(labels)]
		out.lines = append(out.lines, append(slices.Clone(labels), at.amount, at.amount/at.count, at.amount, at.amount/at.count))
	}
	return out
}

// The file's shares of a parent are those of the pivot on screen, whatever a
// Top N leaves out: web/app/pivot-parents.test.js reads the same numbers.
func TestSharesOfAParentAreThoseOnScreen(t *testing.T) {
	var fixture struct {
		Cells []shareCell
		Cases []struct {
			Kept  [][]string
			Shown []struct {
				Row, Column []string
				Values      map[string]float64
			}
		}
	}
	data, err := os.ReadFile("testdata/parent_shares.json")
	if err == nil {
		err = json.Unmarshal(data, &fixture)
	}
	if err != nil || len(fixture.Cases) != 2 {
		t.Fatal(err)
	}
	rows, columns := []string{"region", "status"}, []string{"year", "quarter"}
	names := []string{"sum of parent row", "average of parent row", "sum of parent column", "average of parent column"}
	for _, each := range fixture.Cases {
		shown := fixture.Cells
		if each.Kept != nil {
			shown = slices.DeleteFunc(slices.Clone(shown), func(cell shareCell) bool {
				return !slices.ContainsFunc(each.Kept, func(row []string) bool { return row[0] == cell.Region && row[1] == cell.Status })
			})
		}
		level := func(depth int, across bool) *pivotLines {
			fields := slices.Clone(rows[:depth])
			if across {
				fields = append(fields, columns...)
			}
			if depth == 0 {
				return shareLinesOf(fixture.Cells, fields)
			}
			return shareLinesOf(shown, fields)
		}
		parents := &shareTotals{columnFields: 2, groups: map[cellsKey][]any{}, columnGroups: map[cellsKey][]any{}}
		for _, line := range shareLinesOf(shown, []string{"region", "year", "quarter"}).lines {
			parents.groups[cellsKey{labelKey(line[:1]), labelKey(line[1:3])}] = line[3:]
		}
		for _, line := range shareLinesOf(shown, []string{"region"}).lines {
			parents.groups[cellsKey{labelKey(line[:1]), ""}] = line[1:]
		}
		for depth := range 3 {
			for _, line := range shareLinesOf(shown, append(slices.Clone(rows[:depth]), "year")).lines {
				parents.columnGroups[cellsKey{labelKey(line[:depth]), labelKey(line[depth : depth+1])}] = line[depth+1:]
			}
		}
		ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: rows, Columns: columns, Measures: []model.AggregateMeasure{{Function: "sum", Column: "amount"}, {Function: "average", Column: "amount"}}}}
		ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0, Kind: "percentOfParentRow"}, {Measure: 1, Kind: "percentOfParentRow"}, {Measure: 0, Kind: "percentOfParentColumn"}, {Measure: 1, Kind: "percentOfParentColumn"}}
		if each.Kept != nil {
			ticket.Pivot.RowRule = &model.PivotRowRule{Direction: "desc", Limit: 1, Field: "status"}
		}
		laid := buildLayout(ticket, level(2, true), level, 4, parents)
		tuples := []string{"2025 Q1", "2025 Q2", "2026 Q1", "2026 Q2", ""}
		checked := 0
		for _, want := range each.Shown {
			for _, row := range laid.Rows {
				second := labelOf(row[1])
				if labelOf(row[0]) != want.Row[0] || (len(want.Row) == 1) != strings.HasPrefix(fmt.Sprint(second), "Total") || (len(want.Row) == 2 && second != want.Row[1]) {
					continue
				}
				at := 2 + 4*slices.Index(tuples, strings.Join(want.Column, " "))
				for index, name := range names {
					value, listed := want.Values[name]
					if !listed {
						continue
					}
					if got, ok := cellNumber(row, at+index); !ok || !closeTo(got, value) {
						t.Errorf("kept %v: %v %v %s is %v, want %v", each.Kept, want.Row, want.Column, name, row[at+index], value)
					}
					checked++
				}
			}
		}
		if checked < 40 {
			t.Errorf("kept %v: only %d values checked", each.Kept, checked)
		}
	}
}

// Read from the warehouse: every share is its amount over that of the group
// above, with each group's Other, a hidden grand total, or neither.
func TestParentSharesOfADemoPivot(t *testing.T) {
	sum := []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}
	values := func(kind string) []model.PivotExportValue { return []model.PivotExportValue{{Measure: 0, Kind: kind}} }
	top := &model.PivotRowRule{Direction: "desc", Limit: 2, Field: "restaurant", Other: true}
	cut := &model.PivotRowRule{Direction: "desc", Limit: 2, Field: "restaurant"}
	for name, rule := range map[string]*model.PivotRowRule{"every row": nil, "with Other": top, "without": cut} {
		for _, hidden := range []bool{false, true} {
			spec := func() model.PivotSpec {
				return model.PivotSpec{Rows: []string{"region", "restaurant"}, Columns: []string{"business_date@year", "business_date@quarter"}, Measures: sum, RowRule: rule}
			}
			whole := othersLaidOut(t, model.PivotSpec{Rows: []string{"region"}, Columns: spec().Columns, Measures: sum}, model.PivotExportOptions{Values: values("")})
			amounts := othersLaidOut(t, spec(), model.PivotExportOptions{Values: values("")})
			options := model.PivotExportOptions{Values: values("percentOfParentRow")}
			options.Layout.HideGrandTotalRow = hidden
			shares := othersLaidOut(t, spec(), options)
			options.Values = values("percentOfParentColumn")
			across := othersLaidOut(t, spec(), options)
			regions := map[any][]any{}
			for _, row := range whole.Rows {
				regions[labelOf(row[0])] = row
			}
			// A restaurant's parent is its region's subtotal as written: of the
			// rows shown where a Top N leaves restaurants out.
			subtotals := map[any][]any{}
			region := any(nil)
			for _, row := range amounts.Rows {
				if row[0] != nil && row[0] != "" {
					region = labelOf(row[0])
				}
				if strings.HasPrefix(fmt.Sprint(labelOf(row[1])), "Total") {
					subtotals[region] = row
				}
			}
			checked := 0
			region = nil
			for at, row := range shares.Rows {
				if labelOf(row[0]) == "Grand total" {
					continue
				}
				if row[0] != nil && row[0] != "" {
					region = labelOf(row[0])
				}
				parent, offset := regions[region], 1
				if rule == cut {
					parent, offset = subtotals[region], 0
				}
				if strings.HasPrefix(fmt.Sprint(labelOf(row[1])), "Total") {
					parent, offset = regions["Grand total"], 1
				}
				last := len(row) - 1
				for column := 2; column <= last; column++ {
					amount, ok := cellNumber(amounts.Rows[at], column)
					by, byOK := cellNumber(parent, column-offset)
					if !ok || !byOK || by == 0 {
						continue
					}
					if got, _ := cellNumber(row, column); !closeTo(got, amount/by) {
						t.Fatalf("%s: %v column %d is %v, want %v", name, row[:2], column, row[column], amount/by)
					}
					// One year of quarters: the parent of each is the row's total.
					year := 0.0
					for other := 2; other < last; other++ {
						if fmt.Sprint(across.Header[other].Header)[:4] == fmt.Sprint(across.Header[column].Header)[:4] {
							value, _ := cellNumber(amounts.Rows[at], other)
							year += value
						}
					}
					if column == last {
						year = amount
					}
					if got, _ := cellNumber(across.Rows[at], column); !closeTo(got, amount/year) {
						t.Fatalf("%s: %v column %d of its year is %v, want %v", name, row[:2], column, across.Rows[at][column], amount/year)
					}
					checked++
				}
			}
			if checked < 20 {
				t.Errorf("%s: %d checked", name, checked)
			}
		}
	}
}

// Other beside the outermost rows is of the grand total, and a CSV, laid out
// as the pivot is, has the same shares as the Excel file.
func TestParentSharesOfOtherAndOfLines(t *testing.T) {
	ticket := func(kind, format string, rule *model.PivotRowRule) model.ExportTicket {
		spec := model.PivotSpec{Source: demoSource, Limit: 50000, Rows: []string{"region", "status"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, RowRule: rule}
		if rule != nil {
			spec.Rows = []string{"region"}
		}
		if err := model.ValidatePivotSpec(&spec); err != nil {
			t.Fatal(err)
		}
		out := model.ExportTicket{Pivot: &spec, RowLimit: 100000, Format: format}
		out.PivotOptions.Values = []model.PivotExportValue{{Measure: 0, Kind: kind, Name: "Share"}}
		if rule != nil {
			out.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 0, Direction: "desc"}
			out.PivotOptions.Layout.Other = true
		}
		return out
	}
	read := func(ticket model.ExportTicket) [][]any {
		stream, _, err := othersApp.openExportStream(context.Background(), demo.Provider{}, ticket, ticket.Format)
		if err != nil {
			t.Fatal(err)
		}
		return drain(t, stream)
	}
	total := 0.0
	rows := read(ticket("percentOfParentRow", "xlsx", &model.PivotRowRule{Direction: "desc", Limit: 2}))
	for _, row := range rows[:len(rows)-1] {
		value, _ := cellNumber(row, 1)
		total += value
	}
	if len(rows) != 4 || !closeTo(total, 1) {
		t.Errorf("two regions and Other are all of the grand total: %v", rows)
	}
	regions := map[any]float64{}
	for _, row := range read(ticket("percentOfParentRow", "csv", nil)) {
		// The file is laid out as shown, subtotals in their places.
		if _, total := row[0].(totalCell); total {
			continue
		}
		value, ok := cellNumber(row, 2)
		if !ok {
			t.Fatalf("no share: %v", row)
		}
		regions[row[0]] += value
	}
	for region, sum := range regions {
		if !closeTo(sum, 1) {
			t.Errorf("%v's statuses add up to %v of it", region, sum)
		}
	}
	if len(regions) < 3 {
		t.Errorf("regions: %v", regions)
	}
}

// Sorted, or kept, by a share, a file goes by the share and not its amount.
func TestAFileIsKeptBySharesAsShown(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Share", Type: "number"}}
	for _, kind := range []string{"percentOfGrand", "percentOfParentRow"} {
		leaf := &pivotLines{columns: columns, lines: [][]any{{"East", 60.0}, {"North", 30.0}, {"West", 10.0}}}
		grand := &pivotLines{columns: columns[1:], lines: [][]any{{100.0}}}
		ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "pay"}}}}
		ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0, Kind: kind}}
		ticket.PivotOptions.Layout.HideGrandTotalRow = true
		threshold := 0.2
		ticket.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 0, Direction: "asc", Operator: "greater_than", Threshold: threshold}
		laid := buildLayout(ticket, leaf, func(depth int, _ bool) *pivotLines {
			if depth == 1 {
				return leaf
			}
			return grand
		}, 1)
		if len(laid.Rows) != 2 || laid.Rows[0][0] != "North" || laid.Rows[0][1] != 0.3 || laid.Rows[1][1] != 0.6 {
			t.Errorf("%s over 20%%: %v", kind, laid.Rows)
		}
	}
}

func TestTheRecordSaysWhatAParentIs(t *testing.T) {
	text := valueColumnsText([]model.PivotExportValue{{Measure: 0, Name: "Share", Kind: "percentOfParentRow"}}, []string{"Sum of Pay"})
	if !strings.Contains(text, "% of parent row total") || !strings.Contains(text, "as its line shows it") {
		t.Errorf("the record: %q", text)
	}
}
