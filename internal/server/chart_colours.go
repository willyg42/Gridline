package server

import (
	"fmt"
	"image/color"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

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

// chartColours are the colours of a chart's series (or slices), named in the
// order they have on screen: each its own, or its palette's at the place the
// chart remembers for it. A name it does not know takes its place in the
// list, or the first one free, as on screen (colorsFor in web/chart-model.js).
func chartColours(look model.ChartLook, names []string) []color.RGBA {
	known := map[string]model.ChartSeriesColour{}
	for _, saved := range look.SeriesColors {
		if saved.Name != "" {
			known[saved.Name] = saved
		}
	}
	places := make([]int, len(names))
	taken := map[int]bool{}
	for at, name := range names {
		places[at] = -1
		if saved, ok := known[name]; ok && saved.Place != nil && !taken[*saved.Place] {
			places[at] = *saved.Place
			taken[*saved.Place] = true
		}
	}
	out := make([]color.RGBA, len(names))
	for at, name := range names {
		if places[at] < 0 {
			place := at
			for free := 0; (taken[place] || place >= model.ChartPaletteSize) && free <= model.ChartPaletteSize; free++ {
				place = free
			}
			places[at] = place
			taken[place] = true
		}
		own := known[name].Color
		if len(known) == 0 && at < len(look.SeriesColors) {
			// A chart saved before its colours were named: by place.
			own = look.SeriesColors[at].Color
		}
		out[at] = chartColour(look.Palette, own, places[at])
	}
	return out
}

// chartColour is a series' own colour, a name or a #rrggbb, or its palette's
// at `place`.
func chartColour(palette, own string, place int) color.RGBA {
	if at := slices.Index(model.ChartSeriesColours, own); at >= 0 {
		if at < len(chartPaletteColours[""]) {
			return chartPaletteColours[""][at]
		}
		return chartOtherColour
	}
	if len(own) == 7 && own[0] == '#' {
		if value, err := strconv.ParseUint(own[1:], 16, 24); err == nil {
			return color.RGBA{uint8(value >> 16), uint8(value >> 8), uint8(value), 0xff}
		}
	}
	colours := chartPaletteColours[palette]
	if place < 0 || place >= len(colours) {
		return chartOtherColour
	}
	return colours[place]
}

var otherCount = regexp.MustCompile(`^Other \([\d,]+ items?\)$`)

// seriesColourName is a series' (or slice's) name as the screen has it, by
// which its colour is remembered: a period without "(partial)", a blank as
// the pivot writes it, and Other without its count.
func seriesColourName(name string) string {
	parts := strings.Split(strings.ReplaceAll(name, " (partial)", ""), " · ")
	for at, part := range parts {
		if part == "(blank)" || part == "" {
			parts[at] = "Blank"
		}
	}
	name = strings.Join(parts, " · ")
	if otherCount.MatchString(name) {
		return "Other"
	}
	if runes := []rune(name); len(runes) > 200 {
		return string(runes[:200])
	}
	return name
}

// rowColourName is seriesColourName of a row's label in `field`.
func rowColourName(label any, field string) string {
	if total, ok := label.(totalCell); ok {
		label = total.value
	}
	return seriesColourName(periodLabel(label, field))
}

// hexColour is a colour as an Excel file writes it.
func hexColour(colour color.RGBA) string {
	return fmt.Sprintf("%02X%02X%02X", colour.R, colour.G, colour.B)
}

// trendEnds fits a straight line (least squares) through a series' values,
// each category a step along, as on screen: the places and values it runs
// between. ok is false with fewer than two values. A partial period's value is
// NaN here, as a month with four days in would tilt the line.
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
