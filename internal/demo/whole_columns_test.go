package demo

import (
	"context"
	"errors"
	"math"
	"sort"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// TestWholeColumnFunctionsCountEveryRowOfTheTable checks the demo's ranks,
// shares and percentiles against a plain count over one weighted cycle.
func TestWholeColumnFunctionsCountEveryRowOfTheTable(t *testing.T) {
	specs := []model.CalculatedColumnSpec{
		{Key: "rank", Name: "Rank", Expression: "=WITHIN(RANK([Transactions]), [Region])", Type: "number"},
		{Key: "rank_up", Name: "Rank up", Expression: "=RANK.EQ([Transactions], [Transactions], 1)", Type: "number"},
		{Key: "share", Name: "Share", Expression: "=[Transactions] / WITHIN(SUM([Transactions]), [Region])", Type: "percent"},
		{Key: "standing", Name: "Standing", Expression: "=PERCENTRANK([Transactions])", Type: "percent"},
		{Key: "median", Name: "Median", Expression: "=MEDIAN([Transactions])", Type: "number"},
		{Key: "rows", Name: "Rows", Expression: "=COUNT([Transactions])", Type: "number"},
	}
	table, err := tableFor(specs)
	if err != nil {
		t.Fatal(err)
	}
	type entry struct {
		value  float64
		weight int64
	}
	var all []entry
	byRegion := map[string][]entry{}
	if err := plainTable.visitCycle(func(_ int64, row map[string]any, weight int64) error {
		value, _ := asNumber(row["transactions"])
		all = append(all, entry{value, weight})
		region := row["region"].(string)
		byRegion[region] = append(byRegion[region], entry{value, weight})
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	var rows int64
	for _, each := range all {
		rows += each.weight
	}
	if rows != RowCount {
		t.Fatalf("the cycle stands for %d rows, not %d", rows, RowCount)
	}
	for _, index := range []int64{0, 1, 77, demoPeriod - 1, demoPeriod + 5} {
		row := table.row(index)
		value, _ := asNumber(row["transactions"])
		region := row["region"].(string)
		var below, regionSum float64
		regionAbove := 1.0
		for _, each := range all {
			if each.value < value {
				below += float64(each.weight)
			}
		}
		for _, each := range byRegion[region] {
			regionSum += each.value * float64(each.weight)
			if each.value > value {
				regionAbove += float64(each.weight)
			}
		}
		if row["rank"] != regionAbove {
			t.Fatalf("row %d: rank in %s %v, want %v", index, region, row["rank"], regionAbove)
		}
		if row["rank_up"] != below+1 {
			t.Fatalf("row %d: rank smallest first %v, want %v", index, row["rank_up"], below+1)
		}
		if share := row["share"].(float64); math.Abs(share-value/regionSum) > 1e-12 {
			t.Fatalf("row %d: share %v, want %v", index, share, value/regionSum)
		}
		if standing := row["standing"].(float64); math.Abs(standing-below/float64(RowCount-1)) > 1e-12 {
			t.Fatalf("row %d: percent rank %v, want %v", index, standing, below/float64(RowCount-1))
		}
		if row["rows"] != float64(RowCount) {
			t.Fatalf("COUNT %v", row["rows"])
		}
	}
	sort.Slice(all, func(i, j int) bool { return all[i].value < all[j].value })
	middle := func(position int64) float64 {
		var seen int64
		for _, each := range all {
			seen += each.weight
			if seen > position {
				return each.value
			}
		}
		return all[len(all)-1].value
	}
	half := float64(RowCount-1) / 2
	want := middle(int64(math.Floor(half))) + (middle(int64(math.Ceil(half)))-middle(int64(math.Floor(half))))*(half-math.Floor(half))
	if got := table.row(3)["median"]; got != want {
		t.Fatalf("median %v, want %v", got, want)
	}
}

func TestWholeColumnFunctionsInTheDemoSayWhatTheyCannotRead(t *testing.T) {
	_, err := tableFor([]model.CalculatedColumnSpec{{Key: "x", Name: "X", Expression: "=RANK([Order ID])", Type: "number"}})
	var shown model.ShownError
	if !errors.As(err, &shown) || shown.Message != "In the demo, RANK can't read the order ID, which differs on every row" {
		t.Fatalf("got %v", err)
	}
	if _, err := tableFor([]model.CalculatedColumnSpec{{Key: "x", Name: "X", Expression: "=RANK([Transactions] + 1)", Type: "number"}}); err == nil {
		t.Fatal("RANK reads a column")
	}
}

// TestSharesOfAGroupAddUpInAPivot sums a share of each region's total by
// region: tiny shares (written with an exponent) are not rounded away.
func TestSharesOfAGroupAddUpInAPivot(t *testing.T) {
	specs := []model.CalculatedColumnSpec{
		{Key: "__calculated__share", Name: "Share", Expression: "=[Net sales] / WITHIN(SUM([Net sales]), [Region])", Type: "percent"},
		{Key: "__calculated__band", Name: "Band", Expression: `=IF([Net sales] < 25000, "Band 1", IF([Net sales] < 35000, "Band 2", "Band 3"))`, Type: "text"},
	}
	sum := model.AggregateMeasure{Function: "sum", Column: "__calculated__share"}
	result, err := Provider{}.Aggregate(context.Background(), model.AggregateSpec{CalculatedColumns: specs, Dimensions: []string{"region", "__calculated__band"}, Limit: 100, Measures: []model.AggregateMeasure{sum}})
	if err != nil {
		t.Fatal(err)
	}
	// Each region by band: parts of the region (a band's share of pay), adding up to it.
	byRegion := map[string]float64{}
	for _, row := range result.Rows {
		share, ok := row[model.AggregateColumnKey(sum)].(float64)
		if !ok || share <= 0 || share >= 1 {
			t.Fatalf("a band's share of its region is a part of it: %v %v = %v", row["region"], row["__calculated__band"], row[model.AggregateColumnKey(sum)])
		}
		byRegion[row["region"].(string)] += share
	}
	if len(byRegion) == 0 {
		t.Fatal("no regions")
	}
	for region, total := range byRegion {
		if math.Abs(total-1) > 1e-6 {
			t.Fatalf("%s's shares add up to %v, not the whole region", region, total)
		}
	}
	if places := decimalPlaces("1.5e-09"); places <= 6 {
		t.Fatalf("a number with an exponent has no usual scale: %d", places)
	}
}

func TestNtileDealsRowsIntoGroupsByTheirPlaceInOrder(t *testing.T) {
	table, err := tableFor([]model.CalculatedColumnSpec{
		{Key: "quartile", Name: "Quartile", Expression: "=NTILE([Transactions], 4)", Type: "number"},
		// The number of groups first, as SQL writes it, is the same.
		{Key: "quartile_sql", Name: "Quartile SQL", Expression: "=NTILE(4, [Transactions])", Type: "number"},
		{Key: "rank_up", Name: "Rank up", Expression: "=RANK([Transactions], 1)", Type: "number"},
	})
	if err != nil {
		t.Fatal(err)
	}
	seen := map[float64]bool{}
	for _, index := range []int64{0, 1, 77, 5_000, demoPeriod - 1, demoPeriod + 5} {
		row := table.row(index)
		quartile, ok := row["quartile"].(float64)
		if !ok || quartile < 1 || quartile > 4 {
			t.Fatalf("row %d: quartile %v", index, row["quartile"])
		}
		if row["quartile_sql"] != row["quartile"] {
			t.Fatalf("row %d: NTILE(4, [Transactions]) %v, NTILE([Transactions], 4) %v", index, row["quartile_sql"], row["quartile"])
		}
		// The rank's place among every row, smallest first, sets the group.
		want := math.Floor((row["rank_up"].(float64)-1)*4/float64(RowCount)) + 1
		if quartile != want {
			t.Fatalf("row %d: quartile %v, want %v", index, quartile, want)
		}
		seen[quartile] = true
	}
	if len(seen) < 2 {
		t.Fatalf("rows fall in more than one quartile: %v", seen)
	}
}

func TestSumifCountsOnlyTheRowsMeetingItsCriterion(t *testing.T) {
	table, err := tableFor([]model.CalculatedColumnSpec{
		{Key: "strong", Name: "Strong", Expression: `=COUNTIF([Status], "strong")`, Type: "number"},
		{Key: "all", Name: "All", Expression: `=COUNT([Status])`, Type: "number"},
		{Key: "strong_sales", Name: "Strong sales", Expression: `=SUMIF([Status], "Strong", [Net sales])`, Type: "number"},
		{Key: "not_strong_sales", Name: "Other sales", Expression: `=SUMIF([Status], "<>Strong", [Net sales])`, Type: "number"},
		{Key: "sales", Name: "Sales", Expression: `=SUM([Net sales])`, Type: "number"},
		{Key: "none", Name: "None", Expression: `=SUMIF([Status], "Closed", [Net sales])`, Type: "number"},
		{Key: "busy", Name: "Busy", Expression: `=AVERAGEIF([Transactions], ">=1000", [Transactions])`, Type: "number"},
	})
	if err != nil {
		t.Fatal(err)
	}
	row := table.row(0)
	strong, all := row["strong"].(float64), row["all"].(float64)
	// One status in three, matched without case.
	if strong <= 0 || strong >= all {
		t.Fatalf("strong rows %v of %v", strong, all)
	}
	split := row["strong_sales"].(float64) + row["not_strong_sales"].(float64)
	if math.Abs(split-row["sales"].(float64)) > 1e-6*math.Abs(row["sales"].(float64)) {
		t.Fatalf("the rows that match and the rows that don't add up to all: %v vs %v", split, row["sales"])
	}
	if row["none"] != 0.0 {
		t.Fatalf("a total of no rows is 0: %v", row["none"])
	}
	if busy, ok := row["busy"].(float64); !ok || busy < 1000 {
		t.Fatalf("the average of the rows with 1,000 or more transactions: %v", row["busy"])
	}
}

func TestCountifsCountsTheRowsMeetingEveryCondition(t *testing.T) {
	table, err := tableFor([]model.CalculatedColumnSpec{
		{Key: "both", Name: "Both", Expression: `=COUNTIFS([Region], [Region], [Transactions], ">=1000")`, Type: "number"},
		{Key: "peers", Name: "Peers", Expression: `=COUNTIF([Region], [Region])`, Type: "number"},
		{Key: "strong", Name: "Strong", Expression: `=COUNTIF([Transactions], ">=1000")`, Type: "number"},
		{Key: "crossed", Name: "Crossed", Expression: `=COUNTIFS([Status], "Strong", [Status], "<>Strong")`, Type: "number"},
	})
	if err != nil {
		t.Fatal(err)
	}
	row := table.row(0)
	both := row["both"].(float64)
	if both <= 0 || both >= row["peers"].(float64) || both >= row["strong"].(float64) {
		t.Fatalf("%v of %v in the region and %v strong", both, row["peers"], row["strong"])
	}
	if row["crossed"] != 0.0 {
		t.Fatalf("conditions that cannot both hold count nothing: %v", row["crossed"])
	}
}
