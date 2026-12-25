package demo

import (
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
	if err := plainTable.visitCycle(false, func(_ int64, row map[string]any, weight int64) error {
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
