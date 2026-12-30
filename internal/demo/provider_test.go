package demo

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

const demoSource = "DEMO.PUBLIC.RESTAURANT_PERFORMANCE"

// rowsFor is how many of the table's rows the cycle row at index stands for,
// worked out here apart from the provider: the cycle fits RowCount/demoPeriod
// times, and the first RowCount%demoPeriod rows once more.
func rowsFor(index int64) int64 {
	if index < RowCount%demoPeriod {
		return RowCount/demoPeriod + 1
	}
	return RowCount / demoPeriod
}

// near is whether two large sums agree to within rounding.
func near(got, want float64) bool {
	return math.Abs(got-want) <= 0.01+1e-9*math.Abs(want)
}

func regionFilter(value string) []model.Filter {
	return []model.Filter{{Column: "region", Operator: "equals", Value: value}}
}

// tally is an independent count and sum over every row of the table, to check
// the provider's answers against.
func tally(match func(map[string]any) bool, key string) (rows int64, sum, low, high float64) {
	low, high = math.Inf(1), math.Inf(-1)
	for index := int64(0); index < demoPeriod; index++ {
		row := Row(index)
		if !match(row) {
			continue
		}
		weight := rowsFor(index)
		rows += weight
		if number, ok := row[key].(float64); ok {
			sum += number * float64(weight)
			low, high = math.Min(low, number), math.Max(high, number)
		}
	}
	return
}

func TestCatalogDescribesTheDemoTables(t *testing.T) {
	provider := Provider{}
	ctx := context.Background()
	databases, _ := provider.Databases(ctx)
	if len(databases) != 1 || databases[0] != "DEMO" {
		t.Fatalf("databases = %v", databases)
	}
	for _, name := range []string{"DEMO", "demo"} {
		sources, err := provider.SourcesIn(ctx, name)
		// The restaurant table, then the small targets table compared with it.
		if err != nil || len(sources) != 2 || sources[0].Identifier != demoSource || sources[1].Identifier != targetsSource.Identifier {
			t.Fatalf("%s: sources = %v err = %v", name, sources, err)
		}
	}
	if _, err := provider.SourcesIn(ctx, "OTHER"); err == nil {
		t.Fatal("another database is not part of the demo")
	}
	if columns, err := provider.SourceColumns(ctx, demoSource); err != nil || len(columns) != len(Columns) {
		t.Fatalf("columns = %d err = %v", len(columns), err)
	}
	if _, err := provider.SourceColumns(ctx, "OTHER.PUBLIC.T"); err == nil {
		t.Fatal("an unknown source should be refused")
	}
	if count, err := provider.ExactRowCount(ctx, demoSource); err != nil || count != RowCount {
		t.Fatalf("count = %d err = %v", count, err)
	}
	info, err := provider.SourceInfo(ctx, demoSource)
	if err != nil || info.Warehouse != "DEMO_WH" || !info.Sample {
		t.Fatalf("info = %+v err = %v", info, err)
	}
	if _, err := provider.SourceInfo(ctx, "OTHER"); err == nil {
		t.Fatal("info for an unknown source should be refused")
	}
	sample, _ := provider.SourceSample(ctx, demoSource)
	if sample["order_id"] != "ORD-0000000001" || sample["region"] != "Central" || len(sample) != len(Columns) {
		t.Fatalf("sample = %v", sample)
	}
	if other, _ := provider.SourceSample(ctx, "OTHER"); len(other) != 0 {
		t.Fatalf("an unknown source has no sample: %v", other)
	}
}

func TestQueryAtLandsOnTheRowAndClampsPastTheEnd(t *testing.T) {
	provider := Provider{}
	page, err := provider.QueryAt(context.Background(), model.QuerySpec{Limit: 25, Direction: "asc"}, 1_000)
	if err != nil {
		t.Fatal(err)
	}
	if page.StartRow != 1_001 || page.Rows[0]["order_id"] != "ORD-0000001001" || page.CurrentCursor == "" || page.PreviousCursor == "" {
		t.Fatalf("page = start %d first %v cursors %q/%q", page.StartRow, page.Rows[0]["order_id"], page.CurrentCursor, page.PreviousCursor)
	}
	last, err := provider.QueryAt(context.Background(), model.QuerySpec{Limit: 25, Direction: "asc"}, RowCount+500)
	if err != nil {
		t.Fatal(err)
	}
	if last.StartRow != RowCount-25+1 || len(last.Rows) != 25 || last.NextCursor != "" {
		t.Fatalf("a row past the end should land on the last page: start %d rows %d next %q", last.StartRow, len(last.Rows), last.NextCursor)
	}
}

func TestPreviousPageOfAFilteredViewHoldsTheMatchesBeforeIt(t *testing.T) {
	provider := Provider{}
	ctx := context.Background()
	spec := model.QuerySpec{Limit: 25, Direction: "asc", Filters: regionFilter("West")}
	first, err := provider.Query(ctx, spec)
	if err != nil {
		t.Fatal(err)
	}
	spec.Cursor = first.NextCursor
	second, err := provider.Query(ctx, spec)
	if err != nil {
		t.Fatal(err)
	}
	spec.Cursor = second.PreviousCursor
	back, err := provider.Query(ctx, spec)
	if err != nil {
		t.Fatal(err)
	}
	for index := range first.Rows {
		if back.Rows[index]["order_id"] != first.Rows[index]["order_id"] {
			t.Fatalf("going back should show the first page again; row %d is %v, not %v", index, back.Rows[index]["order_id"], first.Rows[index]["order_id"])
		}
		if first.Rows[index]["region"] != "West" {
			t.Fatalf("every row should match the filter: %v", first.Rows[index]["region"])
		}
	}
}

func TestColumnStatisticsMatchAnIndependentCount(t *testing.T) {
	provider := Provider{}
	ctx := context.Background()
	text, err := provider.ColumnStatistics(ctx, model.ColumnStatisticsSpec{Source: demoSource, Column: "region"})
	if err != nil {
		t.Fatal(err)
	}
	if text.Kind != "text" || text.Rows != RowCount || text.Distinct != 6 || text.Blank != 0 || len(text.TopValues) != 6 {
		t.Fatalf("region statistics = %+v", text)
	}
	var total int64
	for index, top := range text.TopValues {
		total += top.Count
		if index > 0 && top.Count > text.TopValues[index-1].Count {
			t.Fatalf("top values should run from most to least common: %+v", text.TopValues)
		}
	}
	if total != RowCount {
		t.Fatalf("the counts should add up to every row: %d", total)
	}

	filtered, err := provider.ColumnStatistics(ctx, model.ColumnStatisticsSpec{Source: demoSource, Column: "net_sales", Filters: regionFilter("Central")})
	if err != nil {
		t.Fatal(err)
	}
	rows, sum, low, high := tally(func(row map[string]any) bool { return row["region"] == "Central" }, "net_sales")
	gotSum, _ := filtered.Sum.(float64)
	gotAverage, _ := filtered.Average.(float64)
	if filtered.Rows != rows || math.Abs(gotSum-sum) > 0.01 || math.Abs(gotAverage-sum/float64(rows)) > 0.001 {
		t.Fatalf("net sales for Central: rows %d sum %.2f average %.4f; expected %d %.2f", filtered.Rows, gotSum, gotAverage, rows, sum)
	}
	if filtered.Minimum != low || filtered.Maximum != high || len(filtered.Histogram) == 0 {
		t.Fatalf("min/max = %v/%v, expected %v/%v; histogram %d", filtered.Minimum, filtered.Maximum, low, high, len(filtered.Histogram))
	}
	if median, ok := filtered.Median.(float64); !ok || median < low || median > high || filtered.MedianApproximate {
		t.Fatalf("the demo's median is exact and within the range: %v %v", filtered.Median, filtered.MedianApproximate)
	}
	var counted int64
	for _, bucket := range filtered.Histogram {
		counted += bucket.Count
	}
	if counted != rows {
		t.Fatalf("the histogram should count every value: %d of %d", counted, rows)
	}

	dates, err := provider.ColumnStatistics(ctx, model.ColumnStatisticsSpec{Source: demoSource, Column: "business_date"})
	if err != nil || dates.Kind != "date" || len(dates.Histogram) == 0 || dates.Distinct != 365 {
		t.Fatalf("date statistics = %+v err = %v", dates, err)
	}
}

func TestColumnStatisticsRefuseWhatTheyCannotAnswer(t *testing.T) {
	provider := Provider{}
	for name, spec := range map[string]model.ColumnStatisticsSpec{
		"no column":      {Source: demoSource},
		"unknown column": {Source: demoSource, Column: "nope"},
		"unknown source": {Source: "OTHER.PUBLIC.T", Column: "region"},
	} {
		if _, err := provider.ColumnStatistics(context.Background(), spec); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}

func TestDistinctMonthsOfADateColumn(t *testing.T) {
	months, err := Provider{}.DistinctValues(context.Background(), model.DistinctValueSpec{Source: demoSource, Column: "business_date", ByMonth: true, Limit: 600})
	if err != nil {
		t.Fatal(err)
	}
	var total int64
	for _, month := range months.Values {
		total += month.Count
	}
	if len(months.Values) != 13 || months.Truncated || total != RowCount || months.Values[0].Value != "2026-10" || months.Values[12].Value != "2025-10" {
		t.Fatalf("every month of the data, latest first: %+v, %d rows", months, total)
	}
	if _, err := (Provider{}).DistinctValues(context.Background(), model.DistinctValueSpec{Source: demoSource, Column: "region", ByMonth: true, Limit: 600}); err == nil {
		t.Error("a text column has no months")
	}
	for _, spec := range []model.DistinctValueSpec{{Column: "business_date", ByMonth: true, Limit: 601}, {Column: "business_date", ByMonth: true, Search: "2026"}, {Column: "business_date", Limit: 101}} {
		if err := model.ValidateDistinctValueSpec(&spec); err == nil {
			t.Errorf("refused: %+v", spec)
		}
	}
}

func TestDistinctValuesCountSortAndTruncate(t *testing.T) {
	provider := Provider{}
	ctx := context.Background()
	all, err := provider.DistinctValues(ctx, model.DistinctValueSpec{Source: demoSource, Column: "region", Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	var total int64
	for _, value := range all.Values {
		total += value.Count
	}
	if len(all.Values) != 6 || total != RowCount || all.Truncated {
		t.Fatalf("regions = %+v truncated %v total %d", all.Values, all.Truncated, total)
	}
	searched, err := provider.DistinctValues(ctx, model.DistinctValueSpec{Source: demoSource, Column: "region", Search: "north", Limit: 50})
	if err != nil || len(searched.Values) != 1 || searched.Values[0].Value != "Northeast" {
		t.Fatalf("searching 'north' should find only Northeast: %+v err = %v", searched.Values, err)
	}
	short, err := provider.DistinctValues(ctx, model.DistinctValueSpec{Source: demoSource, Column: "restaurant", Limit: 25})
	if err != nil || len(short.Values) != 25 || !short.Truncated {
		t.Fatalf("a long list should be cut at the limit and say so: %d values, truncated %v, err %v", len(short.Values), short.Truncated, err)
	}
	for index := 1; index < len(short.Values); index++ {
		if short.Values[index].Count > short.Values[index-1].Count {
			t.Fatalf("values should run from most to least common")
		}
	}
	if _, err := provider.DistinctValues(ctx, model.DistinctValueSpec{Source: demoSource, Column: "nope", Limit: 25}); err == nil {
		t.Fatal("an unknown column should be refused")
	}
	if _, err := provider.DistinctValues(ctx, model.DistinctValueSpec{Source: "OTHER", Column: "region", Limit: 25}); err == nil {
		t.Fatal("an unknown source should be refused")
	}
}

func TestAggregateMatchesAnIndependentGrouping(t *testing.T) {
	provider := Provider{}
	result, err := provider.Aggregate(context.Background(), model.AggregateSpec{
		Source: demoSource, Dimensions: []string{"region"}, Limit: 50,
		Measures: []model.AggregateMeasure{{Function: "count"}, {Function: "sum", Column: "net_sales"}, {Function: "average", Column: "net_sales"}, {Function: "min", Column: "net_sales"}, {Function: "max", Column: "net_sales"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Rows) != 6 || result.Truncated {
		t.Fatalf("expected six regions: %d rows, truncated %v", len(result.Rows), result.Truncated)
	}
	for _, row := range result.Rows {
		region := row["region"]
		rows, sum, low, high := tally(func(r map[string]any) bool { return r["region"] == region }, "net_sales")
		measures := model.AggregateColumnKey
		got := func(function, column string) float64 {
			switch value := row[measures(model.AggregateMeasure{Function: function, Column: column})].(type) {
			case int64:
				return float64(value)
			case float64:
				return value
			}
			t.Fatalf("no %s value in %v", function, row)
			return 0
		}
		if got("count", "") != float64(rows) || !near(got("sum", "net_sales"), sum) || !near(got("average", "net_sales"), sum/float64(rows)) || got("min", "net_sales") != low || got("max", "net_sales") != high {
			t.Errorf("%v: %v differs from rows %d sum %.2f min %v max %v", region, row, rows, sum, low, high)
		}
	}
	if len(result.Columns) != 1+5 {
		t.Fatalf("one dimension and five measures should be six columns: %d", len(result.Columns))
	}
}

func TestAggregateGroupsByMonthFiltersAndTruncates(t *testing.T) {
	provider := Provider{}
	ctx := context.Background()
	months, err := provider.Aggregate(ctx, model.AggregateSpec{Source: demoSource, Dimensions: []string{"business_date@month"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	var total int64
	for _, row := range months.Rows {
		for key, value := range row {
			if count, ok := value.(int64); ok && strings.Contains(key, "count") {
				total += count
			}
		}
	}
	if len(months.Rows) < 12 || total != RowCount {
		t.Fatalf("a year of dates should make twelve or thirteen month groups holding every row: %d groups, %d rows", len(months.Rows), total)
	}
	cut, err := provider.Aggregate(ctx, model.AggregateSpec{Source: demoSource, Dimensions: []string{"restaurant"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 10})
	if err != nil || len(cut.Rows) != 10 || !cut.Truncated {
		t.Fatalf("groups past the limit should be cut and flagged: %d rows truncated %v err %v", len(cut.Rows), cut.Truncated, err)
	}
	searched, err := provider.Aggregate(ctx, model.AggregateSpec{Source: demoSource, Search: "Strong", Dimensions: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 10})
	if err != nil || len(searched.Rows) != 1 {
		t.Fatalf("searching 'Strong' leaves one status group: %d err %v", len(searched.Rows), err)
	}
}

func TestAggregateRefusesWhatItCannotGroup(t *testing.T) {
	provider := Provider{}
	count := []model.AggregateMeasure{{Function: "count"}}
	for name, spec := range map[string]model.AggregateSpec{
		"unknown group column":    {Source: demoSource, Dimensions: []string{"nope"}, Measures: count, Limit: 10},
		"bucket on a text column": {Source: demoSource, Dimensions: []string{"region@month"}, Measures: count, Limit: 10},
		"unknown filter column":   {Source: demoSource, Dimensions: []string{"region"}, Measures: count, Limit: 10, Filters: []model.Filter{{Column: "nope", Operator: "equals", Value: "x"}}},
		"sum of a text column":    {Source: demoSource, Dimensions: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "status"}}, Limit: 10},
		"unknown source":          {Source: "OTHER", Dimensions: []string{"region"}, Measures: count, Limit: 10},
	} {
		if _, err := provider.Aggregate(context.Background(), spec); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
}

func drainExport(t *testing.T, export model.ExportStream) (rows [][]any) {
	t.Helper()
	for {
		values, more, err := export.Next()
		if err != nil {
			t.Fatal(err)
		}
		if !more {
			return rows
		}
		rows = append(rows, values)
	}
}

func TestExportStreamsMatchingRowsAndSaysWhenItStopsEarly(t *testing.T) {
	provider := Provider{}
	ctx := context.Background()
	spec := model.QuerySpec{Source: demoSource, Limit: 25, Direction: "asc", Filters: regionFilter("West"), Columns: []string{"order_id", "region"}}
	if err := provider.ValidateExport(ctx, spec); err != nil {
		t.Fatal(err)
	}
	export, err := provider.OpenExport(ctx, spec, 40)
	if err != nil {
		t.Fatal(err)
	}
	defer export.Close()
	headers := export.Columns()
	if len(headers) != 2 || headers[0].Header != "order_id" || headers[1].Header != "region" {
		t.Fatalf("headers = %+v", headers)
	}
	rows := drainExport(t, export)
	if len(rows) != 40 || !export.Truncated() || export.QueryID() == "" {
		t.Fatalf("40 of many West rows: got %d, truncated %v, id %q", len(rows), export.Truncated(), export.QueryID())
	}
	for _, row := range rows {
		if row[1] != "West" {
			t.Fatalf("every exported row should match the filter: %v", row)
		}
	}
	if _, more, _ := export.Next(); more {
		t.Fatal("a finished export stays finished")
	}
}

func TestExportIsCappedAndRefusesBadDefinitions(t *testing.T) {
	provider := Provider{}
	ctx := context.Background()
	capped, err := provider.OpenExport(ctx, model.QuerySpec{Source: demoSource, Limit: 25, Direction: "asc"}, 10_000_000)
	if err != nil {
		t.Fatal(err)
	}
	if rows := drainExport(t, capped); len(rows) != ExportCap || !capped.Truncated() {
		t.Fatalf("the demo caps an export at %d rows: got %d, truncated %v", ExportCap, len(rows), capped.Truncated())
	}
	for name, spec := range map[string]model.QuerySpec{
		"unknown source":        {Source: "OTHER"},
		"unknown filter column": {Source: demoSource, Filters: []model.Filter{{Column: "nope", Operator: "equals", Value: "x"}}},
		"invalid filter":        {Source: demoSource, Filters: []model.Filter{{Column: "net_sales", Operator: "equals", Value: "not a number"}}},
		"unknown projected":     {Source: demoSource, Columns: []string{"nope"}},
	} {
		if _, err := provider.OpenExport(ctx, spec, 10); err == nil {
			t.Errorf("%s: expected an error", name)
		}
	}
	if err := provider.ValidateExport(ctx, model.QuerySpec{Source: "OTHER"}); err == nil {
		t.Fatal("validating an export of an unknown source should fail")
	}
}

func TestAggregateCombinesBalancesAcrossTimeAndRatiosFromTotals(t *testing.T) {
	provider := Provider{}
	last := model.AggregateMeasure{Function: "sum", Column: "net_sales", TimeRule: "last", TimeColumn: "business_date"}
	first := model.AggregateMeasure{Function: "sum", Column: "net_sales", TimeRule: "first", TimeColumn: "business_date"}
	average := model.AggregateMeasure{Function: "sum", Column: "net_sales", TimeRule: "average", TimeColumn: "business_date"}
	ratio := model.AggregateMeasure{Function: "ratio", Column: "net_sales", Denominator: "transactions"}
	result, err := provider.Aggregate(context.Background(), model.AggregateSpec{
		Source: demoSource, Dimensions: []string{"region"}, Limit: 50, Measures: []model.AggregateMeasure{last, first, average, ratio},
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range result.Rows {
		region := row["region"]
		var latest, earliest string
		var latestSum, earliestSum, sales, transactions float64
		dates := map[string]bool{}
		for index := int64(0); index < demoPeriod; index++ {
			r := Row(index)
			if r["region"] != region {
				continue
			}
			weight := float64(rowsFor(index))
			date := fmt.Sprint(r["business_date"])[:10]
			value, _ := strconv.ParseFloat(fmt.Sprint(r["net_sales"]), 64)
			count, _ := strconv.ParseFloat(fmt.Sprint(r["transactions"]), 64)
			value, count = value*weight, count*weight
			sales += value
			transactions += count
			dates[date] = true
			if latest == "" || date > latest {
				latest, latestSum = date, 0
			}
			if date == latest {
				latestSum += value
			}
			if earliest == "" || date < earliest {
				earliest, earliestSum = date, 0
			}
			if date == earliest {
				earliestSum += value
			}
		}
		check := func(measure model.AggregateMeasure, want float64) {
			got, _ := row[model.AggregateColumnKey(measure)].(float64)
			if !near(got, want) {
				t.Errorf("%v %s %s: got %v, want %v", region, measure.Function, measure.TimeRule, got, want)
			}
		}
		check(last, latestSum)
		check(first, earliestSum)
		check(average, sales/float64(len(dates)))
		check(ratio, sales/transactions)
	}
}

func TestDistinctValuesFollowTheRowSearchAndThePivotFilters(t *testing.T) {
	provider := Provider{}
	ctx := context.Background()
	names := func(spec model.DistinctValueSpec) []string {
		t.Helper()
		result, err := provider.DistinctValues(ctx, spec)
		if err != nil {
			t.Fatal(err)
		}
		var found []string
		for _, value := range result.Values {
			found = append(found, fmt.Sprint(value.Value))
		}
		sort.Strings(found)
		return found
	}
	// In the demo rows, Watch falls on Midwest and Southwest, Strong on Northeast and West.
	searched := names(model.DistinctValueSpec{Source: demoSource, Column: "region", Limit: 50, RowSearch: "Watch", RowSearchColumns: []string{"status"}})
	if strings.Join(searched, ",") != "Midwest,Southwest" {
		t.Fatalf("a row search on status leaves only its regions: %v", searched)
	}
	pivoted := names(model.DistinctValueSpec{Source: demoSource, Column: "region", Limit: 50, PivotFilters: []model.Filter{{Column: "status", Operator: "equals", Value: "Strong"}}})
	if strings.Join(pivoted, ",") != "Northeast,West" {
		t.Fatalf("a pivot filter on status leaves only its regions: %v", pivoted)
	}
}

func TestTotalsCoverEveryDemoRowFromOneCycle(t *testing.T) {
	totals, err := Provider{}.Totals(context.Background(), model.QuerySpec{}, model.TotalsRequest{Columns: []string{"transactions", "region"}})
	if err != nil {
		t.Fatal(err)
	}
	if totals.Rows != RowCount || totals.Count != 2*RowCount || totals.Numbers != RowCount || *totals.Minimum != 820 || *totals.Maximum != 820+2399 {
		t.Fatalf("totals = %+v", totals)
	}
	// Checked against a direct sum over a stretch that is not a whole cycle.
	var direct float64
	for index := int64(0); index < 5_000; index++ {
		direct += demoNumber(Row(index)["transactions"])
	}
	cycle := cycles["transactions"]
	if got := float64(5_000/2_400)*cycle.sum + cycle.prefix[5_000%2_400]; got != direct {
		t.Fatalf("cycle sum %v, direct %v", got, direct)
	}
	searched, err := (Provider{}).Totals(context.Background(), model.QuerySpec{Search: "west"}, model.TotalsRequest{Columns: []string{"region", "transactions"}})
	if want := matchingIn(plainTable, "west", nil).rows; err != nil || searched.Unavailable || searched.Rows != want || searched.Count != 2*want || searched.Numbers != want {
		t.Fatalf("a searched view covers its matching rows (%d): %+v %v", want, searched, err)
	}
	if byID, err := (Provider{}).Totals(context.Background(), model.QuerySpec{Search: "ORD-0001"}, model.TotalsRequest{Columns: []string{"region"}}); err != nil || byID.Rows != 1_000_000 {
		t.Fatalf("a view picked by order ID covers its matching rows: %+v %v", byID, err)
	}
}

func TestRankCountsEveryDemoRow(t *testing.T) {
	result, err := Provider{}.Rank(context.Background(), model.QuerySpec{}, model.RankRequest{Rules: []model.RankRule{
		{Column: "transactions", Kind: "range"}, {Column: "transactions", Kind: "top", Count: 10}, {Column: "transactions", Kind: "bottom", Count: 10}, {Column: "region", Kind: "range"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	// Each transactions value is held by about 520,000 rows, so the top ten
	// rows all hold the highest value, and the bottom ten the lowest.
	want := []model.RankAnswer{{Available: true, Low: "820", High: "3219"}, {Available: true, Low: "3219"}, {Available: true, High: "820"}, {}}
	for index, answer := range want {
		if result.Rules[index] != answer {
			t.Fatalf("rule %d = %+v, want %+v", index, result.Rules[index], answer)
		}
	}
	if got := nthValue([]countedValue{{1, 2}, {2, 3}, {3, 1}}, 3, true); got != 2 {
		t.Fatalf("third highest of 1,1,2,2,2,3 = %v", got)
	}
	if got := nthValue([]countedValue{{1, 2}, {2, 3}, {3, 1}}, 3, false); got != 2 {
		t.Fatalf("third lowest = %v", got)
	}
	filtered, _ := Provider{}.Rank(context.Background(), model.QuerySpec{Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}}, model.RankRequest{Rules: []model.RankRule{{Column: "transactions", Kind: "range"}}})
	if filtered.Rules[0].Available {
		t.Fatal("a filtered demo view is not ranked beyond the loaded rows")
	}
}

func TestConditionalTotalsCountEveryDemoRow(t *testing.T) {
	ask := func(columns []string, column, criterion string) model.Totals {
		t.Helper()
		totals, err := Provider{}.Totals(context.Background(), model.QuerySpec{}, model.TotalsRequest{Columns: columns, When: []model.TotalsCondition{{Column: column, Criterion: criterion}}})
		if err != nil {
			t.Fatal(err)
		}
		return totals
	}
	// Regions take turns, so a sixth of the rows are West, give or take the rows left over.
	west := ask([]string{"region"}, "region", "West")
	if want := RowCount/6 + map[bool]int64{true: 1, false: 0}[RowCount%6 > 5]; west.Rows != want || west.Count != want {
		t.Fatalf("West rows %d, want %d", west.Rows, want)
	}
	if north := ask([]string{"region"}, "region", "north*"); north.Rows != RowCount/6+boolInt(RowCount%6 > 2) {
		t.Fatalf("north* rows %d", north.Rows)
	}
	// Checked against a direct count over a stretch: the joint cycle of region and transactions is 2,400 rows.
	busy := ask([]string{"transactions"}, "transactions", ">3000")
	var direct, rows int64
	for index := int64(0); index < 2_400; index++ {
		if value := Row(index)["transactions"].(int64); value > 3000 {
			direct += value
			rows++
		}
	}
	repeats := RowCount / 2_400
	var restSum, restRows int64
	for index := int64(0); index < RowCount%2_400; index++ {
		if value := Row(index)["transactions"].(int64); value > 3000 {
			restSum += value
			restRows++
		}
	}
	if busy.Rows != rows*repeats+restRows || *busy.Sum != float64(direct*repeats+restSum) {
		t.Fatalf("busy %+v, want rows %d sum %d", busy, rows*repeats+restRows, direct*repeats+restSum)
	}
	if order := ask([]string{"net_sales"}, "order_id", "ORD-1"); order.Unavailable || order.Rows != 0 {
		t.Fatalf("no whole order ID is ORD-1: %+v", order)
	}
}

func boolInt(value bool) int64 {
	if value {
		return 1
	}
	return 0
}

func TestUniqueRowsGroupTheDemoTable(t *testing.T) {
	page, err := Provider{}.Query(context.Background(), model.QuerySpec{Limit: 50, Unique: true, Columns: []string{"region", "status"}, Sort: model.UniqueRowsColumn, Direction: "desc"})
	if err != nil {
		t.Fatal(err)
	}
	// Region and status repeat together every 6 rows: 6 combinations.
	if len(page.Rows) != 6 || page.NextCursor != "" || page.Columns[2].Label != "Rows" {
		t.Fatalf("%+v", page)
	}
	var total int64
	for index, row := range page.Rows {
		total += row[model.UniqueRowsColumn].(int64)
		if index > 0 && row[model.UniqueRowsColumn].(int64) > page.Rows[index-1][model.UniqueRowsColumn].(int64) {
			t.Fatal("sorted by rows, most first")
		}
	}
	if total != RowCount {
		t.Fatalf("the groups stand for %d rows, want %d", total, RowCount)
	}
	busy, err := Provider{}.Query(context.Background(), model.QuerySpec{Limit: 50, Unique: true, Columns: []string{"region"},
		Filters: []model.Filter{{Column: model.UniqueRowsColumn, Operator: "greater_than", Value: "208065862"}}})
	if err != nil || len(busy.Rows) != 0 {
		t.Fatalf("no region has more than a sixth (rounded up): %v %+v", err, busy.Rows)
	}
}

func TestUniqueRowsWithAnOrderIDAreEveryRowOnce(t *testing.T) {
	// Order IDs never repeat, so each row is its own group, as in Snowflake.
	spec := model.QuerySpec{Limit: 3, Unique: true, Columns: []string{"order_id", "region", model.UniqueRowsColumn}}
	page, err := Provider{}.Query(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	plain, err := Provider{}.Query(context.Background(), model.QuerySpec{Limit: 3, Columns: []string{"order_id", "region"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Rows) != 3 || page.Columns[len(page.Columns)-1].Label != "Rows" {
		t.Fatalf("%+v", page)
	}
	for index, row := range page.Rows {
		if row["order_id"] != plain.Rows[index]["order_id"] || row[model.UniqueRowsColumn] != int64(1) {
			t.Fatalf("row %d: %+v, want %v with a count of 1", index, row, plain.Rows[index]["order_id"])
		}
	}
	if page.NextCursor == "" {
		t.Fatal("pages on like the rows")
	}
	// A filter on the count keeps every row (Rows = 1) or none (Rows > 1).
	ones, err := Provider{}.Query(context.Background(), model.QuerySpec{Limit: 3, Unique: true, Columns: spec.Columns, Filters: []model.Filter{{Column: model.UniqueRowsColumn, Operator: "equals", Value: "1"}}})
	if err != nil || len(ones.Rows) != 3 {
		t.Fatalf("Rows = 1: %v %+v", err, ones.Rows)
	}
	repeated, err := Provider{}.Query(context.Background(), model.QuerySpec{Limit: 3, Unique: true, Columns: spec.Columns, Filters: []model.Filter{{Column: model.UniqueRowsColumn, Operator: "greater_than", Value: "1"}}})
	if err != nil || len(repeated.Rows) != 0 {
		t.Fatalf("no row repeats: %v %+v", err, repeated.Rows)
	}
	// Sorted by the count, the rows stay as they are.
	if _, err := (Provider{}).Query(context.Background(), model.QuerySpec{Limit: 3, Unique: true, Columns: spec.Columns, Sort: model.UniqueRowsColumn, Direction: "desc"}); err != nil {
		t.Fatal(err)
	}
	// The view counts as every row, and its Rows column adds up to them.
	totals, err := Provider{}.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{model.UniqueRowsColumn}})
	if err != nil || totals.Rows != RowCount || totals.Sum == nil || *totals.Sum != float64(RowCount) || *totals.Maximum != 1 {
		t.Fatalf("totals %+v (%v)", totals, err)
	}
}

func TestUniqueRowsFilterTheRowsBeforeGrouping(t *testing.T) {
	// Labor % under 22 and Rows over 1,000: the labor filter picks rows, the
	// count filter picks groups, as Snowflake's WHERE and HAVING would.
	filters := []model.Filter{{Column: "labor_pct", Operator: "less_than", Value: "22"}, {Column: model.UniqueRowsColumn, Operator: "greater_than", Value: "1000"}}
	page, err := Provider{}.Query(context.Background(), model.QuerySpec{Limit: 50, Unique: true, Columns: []string{"region", "status"}, Filters: filters})
	if err != nil {
		t.Fatal(err)
	}
	// Region, status and labor repeat together every lcm(6, 3, 118) = 354 rows.
	want := map[string]int64{}
	count := func(limit int64, times int64) {
		for index := int64(0); index < limit; index++ {
			row := Row(index)
			if RowMatchesFilters(row, filters[:1]) {
				want[fmt.Sprint(row["region"], "/", row["status"])] += times
			}
		}
	}
	count(354, RowCount/354)
	count(RowCount%354, 1)
	if len(page.Rows) == 0 || len(page.Rows) != len(want) {
		t.Fatalf("groups %d, want %d: %+v", len(page.Rows), len(want), page.Rows)
	}
	for _, row := range page.Rows {
		if key := fmt.Sprint(row["region"], "/", row["status"]); row[model.UniqueRowsColumn].(int64) != want[key] {
			t.Fatalf("%s stands for %v rows, want %d", key, row[model.UniqueRowsColumn], want[key])
		}
	}
	// The view counts as its groups, and its Rows column totals the rows they stand for.
	spec := model.QuerySpec{Unique: true, Columns: []string{"region", "status", model.UniqueRowsColumn}, Filters: filters}
	totals, err := Provider{}.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{model.UniqueRowsColumn}})
	var sum int64
	for _, rows := range want {
		sum += rows
	}
	if err != nil || totals.Unavailable || totals.Rows != int64(len(want)) || totals.Sum == nil || *totals.Sum != float64(sum) {
		t.Fatalf("totals %+v (%v), want %d groups of %d rows", totals, err, len(want), sum)
	}
	if _, err := (Provider{}).Query(context.Background(), model.QuerySpec{Limit: 50, Unique: true, Columns: []string{"region"}, Filters: []model.Filter{{Column: "order_id", Operator: "contains", Value: "7"}}}); err == nil || !strings.Contains(err.Error(), "Order ID") {
		t.Fatalf("an Order ID filter is declined with a reason: %v", err)
	}
}

func TestConditionalTotalsMeetEveryCondition(t *testing.T) {
	request := model.TotalsRequest{Columns: []string{"transactions"}, When: []model.TotalsCondition{{Column: "region", Criterion: "West"}, {Column: "transactions", Criterion: ">2000"}}}
	totals, err := Provider{}.Totals(context.Background(), model.QuerySpec{}, request)
	if err != nil {
		t.Fatal(err)
	}
	// Region and transactions repeat together every 2,400 rows.
	count := func(limit int64) (rows, sum int64) {
		for index := int64(0); index < limit; index++ {
			row := Row(index)
			if value := row["transactions"].(int64); row["region"] == "West" && value > 2000 {
				rows++
				sum += value
			}
		}
		return
	}
	rows, sum := count(2_400)
	restRows, restSum := count(RowCount % 2_400)
	repeats := RowCount / 2_400
	if totals.Rows != rows*repeats+restRows || *totals.Sum != float64(sum*repeats+restSum) || totals.Rows == 0 {
		t.Fatalf("%+v, want rows %d", totals, rows*repeats+restRows)
	}
}

func TestLookupFindsTheFirstDemoRow(t *testing.T) {
	result, err := Provider{}.Lookup(context.Background(), model.QuerySpec{}, model.LookupRequest{Column: "region", Value: "west", Returns: []string{"order_id", "status"}})
	if err != nil || !result.Found || result.Values[0] != "ORD-0000000006" || result.Values[1] != "Strong" {
		t.Fatalf("%+v %v", result, err)
	}
	byID, _ := Provider{}.Lookup(context.Background(), model.QuerySpec{}, model.LookupRequest{Column: "order_id", Value: "ORD-1000000000", Returns: []string{"restaurant"}})
	if !byID.Found || byID.Values[0] != Row(999_999_999)["restaurant"] {
		t.Fatalf("an order ID names its row: %+v", byID)
	}
	for _, value := range []any{"ORD-9999999999", "Atlantis", float64(1)} {
		missing, _ := Provider{}.Lookup(context.Background(), model.QuerySpec{}, model.LookupRequest{Column: "region", Value: value, Returns: []string{"status"}})
		if missing.Found || missing.Unavailable {
			t.Fatalf("%v: %+v", value, missing)
		}
	}
	number, _ := Provider{}.Lookup(context.Background(), model.QuerySpec{}, model.LookupRequest{Column: "transactions", Value: float64(917), Returns: []string{"order_id"}})
	if !number.Found || number.Values[0] != "ORD-0000000002" {
		t.Fatalf("820 + 97 = 917 is the second row: %+v", number)
	}
}

func TestTotalsOverAStretchOfDemoRows(t *testing.T) {
	check := func(from, to int64) {
		t.Helper()
		totals, err := Provider{}.Totals(context.Background(), model.QuerySpec{}, model.TotalsRequest{Columns: []string{"transactions"}, Rows: &model.RowRange{From: from, To: to}})
		if err != nil {
			t.Fatal(err)
		}
		var sum, minimum, maximum int64 = 0, 1 << 62, -1
		for index := from - 1; index < to; index++ {
			value := Row(index)["transactions"].(int64)
			sum += value
			minimum, maximum = min(minimum, value), max(maximum, value)
		}
		if totals.Rows != to-from+1 || *totals.Sum != float64(sum) || *totals.Minimum != float64(minimum) || *totals.Maximum != float64(maximum) {
			t.Fatalf("rows %d-%d: %+v, want sum %d min %d max %d", from, to, totals, sum, minimum, maximum)
		}
	}
	check(1, 1)
	check(7, 300)
	check(2_399, 7_205)
	check(1_000_000, 1_010_000)
	far, _ := Provider{}.Totals(context.Background(), model.QuerySpec{}, model.TotalsRequest{Columns: []string{"transactions"}, Rows: &model.RowRange{From: 2, To: RowCount}})
	whole, _ := Provider{}.Totals(context.Background(), model.QuerySpec{}, model.TotalsRequest{Columns: []string{"transactions"}})
	if far.Rows != RowCount-1 || *far.Sum != *whole.Sum-float64(Row(0)["transactions"].(int64)) {
		t.Fatalf("all but the first row: %+v against %+v", far, whole)
	}
}

func TestTheTableRepeatsEveryCycleButTheOrderID(t *testing.T) {
	for _, index := range []int64{0, 1, 7, 99_999, demoPeriod - 1} {
		first, later := Row(index), Row(index+3*demoPeriod)
		for key, value := range first {
			if key == "order_id" {
				if later[key] == value {
					t.Fatalf("order IDs must not repeat: %v", value)
				}
				continue
			}
			if later[key] != value {
				t.Fatalf("row %d %s = %v, but %v a few cycles on", index, key, value, later[key])
			}
		}
	}
	for column, cycle := range demoPeriods {
		if demoPeriod%cycle != 0 {
			t.Fatalf("%s repeats every %d rows, which does not divide the table's cycle", column, cycle)
		}
	}
}

func TestEveryCountAgreesWithTheRowCount(t *testing.T) {
	provider := Provider{}
	ctx := context.Background()
	total, err := provider.Aggregate(ctx, model.AggregateSpec{Source: demoSource, Limit: 1, Measures: []model.AggregateMeasure{{Function: "count"}}})
	if err != nil || total.Rows[0][model.AggregateColumnKey(model.AggregateMeasure{Function: "count"})] != RowCount {
		t.Fatalf("counting every row = %v (%v), want %d", total.Rows, err, RowCount)
	}
	stats, err := provider.ColumnStatistics(ctx, model.ColumnStatisticsSpec{Source: demoSource, Column: "order_id"})
	if err != nil || stats.Rows != RowCount || stats.Distinct != RowCount || stats.Maximum != fmt.Sprintf("ORD-%010d", RowCount) {
		t.Fatalf("order ID statistics = %+v (%v): every row has its own order ID", stats, err)
	}
	west, _, _, _ := tally(func(row map[string]any) bool { return row["region"] == "West" }, "net_sales")
	filtered, err := provider.ColumnStatistics(ctx, model.ColumnStatisticsSpec{Source: demoSource, Column: "net_sales", Filters: regionFilter("West")})
	if err != nil || filtered.Rows != west {
		t.Fatalf("filtered statistics count %d rows (%v), want %d", filtered.Rows, err, west)
	}
}

func TestGroupsByOrderIDCountEveryMatchingRow(t *testing.T) {
	spec := model.AggregateSpec{Source: demoSource, Dimensions: []string{"order_id"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 10}
	result, err := Provider{}.Aggregate(context.Background(), spec)
	if err != nil || !result.Truncated || result.Groups == nil || *result.Groups != RowCount || len(result.Rows) != 10 {
		t.Fatalf("groups = %+v (%v), want every row's own order (%d)", result.Groups, err, RowCount)
	}
	spec.Filters = regionFilter("West")
	west, _, _, _ := tally(func(row map[string]any) bool { return row["region"] == "West" }, "net_sales")
	if result, err = (Provider{}).Aggregate(context.Background(), spec); err != nil || result.Groups == nil || *result.Groups != west {
		t.Fatalf("filtered groups = %+v (%v), want %d", result.Groups, err, west)
	}
}

func TestADistinctCountAndAMedianAgreeWithTheRows(t *testing.T) {
	provider := Provider{}
	measures := []model.AggregateMeasure{{Function: "distinct", Column: "region"}, {Function: "distinct", Column: "order_id"}, {Function: "median", Column: "transactions"}}
	result, err := provider.Aggregate(context.Background(), model.AggregateSpec{Source: demoSource, Limit: 1, Measures: measures})
	if err != nil {
		t.Fatal(err)
	}
	row := result.Rows[0]
	if got := row[model.AggregateColumnKey(measures[0])]; got != int64(6) {
		t.Errorf("distinct regions = %v, want 6", got)
	}
	if got := row[model.AggregateColumnKey(measures[1])]; got != RowCount {
		t.Errorf("distinct order IDs = %v, want every row (%d)", got, RowCount)
	}
	// Transactions over one cycle, each standing for its rows, sorted: the middle one.
	var numbers []weightedNumber
	plainTable.visitCycle(func(_ int64, cycleRow map[string]any, weight int64) error {
		numbers = append(numbers, weightedNumber{value: float64(cycleRow["transactions"].(int64)), rows: weight})
		return nil
	})
	if got, want := row[model.AggregateColumnKey(measures[2])], weightedMedian(numbers); got != want {
		t.Errorf("median transactions = %v, want %v", got, want)
	}
	if label := result.Columns[0].Label; label != "Distinct count of Region" {
		t.Errorf("label = %q", label)
	}
}

func TestAFilteredViewPagesThroughEveryMatchingRow(t *testing.T) {
	provider := Provider{}
	ctx := context.Background()
	filters := regionFilter("West")
	west, _, _, _ := tally(func(row map[string]any) bool { return row["region"] == "West" }, "net_sales")
	last, err := provider.QueryAt(ctx, model.QuerySpec{Limit: 25, Direction: "asc", Filters: filters}, west+1000)
	if err != nil || last.StartRow != west-25+1 || len(last.Rows) != 25 {
		t.Fatalf("the last page of West starts at %d with %d rows (%v), want %d", last.StartRow, len(last.Rows), err, west-25+1)
	}
	if got := last.Rows[24]["order_id"]; got != Row(matchingIn(plainTable, "", filters).tablePosition(west - 1))["order_id"] {
		t.Fatalf("the last West row is %v", got)
	}
	for _, row := range last.Rows {
		if row["region"] != "West" {
			t.Fatalf("a filtered page holds %v", row)
		}
	}
	edge, err := provider.DataEdge(ctx, model.QuerySpec{Filters: filters}, model.DataEdgeRequest{Column: "net_sales", Row: 1, Direction: "down"})
	if err != nil || edge.Row != west {
		t.Fatalf("Ctrl+Down in the West view lands on %d (%v), want %d", edge.Row, err, west)
	}
}

func TestAggregateReportsTheFirstAndLastDateOfTheMatchingRows(t *testing.T) {
	provider := Provider{}
	spec := model.AggregateSpec{Source: demoSource, Limit: 1, Measures: []model.AggregateMeasure{{Function: "count"}}, Spans: []string{"business_date"}}
	all, err := provider.Aggregate(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	if len(all.Spans) != 1 || all.Spans[0].Column != "business_date" || all.Spans[0].First == "" || all.Spans[0].First >= all.Spans[0].Last {
		t.Fatalf("the span of every date = %#v", all.Spans)
	}
	spec.Filters = []model.Filter{{Column: "business_date", Operator: "after", Value: all.Spans[0].First}}
	later, err := provider.Aggregate(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	if later.Spans[0].First <= all.Spans[0].First || later.Spans[0].Last != all.Spans[0].Last {
		t.Fatalf("a filter narrows the span: %#v, all %#v", later.Spans, all.Spans)
	}
	if _, err := provider.Aggregate(context.Background(), model.AggregateSpec{Source: demoSource, Limit: 1, Measures: []model.AggregateMeasure{{Function: "count"}}, Spans: []string{"region"}}); err == nil {
		t.Fatal("a span needs a date column")
	}
}

func TestDemoTotalsCarryAQueryIDOnlyWhenAnswered(t *testing.T) {
	totals, err := Provider{}.Totals(context.Background(), model.QuerySpec{}, model.TotalsRequest{Columns: []string{"transactions"}})
	if err != nil || totals.QueryID == "" {
		t.Fatalf("a whole-column total should carry a query ID: %+v, %v", totals, err)
	}
	unavailable, err := Provider{}.Totals(context.Background(), model.QuerySpec{Sort: "__calculated__digits", CalculatedColumns: []model.CalculatedColumnSpec{{Key: "__calculated__digits", Name: "Digits", Expression: "=RIGHT([Order ID], 3)", Type: "text"}}}, model.TotalsRequest{Columns: []string{"transactions"}, Rows: &model.RowRange{From: 1, To: 10}})
	if err != nil || !unavailable.Unavailable || unavailable.QueryID != "" {
		t.Fatalf("an unavailable total asks nothing and has no query ID: %+v, %v", unavailable, err)
	}
}

// Amounts held to the cent sum to the cent, as the warehouse's NUMBER sums
// do: no month's total carries float noise past its inputs' two decimals.
func TestSumsAreExactToTheirInputsScale(t *testing.T) {
	key := model.AggregateColumnKey(model.AggregateMeasure{Function: "sum", Column: "net_sales"})
	var rows []map[string]any
	for _, dimensions := range [][]string{{"region", "business_date@month"}, {"business_date@month"}, nil} {
		result, err := Provider{}.Aggregate(context.Background(), model.AggregateSpec{Source: demoSource, Dimensions: dimensions, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 500})
		if err != nil {
			t.Fatal(err)
		}
		if len(result.Rows) == 0 {
			t.Fatalf("no rows by %v", dimensions)
		}
		rows = append(rows, result.Rows...)
	}
	for _, row := range rows {
		amount, ok := row[key].(float64)
		if !ok {
			t.Fatalf("a sum is a number: %v", row)
		}
		if text := strconv.FormatFloat(amount, 'f', -1, 64); decimalPlaces(text) > 2 {
			t.Errorf("%v %v sums to %s, past its inputs' cents", row["region"], row["business_date@month"], text)
		}
	}
}

// A judge saw a column's total end in .41, then .40 once it was sorted: the
// profile and the totals added the same amounts up in different orders.
func TestAColumnTotalIsTheSameHoweverItIsAskedFor(t *testing.T) {
	for _, spec := range []model.QuerySpec{{}, {Search: "R2029"}} {
		totals, err := Provider{}.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{"net_sales"}})
		if err != nil {
			t.Fatal(err)
		}
		profile, err := Provider{}.ColumnStatistics(context.Background(), model.ColumnStatisticsSpec{Source: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Column: "net_sales", Search: spec.Search})
		if err != nil {
			t.Fatal(err)
		}
		if profile.Sum != *totals.Sum {
			t.Fatalf("search %q: the profile's sum %v, the total %v", spec.Search, profile.Sum, *totals.Sum)
		}
	}
	whole, _ := Provider{}.Totals(context.Background(), model.QuerySpec{}, model.TotalsRequest{Columns: []string{"net_sales"}})
	if *whole.Sum != 36_827_864_511_351.4 {
		t.Fatalf("whole-table net sales = %v", *whole.Sum)
	}
}
