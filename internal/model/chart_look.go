package model

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"unicode/utf8"
)

// ChartPalettes are the palettes a chart's series may be drawn in besides the
// standard one, and ChartSeriesColours the colours one series may be given, by
// the names the browser saves (web/chart-model.js).
var (
	ChartPalettes      = []string{"cool", "warm", "blues"}
	ChartSeriesColours = []string{"blue", "orange", "teal", "amber", "pink", "green", "violet", "red", "grey"}
)

// MaximumChartSeriesColours is how many series of a chart have a colour of
// their own.
const MaximumChartSeriesColours = 8

// ChartLook is how a chart is drawn beyond what it plots: its colours, the
// bounds of its axes, the title of the one at the right, and its trendline.
type ChartLook struct {
	Palette string `json:"palette,omitempty"`
	// SeriesColors are the colours chosen for single series (or slices), by
	// place; an empty one takes its palette's.
	SeriesColors []string `json:"seriesColors,omitempty"`
	AxisMin      *float64 `json:"axisMin,omitempty"`
	AxisMax      *float64 `json:"axisMax,omitempty"`
	RightTitle   string   `json:"rightTitle,omitempty"`
	RightMin     *float64 `json:"rightMin,omitempty"`
	RightMax     *float64 `json:"rightMax,omitempty"`
	// Trendline draws a straight line through each series' values.
	Trendline bool `json:"trendline,omitempty"`
}

func (look *ChartLook) validate(chartType string) error {
	if look.Palette != "" && !slices.Contains(ChartPalettes, look.Palette) {
		return errors.New("a chart's palette is cool, warm or blues")
	}
	if len(look.SeriesColors) > MaximumChartSeriesColours {
		return fmt.Errorf("a chart has colours for at most %d series", MaximumChartSeriesColours)
	}
	for _, colour := range look.SeriesColors {
		if colour != "" && !slices.Contains(ChartSeriesColours, colour) {
			return errors.New("a series' colour is one of the chart's named colours")
		}
	}
	for _, bounds := range [][2]*float64{{look.AxisMin, look.AxisMax}, {look.RightMin, look.RightMax}} {
		for _, bound := range bounds {
			if bound != nil && (math.IsNaN(*bound) || math.IsInf(*bound, 0)) {
				return errors.New("an axis's minimum and maximum are numbers")
			}
		}
		if bounds[0] != nil && bounds[1] != nil && *bounds[0] >= *bounds[1] {
			return errors.New("an axis's minimum must be below its maximum")
		}
	}
	look.RightTitle = strings.TrimSpace(look.RightTitle)
	if utf8.RuneCountInString(look.RightTitle) > MaximumChartAxisTitle {
		return fmt.Errorf("an axis title may be at most %d characters", MaximumChartAxisTitle)
	}
	if look.Trendline && chartType != "bar" && chartType != "line" {
		return errors.New("only a bar or line chart draws a trendline")
	}
	return nil
}
