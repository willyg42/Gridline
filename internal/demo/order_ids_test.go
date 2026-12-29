package demo

import (
	"context"
	"errors"
	"fmt"
	"math/rand"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func matchingIn(t table, search string, filters []model.Filter) cycleMatches {
	matches, _ := t.matchingRows(search, nil, filters)
	return matches
}

func idFilter(operator, value string) []model.Filter {
	return []model.Filter{{Column: "order_id", Operator: operator, Value: value}}
}

// The rows an order ID condition keeps can be counted by hand: IDs are ORD-
// and the row number in ten digits, without gaps.
func TestPartOfAnOrderIDCountsEveryMatchingRow(t *testing.T) {
	for _, test := range []struct {
		search  string
		filters []model.Filter
		want    int64
	}{
		{search: "ORD-00004", want: 100_000},
		{search: "ORD-0000", want: 999_999},
		{search: "ord-", want: RowCount},
		{search: "ORD-12483", want: 95_173},
		{search: "ORD-0000000005", want: 1},
		{filters: idFilter("starts_with", "ORD-00004"), want: 100_000},
		{filters: idFilter("starts_with", "ORD-9"), want: 0},
		{filters: idFilter("ends_with", "00000"), want: RowCount / 100_000},
		{filters: idFilter("ends_with", "7"), want: RowCount / 10},
		{filters: idFilter("contains", "D-000000000"), want: 9},
		{filters: idFilter("not_contains", "ORD-00004"), want: RowCount - 100_000},
		{filters: idFilter("not_equals", "ORD-0000000005"), want: RowCount - 1},
		{filters: idFilter("equals", "ord-1248395172"), want: 1},
		{filters: idFilter("equals", "ORD-5"), want: 0},
		{filters: []model.Filter{{Column: "order_id", Operator: "in_list", Values: []string{"ORD-0000000007", "ORD-1000000000", "ORD-0000000007", "West"}}}, want: 2},
		{filters: idFilter("is_blank", ""), want: 0},
		{filters: idFilter("is_not_blank", ""), want: RowCount},
	} {
		name := fmt.Sprintf("%q %v", test.search, test.filters)
		result, err := Provider{}.Aggregate(context.Background(), model.AggregateSpec{Source: demoSource, Search: test.search, Filters: test.filters, Limit: 1, Measures: []model.AggregateMeasure{{Function: "count"}}})
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		counted := int64(0)
		if len(result.Rows) > 0 {
			counted = result.Rows[0][model.AggregateColumnKey(model.AggregateMeasure{Function: "count"})].(int64)
		}
		totals, err := Provider{}.Totals(context.Background(), model.QuerySpec{Search: test.search, Filters: test.filters}, model.TotalsRequest{Columns: []string{"net_sales"}})
		if err != nil {
			t.Fatal(err)
		}
		stats, err := Provider{}.ColumnStatistics(context.Background(), model.ColumnStatisticsSpec{Source: demoSource, Column: "order_id", Search: test.search, Filters: test.filters})
		if err != nil {
			t.Fatal(err)
		}
		if counted != test.want || totals.Rows != test.want || stats.Rows != test.want {
			t.Errorf("%s: counted %d, totals %d, statistics %d, want %d", name, counted, totals.Rows, stats.Rows, test.want)
		}
		page, err := Provider{}.QueryAt(context.Background(), model.QuerySpec{Limit: 50, Search: test.search, Filters: test.filters}, RowCount*2)
		if err != nil {
			t.Fatal(err)
		}
		if int64(len(page.Rows)) != min(50, test.want) || page.NextCursor != "" || page.StartRow != max(0, test.want-50)+1 {
			t.Errorf("%s: the last page starts at %d with %d rows, next %q", name, page.StartRow, len(page.Rows), page.NextCursor)
		}
		if test.want > 0 && page.Rows[len(page.Rows)-1]["order_id"] != stats.Maximum {
			t.Errorf("%s: the last row is %v, the statistics' last %v", name, page.Rows[len(page.Rows)-1]["order_id"], stats.Maximum)
		}
	}
}

// Mixed conditions are checked against the rows themselves, over stretches of
// the table, by what the view says comes before each.
func TestOrderIDConditionsAgreeWithTheRows(t *testing.T) {
	or := func(filters ...model.Filter) []model.Filter {
		for index := range filters {
			filters[index].Group, filters[index].GroupLogic = "either", "or"
		}
		return filters
	}
	west := model.Filter{Column: "region", Operator: "equals", Value: "West"}
	random := rand.New(rand.NewSource(1))
	for _, test := range []struct {
		search  string
		filters []model.Filter
	}{
		{search: "4512"},
		{search: "45"},
		{search: "0"},
		{search: "1212", filters: []model.Filter{west}},
		{filters: append(idFilter("contains", "99"), west)},
		{filters: or(idFilter("ends_with", "123")[0], west)},
		{filters: or(idFilter("equals", "ORD-0600000000")[0], idFilter("starts_with", "ORD-06")[0])},
		{filters: append(idFilter("not_contains", "5"), or(west, model.Filter{Column: "status", Operator: "equals", Value: "Watch"})...)},
	} {
		name := fmt.Sprintf("%q %v", test.search, test.filters)
		matches, placed := plainTable.matchingRows(test.search, nil, test.filters)
		if !placed || matches.byID == nil {
			t.Fatalf("%s: not placed", name)
		}
		for _, start := range []int64{0, RowCount - 3_000, 600_000_000 - 1_500, random.Int63n(RowCount - 3_000), random.Int63n(RowCount - 3_000)} {
			k := matches.firstAtOrAfter(start)
			for position := start; position < start+3_000; position++ {
				row := Row(position)
				want := (test.search == "" || rowMatches(row, test.search, nil)) && RowMatchesFilters(row, test.filters)
				if got := matches.byID.has(position); got != want {
					t.Fatalf("%s: row %d (%v) matches %v, want %v", name, position, row["order_id"], got, want)
				}
				if want {
					// Asked now and then: it counts through a block each time.
					if k%97 == 0 && matches.firstAtOrAfter(position) != k {
						t.Fatalf("%s: row %d is match %d, want %d", name, position, matches.firstAtOrAfter(position), k)
					}
					k++
				}
			}
			if start == RowCount-3_000 && k != matches.rows {
				t.Fatalf("%s: the last match is number %d of %d", name, k, matches.rows)
			}
		}
		// A sorted page, deep in the view, holds matching rows only, in order.
		for _, direction := range []string{"asc", "desc"} {
			for _, sorted := range []string{"net_sales", "order_id"} {
				page, err := Provider{}.QueryAt(context.Background(), model.QuerySpec{Limit: 100, Search: test.search, Filters: test.filters, Sort: sorted, Direction: direction}, matches.rows/2)
				if err != nil || len(page.Rows) != 100 {
					t.Fatalf("%s by %s: %d rows, %v", name, sorted, len(page.Rows), err)
				}
				for index, row := range page.Rows {
					if (test.search != "" && !rowMatches(row, test.search, nil)) || !RowMatchesFilters(row, test.filters) {
						t.Fatalf("%s by %s: %v does not match", name, sorted, row)
					}
					if index > 0 {
						if order := compareValues(page.Rows[index-1][sorted], row[sorted]); order != 0 && (order < 0) != (direction == "asc") {
							t.Fatalf("%s by %s %s: %v then %v", name, sorted, direction, page.Rows[index-1][sorted], row[sorted])
						}
					}
				}
			}
		}
	}
}

func TestAPivotOfPartOfAnOrderIDAddsUp(t *testing.T) {
	filters := idFilter("starts_with", "ORD-00004")
	sales, rows := map[string]float64{}, map[string]int64{}
	for position := int64(399_999); position < 499_999; position++ {
		row := Row(position)
		sales[row["region"].(string)] += row["net_sales"].(float64)
		rows[row["region"].(string)]++
	}
	sum, count := model.AggregateMeasure{Function: "sum", Column: "net_sales"}, model.AggregateMeasure{Function: "count"}
	some := model.AggregateMeasure{Function: "count", When: &model.Filter{Column: "order_id", Operator: "ends_with", Value: "0"}}
	result, err := Provider{}.Aggregate(context.Background(), model.AggregateSpec{Source: demoSource, Filters: filters, Dimensions: []string{"region"}, Measures: []model.AggregateMeasure{sum, count, some}, Limit: 100})
	if err != nil || len(result.Rows) != 6 {
		t.Fatalf("%d regions, %v", len(result.Rows), err)
	}
	tens := int64(0)
	for _, row := range result.Rows {
		region := row["region"].(string)
		if row[model.AggregateColumnKey(count)] != rows[region] || roundToPlaces(sales[region], 2) != row[model.AggregateColumnKey(sum)] {
			t.Errorf("%s: %v, want %d rows and %v", region, row, rows[region], sales[region])
		}
		tens += row[model.AggregateColumnKey(some)].(int64)
	}
	if tens != 10_000 {
		t.Errorf("%d IDs end in 0, want 10,000", tens)
	}
}

func TestConditionsOnTheOrderIDTotalEveryRow(t *testing.T) {
	for criterion, want := range map[string]int64{
		"ORD-00004*": 100_000, "ORD-000000000?": 9, "<>ORD-0000000001": RowCount - 1, "*7": RowCount / 10,
		">=ORD-1000000000": RowCount - 999_999_999, "<ORD-0000000100": 99, ">5": 0, "<>5": RowCount, "ORD-0000000005": 1,
	} {
		totals, err := Provider{}.Totals(context.Background(), model.QuerySpec{}, model.TotalsRequest{Columns: []string{"transactions"}, When: []model.TotalsCondition{{Column: "order_id", Criterion: criterion}}})
		if err != nil || totals.Unavailable || totals.Rows != want {
			t.Errorf("%s: %+v %v, want %d rows", criterion, totals, err, want)
		}
	}
}

func TestAStretchOfAnOrderIDViewIsTheRowsItsPagesShow(t *testing.T) {
	for _, spec := range []model.QuerySpec{
		{Filters: idFilter("ends_with", "7")},
		{Filters: idFilter("ends_with", "7"), Sort: "net_sales"},
		{Filters: idFilter("ends_with", "7"), Sort: "order_id", Direction: "desc"},
		{Sort: "order_id", Direction: "desc"},
	} {
		order, ok := plainTable.orderOf(spec)
		if !ok {
			t.Fatalf("%+v: no order", spec)
		}
		// Long enough to be counted from the cycle.
		from, to := int64(1_000_001), int64(1_200_000)
		var sum float64
		order.walk(from-1, to, func(position int64) bool { sum += demoNumber(Row(position)["transactions"]); return true })
		totals, err := Provider{}.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{"transactions"}, Rows: &model.RowRange{From: from, To: to}})
		if err != nil || totals.Unavailable || totals.Rows != to-from+1 || *totals.Sum != sum {
			t.Fatalf("%+v: %+v %v, want %v", spec, totals, err, sum)
		}
	}
}

// A column worked out from the order ID differs on every row, so a view it
// picks is not counted, rather than counted wrongly.
func TestAViewPickedByAFormulaOfTheOrderIDIsNotCounted(t *testing.T) {
	calculated := []model.CalculatedColumnSpec{{Key: "__calculated__digits", Name: "Digits", Expression: `=RIGHT([Order ID], 3)`, Type: "text"}}
	for _, spec := range []model.AggregateSpec{
		{Filters: []model.Filter{{Column: "__calculated__digits", Operator: "equals", Value: "007"}}},
		{Search: "007"},
		{Dimensions: []string{"__calculated__digits"}},
	} {
		spec.Source, spec.CalculatedColumns, spec.Limit, spec.Measures = demoSource, calculated, 100, []model.AggregateMeasure{{Function: "count"}}
		_, err := Provider{}.Aggregate(context.Background(), spec)
		var shown model.ShownError
		if !errors.As(err, &shown) {
			t.Fatalf("%+v: %v", spec, err)
		}
	}
	// Few enough rows are read one by one.
	result, err := Provider{}.Aggregate(context.Background(), model.AggregateSpec{Source: demoSource, CalculatedColumns: calculated, Limit: 1000, Filters: idFilter("starts_with", "ORD-00004"), Dimensions: []string{"__calculated__digits"}, Measures: []model.AggregateMeasure{{Function: "count"}}})
	if err != nil || len(result.Rows) != 1000 || result.Rows[0][model.AggregateColumnKey(model.AggregateMeasure{Function: "count"})] != int64(100) {
		t.Fatalf("%d groups, %v", len(result.Rows), err)
	}
}
