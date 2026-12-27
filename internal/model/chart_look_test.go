package model

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestAChartsLookIsChecked(t *testing.T) {
	low, high, place, far := 1.0, 2.0, 2, 8
	good := ChartLook{Palette: "blues", SeriesColors: []ChartSeriesColour{{Name: "West", Color: "grey"}, {Name: "East", Color: "#1a73e8", Place: &place}}, AxisMin: &low, AxisMax: &high, RightTitle: " Check ", Trendline: true}
	if err := good.validate("line"); err != nil || good.RightTitle != "Check" {
		t.Errorf("%v %q", err, good.RightTitle)
	}
	for name, bad := range map[string]ChartLook{
		"palette":    {Palette: "#ff0000"},
		"colour":     {SeriesColors: []ChartSeriesColour{{Color: "url(x)"}}},
		"own colour": {SeriesColors: []ChartSeriesColour{{Name: "West", Color: "#1a73e8;"}}},
		"short hex":  {SeriesColors: []ChartSeriesColour{{Name: "West", Color: "#fff"}}},
		"place":      {SeriesColors: []ChartSeriesColour{{Name: "West", Place: &far}}},
		"unnamed":    {SeriesColors: []ChartSeriesColour{{Name: "West"}, {Color: "red"}}},
		"long name":  {SeriesColors: []ChartSeriesColour{{Name: strings.Repeat("x", 201)}}},
		"colours":    {SeriesColors: make([]ChartSeriesColour, 9)},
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

// A chart scheduled before its colours were named has them by place, as
// plain text; it is read and written back as it was.
func TestAChartsColoursAreNamedOrByPlace(t *testing.T) {
	for _, text := range []string{`["","red"]`, `[{"name":"West","color":"#1a73e8","place":2},{"name":"East","place":0}]`} {
		var look ChartLook
		if err := json.Unmarshal([]byte(`{"seriesColors":`+text+`}`), &look); err != nil {
			t.Fatal(err)
		}
		if err := look.validate("bar"); err != nil {
			t.Error(err)
		}
		if out, err := json.Marshal(look.SeriesColors); err != nil || string(out) != text {
			t.Errorf("%s was written as %s (%v)", text, out, err)
		}
	}
	var look ChartLook
	if err := json.Unmarshal([]byte(`{"seriesColors":[{"name":"West","style":"x"}]}`), &look); err == nil {
		t.Error("a field the server does not know is refused")
	}
}
