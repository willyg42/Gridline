package server

import (
	"fmt"
	"image/color"
	"math"
	"slices"

	"github.com/willyg42/gridline/internal/model"
)

// chartPaletteColours are the colours a chart's series are drawn in, in the
// screen's order and its light theme's values (the tokens in web/styles.css;
// a test keeps them the same).
var chartPaletteColours = map[string][]color.RGBA{
	"": {
		{0x25, 0x7d, 0xe0, 0xff}, {0xf4, 0x72, 0x30, 0xff}, {0x00, 0xb8, 0x94, 0xff}, {0xf2, 0xa6, 0x00, 0xff},
		{0xee, 0x7f, 0xac, 0xff}, {0x00, 0x8a, 0x17, 0xff}, {0x6a, 0x4c, 0xe2, 0xff}, {0xec, 0x46, 0x47, 0xff},
	},
	"cool": {
		{0x2e, 0x63, 0x8b, 0xff}, {0x8e, 0x7f, 0xfa, 0xff}, {0x44, 0x9f, 0x76, 0xff}, {0x19, 0x2a, 0x5e, 0xff},
		{0x19, 0x1e, 0xba, 0xff}, {0x09, 0x49, 0x30, 0xff}, {0x59, 0x53, 0xe0, 0xff}, {0x58, 0x84, 0xaf, 0xff},
	},
	"warm": {
		{0xb1, 0x47, 0x1f, 0xff}, {0x8e, 0x3c, 0x68, 0xff}, {0xe2, 0x6f, 0x0c, 0xff}, {0x67, 0x16, 0x59, 0xff},
		{0xdb, 0x63, 0xbe, 0xff}, {0x55, 0x17, 0x09, 0xff}, {0xc2, 0x2b, 0xa6, 0xff}, {0x86, 0x2a, 0x17, 0xff},
	},
	"blues": {
		{0x44, 0x67, 0xe4, 0xff}, {0x22, 0x3b, 0x4a, 0xff}, {0x72, 0x94, 0xaa, 0xff}, {0x03, 0x11, 0x8a, 0xff},
		{0x5e, 0x8e, 0xef, 0xff}, {0x44, 0x53, 0x75, 0xff}, {0x30, 0x42, 0xb7, 0xff}, {0x5d, 0x76, 0x87, 0xff},
	},
}

// chartOtherColour is the neutral of the series past the eighth, and "grey".
var chartOtherColour = color.RGBA{0x76, 0x76, 0x76, 0xff}

// chartColour is the colour of a chart's series (or slice) by its place on
// screen: its own, or its palette's.
func chartColour(look model.ChartLook, place int) color.RGBA {
	if place < len(look.SeriesColors) && look.SeriesColors[place] != "" {
		if at := slices.Index(model.ChartSeriesColours, look.SeriesColors[place]); at >= 0 && at < len(chartPaletteColours[""]) {
			return chartPaletteColours[""][at]
		}
		return chartOtherColour
	}
	colours := chartPaletteColours[look.Palette]
	if place < 0 || place >= len(colours) {
		return chartOtherColour
	}
	return colours[place]
}

// hexColour is a colour as an Excel file writes it.
func hexColour(colour color.RGBA) string {
	return fmt.Sprintf("%02X%02X%02X", colour.R, colour.G, colour.B)
}

// trendEnds fits a straight line (least squares) through a series' values,
// each category a step along, as on screen: the places and values it runs
// between. ok is false with fewer than two values.
func trendEnds(values []float64) (first, last int, from, to float64, ok bool) {
	count, sumX, sumY := 0.0, 0.0, 0.0
	first = -1
	for at, value := range values {
		if math.IsNaN(value) {
			continue
		}
		if first < 0 {
			first = at
		}
		last = at
		count, sumX, sumY = count+1, sumX+float64(at), sumY+value
	}
	if count < 2 {
		return 0, 0, 0, 0, false
	}
	middle, average := sumX/count, sumY/count
	over, under := 0.0, 0.0
	for at, value := range values {
		if !math.IsNaN(value) {
			over += (float64(at) - middle) * (value - average)
			under += (float64(at) - middle) * (float64(at) - middle)
		}
	}
	slope := over / under
	return first, last, average + slope*(float64(first)-middle), average + slope*(float64(last)-middle), true
}
