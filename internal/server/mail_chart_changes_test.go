package server

import (
	"slices"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// A chart of two months side by side keeps in an email the change between each
// pair that it shows on screen: bars of nearly equal height say little.
func TestAnEmailedChartOfTwoPeriodsSaysTheChange(t *testing.T) {
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{}, PivotOptions: model.PivotExportOptions{
		Values: []model.PivotExportValue{{}},
		Chart:  &model.PivotExportChart{Type: "bar"},
	}}
	months := map[int][]any{1: {"2026-08-01"}, 2: {"2026-09-01"}}
	across := func(column int) []any { return months[column] }
	chart := &model.ExportChart{Type: "bar", Series: []model.ExportChartSeries{{Column: 1}, {Column: 2}}}
	fields := []string{"business_date@month"}
	if !comparesPeriods(ticket, chart, fields, across) {
		t.Fatal("August beside September")
	}
	if comparesPeriods(ticket, chart, []string{"region"}, across) {
		t.Error("two regions are not two periods")
	}
	months[1], months[2] = months[2], months[1]
	if comparesPeriods(ticket, chart, fields, across) {
		t.Error("a later period first is not a change forwards")
	}

	money := model.ExportColumn{Type: "currency"}
	plan := &mailChartPlan{changes: true, categories: []string{"East", "West", "North"}, series: []mailChartSeries{
		{values: []float64{200, 100, 0}, partial: make([]bool, 3), column: money},
		{values: []float64{194.2, 100, 5}, partial: make([]bool, 3), column: money},
	}}
	if got := plan.changeTexts(); !slices.Equal(got, []string{"−2.9%", "0.0%", ""}) {
		t.Errorf("changes: %q", got)
	}
	plan.series[1].partial[0] = true
	if got := plan.changeTexts(); got != nil {
		t.Errorf("a month so far is not a fall: %q", got)
	}
}
