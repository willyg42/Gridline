package demo

import (
	"context"
	"math"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// A stretch's total must be the total of the rows the grid itself shows at
// those positions, so it is checked against the pages, row for row.
func TestTotalsOfAStretchAreThoseOfTheRowsThePagesShow(t *testing.T) {
	west := []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}
	double := []model.CalculatedColumnSpec{{Key: "__calculated__double", Name: "Double", Expression: "=[TRANSACTIONS]*2"}}
	for name, spec := range map[string]model.QuerySpec{
		"plain":                 {},
		"sorted":                {Sort: "net_sales", Direction: "desc"},
		"sorted with many ties": {Sort: "region"},
		"two sorts":             {Sort: "status", ThenBy: []model.SortKey{{Column: "labor_pct", Direction: "desc"}}},
		"filtered":              {Filters: west},
		"searched":              {Search: "R2029"},
		"filtered and sorted":   {Filters: west, Sort: "transactions"},
		"sorted by a formula":   {CalculatedColumns: double, Sort: "__calculated__double"},
		"unique":                {Unique: true, Columns: []string{"region", "transactions"}, Sort: "transactions"},
		"small table":           {Source: "DEMO.PUBLIC.SALES_TARGETS", Sort: "month"},
	} {
		column := "transactions"
		from, to := int64(100_000), int64(100_900)
		if name == "small table" {
			column, from, to = "target_sales", 11, 60
		}
		if name == "unique" {
			from, to = 301, 1100
		}
		spec.Limit = 100
		var want model.ColumnTotals
		sum := 0.0
		for offset := (from - 1) / 100 * 100; offset < to; offset += 100 {
			page, err := Provider{}.QueryAt(context.Background(), spec, offset)
			if err != nil {
				t.Fatalf("%s: %v", name, err)
			}
			for index, row := range page.Rows {
				if number := offset + int64(index) + 1; number >= from && number <= to {
					value := demoNumber(row[column])
					want.Count++
					sum += value
				}
			}
		}
		got, err := Provider{}.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{column}, Rows: &model.RowRange{From: from, To: to}})
		if err != nil || got.Unavailable || got.Sum == nil {
			t.Fatalf("%s: %+v %v", name, got, err)
		}
		if want.Count == 0 || got.Rows != want.Count || math.Abs(*got.Sum-sum) > 1e-6*sum {
			t.Fatalf("%s: rows %d sum %v, the pages show %d and %v", name, got.Rows, *got.Sum, want.Count, sum)
		}
	}
}

// A stretch longer than the table's cycle is counted from the cycle: it and
// the stretches before and after it add up to the whole view.
func TestLongStretchesAddUpToTheWholeView(t *testing.T) {
	for name, spec := range map[string]model.QuerySpec{
		"sorted":   {Sort: "net_sales", Direction: "desc"},
		"filtered": {Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}},
	} {
		request := model.TotalsRequest{Columns: []string{"transactions"}}
		whole, err := Provider{}.Totals(context.Background(), spec, request)
		if err != nil {
			t.Fatal(err)
		}
		var rows int64
		var sum float64
		for _, stretch := range []model.RowRange{{From: 1, To: 777}, {From: 778, To: 150_000_001}, {From: 150_000_002, To: RowCount + 5}} {
			part, err := Provider{}.Totals(context.Background(), spec, model.TotalsRequest{Columns: request.Columns, Rows: &stretch})
			if err != nil || part.Unavailable {
				t.Fatalf("%s %+v: %+v %v", name, stretch, part, err)
			}
			rows += part.Rows
			sum += *part.Sum
		}
		if rows != whole.Rows || sum != *whole.Sum {
			t.Fatalf("%s: the parts are %d rows, sum %v; the whole %d, %v", name, rows, sum, whole.Rows, *whole.Sum)
		}
	}
}

func TestAStretchTheDemoCannotPlaceSaysWhy(t *testing.T) {
	stretch := &model.RowRange{From: 1, To: 1_000_000}
	for _, spec := range []model.QuerySpec{
		{Sort: "__calculated__digits"},
		{Search: "0000"},
	} {
		spec.CalculatedColumns = []model.CalculatedColumnSpec{{Key: "__calculated__digits", Name: "Digits", Expression: "=RIGHT([Order ID], 3)", Type: "text"}}
		totals, err := Provider{}.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{"transactions"}, Rows: stretch})
		if err != nil || !totals.Unavailable || totals.Reason == "" {
			t.Fatalf("%+v: %+v %v", spec, totals, err)
		}
	}
}
