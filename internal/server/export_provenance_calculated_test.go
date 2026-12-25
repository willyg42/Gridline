package server

import (
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestAPivotRecordListsOnlyTheCalculatedColumnsItReads(t *testing.T) {
	columns := []model.CalculatedColumnSpec{
		{Key: "avg_ticket", Name: "Avg ticket", Expression: "=[NET_SALES] / [TRANSACTIONS]"},
		{Key: "band", Name: "Band", Expression: "=IF([margin] > 0.2, \"High\", \"Low\")"},
		{Key: "margin", Name: "Margin", Expression: "=[NET_SALES] * 0.3"},
	}
	names := func(kept []model.CalculatedColumnSpec) []string {
		out := []string{}
		for _, column := range kept {
			out = append(out, column.Key)
		}
		return out
	}
	byRegion := model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, CalculatedColumns: columns}
	if got := names(pivotCalculatedColumns(byRegion)); len(got) != 0 {
		t.Fatalf("a pivot that reads no calculated column lists none: %v", got)
	}
	byBand := byRegion
	byBand.Rows = []string{"band"}
	if got := names(pivotCalculatedColumns(byBand)); len(got) != 2 || got[0] != "band" || got[1] != "margin" {
		t.Fatalf("a grouped calculated column brings the one its formula reads: %v", got)
	}
	filtered := byRegion
	filtered.Filters = []model.Filter{{Column: "avg_ticket", Operator: "greater_than", Value: "10"}}
	if got := names(pivotCalculatedColumns(filtered)); len(got) != 1 || got[0] != "avg_ticket" {
		t.Fatalf("a filtered calculated column is listed: %v", got)
	}
	searched := byRegion
	searched.Search = "west"
	if got := pivotCalculatedColumns(searched); len(got) != 3 {
		t.Fatalf("a search of every column reads every calculated column: %v", names(got))
	}
}
