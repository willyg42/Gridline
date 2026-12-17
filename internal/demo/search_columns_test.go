package demo

import "testing"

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
