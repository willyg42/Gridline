package model

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestAChartsLookIsChecked(t *testing.T) {
	low, high := 1.0, 2.0
	good := ChartLook{Palette: "blues", SeriesColors: []string{"", "grey"}, AxisMin: &low, AxisMax: &high, RightTitle: " Check ", Trendline: true}
	if err := good.validate("line"); err != nil || good.RightTitle != "Check" {
		t.Errorf("%v %q", err, good.RightTitle)
	}
	for name, bad := range map[string]ChartLook{
		"palette":    {Palette: "#ff0000"},
		"colour":     {SeriesColors: []string{"url(x)"}},
		"colours":    {SeriesColors: make([]string, 9)},
		"bounds":     {RightMin: &high, RightMax: &low},
		"long title": {RightTitle: strings.Repeat("x", 61)},
	} {
		if err := bad.validate("bar"); err == nil {
			t.Errorf("%s is refused", name)
		}
	}
	if err := (&ChartLook{Trendline: true}).validate("pie"); err == nil {
		t.Error("a pie has no trendline")
	}
}

// The browser sends a chart's look beside its other fields (exportChart in
// web/app/export.js), and requests with fields the server does not know are
// refused.
func TestAChartsLookIsReadFromTheRequest(t *testing.T) {
	decoder := json.NewDecoder(strings.NewReader(`{"type":"bar","value":0,"lines":[1],"secondary":true,"palette":"cool","seriesColors":["","red"],"axisMin":0,"trendline":true,"rightTitle":"Check","rightMin":10,"rightMax":20}`))
	decoder.DisallowUnknownFields()
	var chart PivotExportChart
	if err := decoder.Decode(&chart); err != nil {
		t.Fatal(err)
	}
	if chart.Palette != "cool" || len(chart.SeriesColors) != 2 || *chart.AxisMin != 0 || !chart.Trendline || chart.RightTitle != "Check" || *chart.RightMin != 10 || *chart.RightMax != 20 {
		t.Errorf("%+v", chart)
	}
}
