package demo

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strconv"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestTheCatalogListsTheTargetsTable(t *testing.T) {
	ctx := context.Background()
	sources, err := Provider{}.Sources(ctx)
	if err != nil || len(sources) != 2 || sources[1].Identifier != targetsSource.Identifier {
		t.Fatalf("sources: %v %v", sources, err)
	}
	columns, err := Provider{}.SourceColumns(ctx, targetsSource.Identifier)
	if err != nil || len(columns) != 4 || columns[1].Key != "month" || columns[1].Type != "date" {
		t.Fatalf("columns: %v %v", columns, err)
	}
	count, err := Provider{}.ExactRowCount(ctx, targetsSource.Identifier)
	// Six regions over the 13 months the restaurant data touches.
	if err != nil || count != 6*13 {
		t.Fatalf("count: %d %v", count, err)
	}
	if _, err := (Provider{}).SourceColumns(ctx, "DEMO.PUBLIC.NOTHING"); err == nil {
		t.Fatal("an unknown table is refused")
	}
}

func TestTargetsAreNearEachMonthsPaceAndRounded(t *testing.T) {
	rows := targetsTable().fixed
	for _, row := range rows {
		target := row["target_sales"].(float64)
		if target <= 0 || significant(target, 3) != target {
			t.Fatalf("a target of three significant digits: %v", row)
		}
	}
	// A whole month's target is within 4% of what the region sold that month.
	result, err := Provider{}.Aggregate(context.Background(), model.AggregateSpec{
		Dimensions: []string{"region", "business_date@month"},
		Measures:   []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}},
		Filters:    []model.Filter{{Column: "region", Operator: "equals", Value: "West"}},
		Limit:      100,
	})
	if err != nil {
		t.Fatal(err)
	}
	actual := map[string]float64{}
	for _, row := range result.Rows {
		actual[row["business_date@month"].(string)] = row["__aggregate__sum__net_sales"].(float64)
	}
	checked := 0
	for _, row := range rows {
		month := row["month"].(string)
		if row["region"] != "West" || month == "2025-10-01" || month == "2026-10-01" {
			continue
		}
		ratio := row["target_sales"].(float64) / actual[month]
		if ratio < 0.955 || ratio > 1.045 {
			t.Fatalf("West %s: target %v against %v", month, row["target_sales"], actual[month])
		}
		checked++
	}
	if checked != 11 {
		t.Fatalf("checked %d whole months", checked)
	}
}

func TestTheTargetsTablePagesSortsFiltersAndAggregatesExactly(t *testing.T) {
	ctx := context.Background()
	spec := model.QuerySpec{Source: targetsSource.Identifier, Limit: 10, Sort: "target_sales", Direction: "desc", Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "Central"}}}
	page, err := Provider{}.Query(ctx, spec)
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Rows) != 10 || page.NextCursor == "" || page.Source.Table != "SALES_TARGETS" || page.StartRow != 1 {
		t.Fatalf("first page: %d rows, next %q, %v", len(page.Rows), page.NextCursor, page.Source)
	}
	for index := 1; index < len(page.Rows); index++ {
		if page.Rows[index-1]["target_sales"].(float64) < page.Rows[index]["target_sales"].(float64) || page.Rows[index]["region"] != "Central" {
			t.Fatalf("sorted largest first, Central only: %v", page.Rows)
		}
	}
	rest, err := Provider{}.QueryAt(ctx, spec, 10)
	if err != nil || len(rest.Rows) != 3 || rest.NextCursor != "" || rest.StartRow != 11 {
		t.Fatalf("the last page: %v %v", rest, err)
	}
	result, err := Provider{}.Aggregate(ctx, model.AggregateSpec{Source: targetsSource.Identifier, Dimensions: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "target_sales"}, {Function: "count"}}, Limit: 10})
	if err != nil || len(result.Rows) != 6 || result.Source.Table != "SALES_TARGETS" {
		t.Fatalf("a target per region: %v %v", result, err)
	}
	for _, row := range result.Rows {
		if row["__aggregate__count__rows"] != int64(13) {
			t.Fatalf("13 months a region: %v", row)
		}
	}
	values, err := Provider{}.DistinctValues(ctx, model.DistinctValueSpec{Source: targetsSource.Identifier, Column: "region", Limit: 20})
	if err != nil || len(values.Values) != 6 {
		t.Fatalf("six regions to filter by: %v %v", values, err)
	}
}

func TestReadsOnlyTheLargeTableHasSayNotAvailable(t *testing.T) {
	ctx := context.Background()
	if _, err := (Provider{}).Query(ctx, model.QuerySpec{Source: targetsSource.Identifier, Limit: 5, Unique: true}); !errors.Is(err, errSmallTable) {
		t.Fatalf("unique rows: %v", err)
	}
	if _, err := (Provider{}).Rank(ctx, model.QuerySpec{Source: targetsSource.Identifier}, model.RankRequest{}); !errors.Is(err, errSmallTable) {
		t.Fatalf("ranking: %v", err)
	}
}

// hr (round 30): a calculated column of Sales targets was missing from its
// pivot. The demo works it out with each row, so every read takes it.
func TestACalculatedColumnOfTheTargetsTableIsAColumnLikeAnyOther(t *testing.T) {
	ctx := context.Background()
	const double, size = "__calculated__double", "__calculated__size"
	specs := []model.CalculatedColumnSpec{
		{Key: double, Name: "Double", Expression: "=[Target transactions]*2", Type: "number"},
		{Key: size, Name: "Size", Expression: `=IF([Double]>=SUM([Double])/COUNT([Double]),"Large","Small")`, Type: "text"},
	}
	var total float64
	for _, row := range targetRows() {
		total += 2 * float64(row["target_transactions"].(int64))
	}
	number := func(value any) float64 {
		amount, err := strconv.ParseFloat(fmt.Sprint(value), 64)
		if err != nil {
			t.Fatalf("not a number: %v", value)
		}
		return amount
	}
	spec := model.QuerySpec{
		Source: targetsSource.Identifier, Limit: 100, CalculatedColumns: specs, Columns: []string{"region", double, size},
		Filters: []model.Filter{{Column: size, Operator: "equals", Value: "Large"}}, Sort: double, Direction: "desc",
	}
	page, err := Provider{}.QueryAt(ctx, spec, 0)
	if err != nil || !page.SupportsWarehouseFormulas || len(page.Rows) == 0 || len(page.Rows) == 78 {
		t.Fatalf("filtered by a calculated column: %d rows %v", len(page.Rows), err)
	}
	for index, row := range page.Rows {
		if row[size] != "Large" || index > 0 && number(page.Rows[index-1][double]) < number(row[double]) {
			t.Fatalf("the large ones, largest first: %v", row)
		}
		if _, sent := row["target_transactions"]; sent {
			t.Fatal("a column only the formula reads was sent")
		}
	}
	pivot, err := Provider{}.Aggregate(ctx, model.AggregateSpec{Source: spec.Source, CalculatedColumns: specs, Dimensions: []string{size}, Measures: []model.AggregateMeasure{{Function: "sum", Column: double}}, Limit: 10})
	if err != nil || len(pivot.Rows) != 2 {
		t.Fatalf("a pivot by one and of the other: %v %v", pivot.Rows, err)
	}
	if sum := number(pivot.Rows[0]["__aggregate__sum__"+double]) + number(pivot.Rows[1]["__aggregate__sum__"+double]); sum != total {
		t.Fatalf("pivot sum %v, want %v", sum, total)
	}
	statistics, err := Provider{}.ColumnStatistics(ctx, model.ColumnStatisticsSpec{Source: spec.Source, Column: double, CalculatedColumns: specs})
	if err != nil || statistics.Rows != 78 || number(statistics.Sum) != total {
		t.Fatalf("statistics: %+v %v, want a sum of %v", statistics, err, total)
	}
	totals, err := Provider{}.Totals(ctx, model.QuerySpec{Source: spec.Source, CalculatedColumns: specs}, model.TotalsRequest{Columns: []string{double}})
	if err != nil || totals.Sum == nil || *totals.Sum != total {
		t.Fatalf("totals: %+v %v, want %v", totals, err, total)
	}
	stream, err := (Provider{}).OpenExport(ctx, spec, 1000)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	if columns := stream.Columns(); len(columns) != 3 || columns[1].Header != "Double" || columns[2].Header != "Size" {
		t.Fatalf("the export writes the chosen columns alone: %v", columns)
	}
	row, ok, err := stream.Next()
	if err != nil || !ok || row[2] != "Large" || number(row[1]) != number(page.Rows[0][double]) {
		t.Fatalf("the export is filtered and sorted by them: %v %v", row, err)
	}
}

func TestTheTargetsTableIsTotalledFromItsRows(t *testing.T) {
	ctx := context.Background()
	spec := model.QuerySpec{Source: targetsSource.Identifier}
	var want, west float64
	var westRows int64
	for _, row := range targetRows() {
		want += row["target_sales"].(float64)
		if row["region"] == "West" {
			west += row["target_sales"].(float64)
			westRows++
		}
	}
	all, err := Provider{}.Totals(ctx, spec, model.TotalsRequest{Columns: []string{"target_sales"}})
	if err != nil || all.Unavailable || all.Sum == nil || math.Abs(*all.Sum-want) > 1e-6 || all.QueryID == "" {
		t.Fatalf("every target summed: %+v %v, want %v", all, err, want)
	}
	only, err := Provider{}.Totals(ctx, spec, model.TotalsRequest{Columns: []string{"target_sales"}, When: []model.TotalsCondition{{Column: "region", Criterion: "West"}}})
	if err != nil || only.Rows != westRows || only.Sum == nil || math.Abs(*only.Sum-west) > 1e-6 {
		t.Fatalf("SUMIFS over the West rows: %+v %v, want %v over %d rows", only, err, west, westRows)
	}
	if answer, _ := (Provider{}).Totals(ctx, spec, model.TotalsRequest{Columns: []string{"nope"}}); !answer.Unavailable {
		t.Fatal("a column the table lacks is not totalled")
	}
}

func TestSalesTargetsExportsItsRowsWithTheChosenColumnsFiltersAndSort(t *testing.T) {
	ctx := context.Background()
	spec := model.QuerySpec{
		Source:  targetsSource.Identifier,
		Columns: []string{"region", "target_sales"},
		Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}},
		Sort:    "month", Direction: "desc",
	}
	if err := (Provider{}).ValidateExport(ctx, spec); err != nil {
		t.Fatalf("a Sales targets export is refused: %v", err)
	}
	stream, err := (Provider{}).OpenExport(ctx, spec, 1000)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	if headers := stream.Columns(); len(headers) != 2 || headers[0].Header != "region" || headers[1].Header != "target_sales" {
		t.Fatalf("the hidden columns are left out: %#v", headers)
	}
	rows := 0
	for {
		row, ok, err := stream.Next()
		if err != nil {
			t.Fatal(err)
		}
		if !ok {
			break
		}
		if row[0] != "West" {
			t.Fatalf("a row outside the filter was written: %#v", row)
		}
		rows++
	}
	if rows == 0 || stream.Truncated() {
		t.Fatalf("rows = %d, truncated = %v", rows, stream.Truncated())
	}
}
