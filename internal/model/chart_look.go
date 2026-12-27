package model

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"regexp"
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

const (
	// MaximumChartSeriesColours is how many series a chart remembers colours for.
	MaximumChartSeriesColours = 40
	// ChartPaletteSize is how many colours a palette has.
	ChartPaletteSize = 8
	// maximumChartSeriesName is how many characters of a series' name are kept.
	maximumChartSeriesName = 200
)

// chartHexColour is a colour of one's own, as the browser writes it.
var chartHexColour = regexp.MustCompile(`^#[0-9a-f]{6}$`)

// ChartSeriesColour is the colour of a chart's series (or slice) by its name:
// Color, one of ChartSeriesColours or a #rrggbb, when one was chosen, and
// Place, the palette place it keeps when others are filtered out. A chart
// scheduled before series were named has a list of colours by place instead,
// written as plain text: Name is then empty.
type ChartSeriesColour struct {
	Name  string `json:"name"`
	Color string `json:"color,omitempty"`
	Place *int   `json:"place,omitempty"`
}

// UnmarshalJSON reads a named colour, or an older chart's plain one.
func (colour *ChartSeriesColour) UnmarshalJSON(data []byte) error {
	if data = bytes.TrimSpace(data); len(data) > 0 && data[0] == '"' {
		*colour = ChartSeriesColour{}
		return json.Unmarshal(data, &colour.Color)
	}
	type named ChartSeriesColour
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	return decoder.Decode((*named)(colour))
}

// MarshalJSON writes an older chart's plain colour back as it was read.
func (colour ChartSeriesColour) MarshalJSON() ([]byte, error) {
	if colour.Name == "" {
		return json.Marshal(colour.Color)
	}
	type named ChartSeriesColour
	return json.Marshal(named(colour))
}

func validateSeriesColours(colours []ChartSeriesColour) error {
	named := slices.ContainsFunc(colours, func(colour ChartSeriesColour) bool { return colour.Name != "" })
	most := ChartPaletteSize
	if named {
		most = MaximumChartSeriesColours
	}
	if len(colours) > most {
		return fmt.Errorf("a chart has colours for at most %d series", most)
	}
	for _, colour := range colours {
		if named && colour.Name == "" {
			return errors.New("a series' colour names its series")
		}
		if utf8.RuneCountInString(colour.Name) > maximumChartSeriesName {
			return fmt.Errorf("the name of a series with a colour may be at most %d characters", maximumChartSeriesName)
		}
		if colour.Color != "" && !slices.Contains(ChartSeriesColours, colour.Color) && !chartHexColour.MatchString(colour.Color) {
			return errors.New("a series' colour is one of the chart's named colours, or a hex value such as #1a73e8")
		}
		if colour.Place != nil && (*colour.Place < 0 || *colour.Place >= ChartPaletteSize) {
			return fmt.Errorf("a series' palette place is 0 to %d", ChartPaletteSize-1)
		}
	}
	return nil
}

// ChartLook is how a chart is drawn beyond what it plots: its colours, the
// bounds of its axes, the title of the one at the right, and its trendline.
type ChartLook struct {
	Palette string `json:"palette,omitempty"`
	// SeriesColors are the colours of single series (or slices), by name.
	SeriesColors []ChartSeriesColour `json:"seriesColors,omitempty"`
	AxisMin      *float64            `json:"axisMin,omitempty"`
	AxisMax      *float64            `json:"axisMax,omitempty"`
	RightTitle   string              `json:"rightTitle,omitempty"`
	RightMin     *float64            `json:"rightMin,omitempty"`
	RightMax     *float64            `json:"rightMax,omitempty"`
	// Trendline draws a straight line through each series' values, those of
	// partial periods left out.
	Trendline bool `json:"trendline,omitempty"`
}

func (look *ChartLook) validate(chartType string) error {
	if look.Palette != "" && !slices.Contains(ChartPalettes, look.Palette) {
		return errors.New("a chart's palette is cool, warm or blues")
	}
	if err := validateSeriesColours(look.SeriesColors); err != nil {
		return err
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
