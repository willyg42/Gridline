package server

import (
	"context"
	"math"
	"reflect"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// scale (round 31): the regions of a "Top 10 restaurants in each region" had
// subtotals over the ten on screen and over the whole region in the file,
// both headed as if they were the region's total.
func TestSubtotalsOfATopNAddUpAndNameTheRowsShown(t *testing.T) {
	lay := func(rule *model.PivotRowRule, columns ...string) *model.SliceExportStream {
		t.Helper()
		spec := model.PivotSpec{Source: demoSource, Rows: []string{"region", "restaurant"}, Columns: columns, Limit: 5000, RowRule: rule, Filters: []model.Filter{{Column: "region", Operator: "in_list", Values: []string{"West", "Central"}}},
			Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}, {Function: "average", Column: "net_sales"}}}
		if err := model.ValidatePivotSpec(&spec); err != nil {
			t.Fatal(err)
		}
		ticket := model.ExportTicket{Pivot: &spec, RowLimit: 1000000}
		stream, _, err := identityApp().openExportStream(context.Background(), demo.Provider{}, ticket, "xlsx")
		if err != nil {
			t.Fatal(err)
		}
		laid, ok := stream.(*model.SliceExportStream)
		if !ok {
			t.Fatalf("not laid out: %T", stream)
		}
		return laid
	}
	for name, columns := range map[string][]string{"rows only": nil} {
		laid := lay(&model.PivotRowRule{Direction: "desc", Limit: 3, Field: "restaurant"}, columns...)
		groups := 0
		for at := 0; at < len(laid.Rows)-1; at += 4 {
			subtotal := laid.Rows[at]
			if subtotal[1] != (totalCell{"Total of rows shown"}) {
				t.Fatalf("%s: line %d is headed %v", name, at, subtotal[:2])
			}
			groups++
			for column := 2; column < len(laid.Header); column += 2 {
				sum := 0.0
				for _, row := range laid.Rows[at+1 : at+4] {
					value, _ := cellNumber(row, column)
					sum += value
				}
				if got, _ := cellNumber(subtotal, column); math.Abs(got-sum) > 0.01 || sum == 0 {
					t.Errorf("%s: %v column %d is %v, its rows add up to %v", name, subtotal[0], column, got, sum)
				}
				if average, ok := cellNumber(subtotal, column+1); ok {
					t.Errorf("%s: an average cannot be added up from the rows shown: %v", name, average)
				}
			}
		}
		if groups < 2 {
			t.Fatalf("%s: %d groups", name, groups)
		}
	}
	// Whole regions kept: the region's own total, as before.
	for name, rule := range map[string]*model.PivotRowRule{"top regions": {Direction: "desc", Limit: 1, Field: "region"}} {
		laid := lay(rule)
		if laid.Rows[0][1] != (totalCell{"Total"}) {
			t.Errorf("%s: headed %v", name, laid.Rows[0][:2])
		}
		if _, ok := cellNumber(laid.Rows[0], 3); !ok {
			t.Errorf("%s: a whole region has its average", name)
		}
	}
}

func TestSubtotalsOfARuleOnAShownValueCoverAllRows(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region", Type: "text"}, {Header: "Restaurant", Type: "text"}, {Header: "Sales", Type: "currency"}}
	leaf := &pivotLines{columns: columns, lines: [][]any{{"West", "R1", 5.0}, {"West", "R2", 3.0}}}
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Rows: []string{"region", "restaurant"}}}
	ticket.PivotOptions.Layout.Order = &model.PivotExportOrder{Value: 0, Direction: "desc", Limit: 1, Field: "restaurant"}
	laid := buildLayout(ticket, leaf, func(rows int, _ bool) *pivotLines {
		return []*pivotLines{{lines: [][]any{{8.0}}}, {lines: [][]any{{"West", 8.0}}}, leaf}[rows]
	}, 1)
	if laid.Rows[0][1] != (totalCell{"Total of all rows"}) || laid.Rows[0][2] != (totalCell{8.0}) {
		t.Errorf("the subtotal is the region's own: %v", laid.Rows)
	}
}

func TestLinesAreAddedUpByTheirOuterRowAndColumnFields(t *testing.T) {
	columns := []model.ExportColumn{{Header: "Region"}, {Header: "Restaurant"}, {Header: "Status"}, {Header: "Sales"}, {Header: "Largest"}, {Header: "Balance"}, {Header: "Average"}}
	stream := &model.SliceExportStream{Header: columns, Rows: [][]any{
		{"West", "R1", "Open", "0.10", 5.0, 1.0, 2.0}, {"West", "R1", "Closed", "7", 1.0, 1.0, 2.0}, {"West", "R2", "Open", "0.20", 9.0, 1.0, 4.0}, {"East", "R3", "Open", nil, nil, nil, nil}}}
	measures := []model.AggregateMeasure{{Function: "sum"}, {Function: "max"}, {Function: "sum", TimeRule: "last"}, {Function: "average"}}
	added, err := addUpLines(stream, 2, 1, 1, measures)
	if err != nil {
		t.Fatal(err)
	}
	var got [][]any
	for {
		row, ok, err := added.Next()
		if err != nil {
			t.Fatal(err)
		}
		if !ok {
			break
		}
		got = append(got, row)
	}
	want := [][]any{{"West", "Open", 0.3, 9.0, nil, nil}, {"West", "Closed", 7.0, 1.0, nil, nil}, {"East", "Open", nil, nil, nil, nil}}
	if !reflect.DeepEqual(got, want) || len(added.Columns()) != 6 || added.Columns()[1].Header != "Status" {
		t.Errorf("got %v, want %v", got, want)
	}
}
