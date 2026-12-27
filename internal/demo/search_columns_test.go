package demo

import (
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestRowMatchesOnlyTheChosenColumns(t *testing.T) {
	row := map[string]any{"region": "West", "name": "Alpha"}
	if !rowMatches(row, "west", nil) || !rowMatches(row, "alpha", nil) {
		t.Fatal("no chosen columns searches every column")
	}
	if rowMatches(row, "west", []string{"name"}) {
		t.Fatal("west is not in the chosen column")
	}
	if !rowMatches(row, "alp", []string{"name"}) {
		t.Fatal("alpha is in the chosen column")
	}
	if rowMatches(row, "alp", []string{"missing"}) {
		t.Fatal("a missing column matches nothing")
	}
}

// firstrun (round 32): the search arrow said the demo searches its first text
// columns, but numbers match too.
func TestADemoPageSaysItsSearchReadsEveryColumn(t *testing.T) {
	for _, spec := range []model.QuerySpec{{Limit: 5}, {Limit: 5, Sort: "net_sales"}, {Source: targetsSource.Identifier, Limit: 5}} {
		page, err := Provider{}.Query(t.Context(), spec)
		if err != nil {
			t.Fatal(err)
		}
		if len(page.DefaultSearchColumns) != len(page.AvailableColumns) {
			t.Errorf("%s: searches %v of %d columns", spec.Source, page.DefaultSearchColumns, len(page.AvailableColumns))
		}
	}
}
