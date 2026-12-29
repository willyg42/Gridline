package model

import (
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
)

// A number in Rows or Columns of a pivot can be grouped into bands of one
// size, as a date is into months: "<column>@by5000" is bands of 5,000 from 0,
// and "<column>@by5000from15000to150000" bands from 15,000 to 150,000 with one
// band for all that is under and one for the rest. A "$" or "%" at the end is
// how the bands are written, as the column's own numbers are. A band's value
// is the number it starts at; the band under the start has the one a step
// before it, so bands sort as numbers. A number on an edge is in the band that
// starts there, and one with no value is in none.

// MaximumNumberBands is the most bands a start and an end may make.
const MaximumNumberBands = 1000

// maximumBandDecimals bounds the decimals of a step, a start or an end.
const maximumBandDecimals = 6

var numberBandPattern = regexp.MustCompile(`^by(\d{1,15}(?:\.\d{1,6})?)(?:from(-?\d{1,15}(?:\.\d{1,6})?))?(?:to(-?\d{1,15}(?:\.\d{1,6})?))?([$%]?)$`)

// NumberBand is a grouping of numbers into bands. The texts are its numbers as
// written, plain decimals that a query can hold.
type NumberBand struct {
	Step, From, To             float64
	StepText, FromText, ToText string
	HasFrom, HasTo             bool
	Unit                       string
	// Decimals is the most any of its numbers has.
	Decimals int
}

// ReadNumberBand reads a bucket such as "by5000from15000$"; ok is false for
// any other, and for one whose numbers make no bands or too many.
func ReadNumberBand(bucket string) (NumberBand, bool) {
	match := numberBandPattern.FindStringSubmatch(bucket)
	if match == nil {
		return NumberBand{}, false
	}
	band := NumberBand{StepText: match[1], FromText: match[2], ToText: match[3], HasFrom: match[2] != "", HasTo: match[3] != "", Unit: match[4]}
	for _, text := range match[1:4] {
		if _, decimals, found := strings.Cut(text, "."); found {
			band.Decimals = max(band.Decimals, len(decimals))
		}
	}
	band.Step, _ = strconv.ParseFloat(band.StepText, 64)
	band.From, _ = strconv.ParseFloat(band.FromText, 64)
	band.To, _ = strconv.ParseFloat(band.ToText, 64)
	if band.Step <= 0 {
		return NumberBand{}, false
	}
	if band.HasFrom && band.HasTo && (band.To <= band.From || (band.To-band.From)/band.Step > MaximumNumberBands) {
		return NumberBand{}, false
	}
	return band, true
}

// IsNumberBand says whether a bucket groups numbers into bands.
func IsNumberBand(bucket string) bool {
	_, ok := ReadNumberBand(bucket)
	return ok
}

// Of is the value of the band a number is in.
func (band NumberBand) Of(number float64) float64 {
	switch {
	case band.HasFrom && number < band.From:
		return band.round(band.From - band.Step)
	case band.HasTo && number >= band.To:
		return band.To
	}
	steps := (number - band.From) / band.Step
	whole := math.Floor(steps)
	// 0.3 is 3 steps of 0.1 though neither is exact.
	if nearest := math.Round(steps); math.Abs(steps-nearest) < 1e-9 && band.Decimals > 0 {
		whole = nearest
	}
	return band.round(band.From + whole*band.Step)
}

func (band NumberBand) round(number float64) float64 {
	scale := math.Pow(10, float64(band.Decimals))
	return math.Round(number*scale) / scale
}

// Label writes a band from its value: "$15,000 to under $20,000", "Under
// $15,000" or "$150,000 or more". "To under" leaves no doubt where 19,999.50 is.
func (band NumberBand) Label(value float64) string {
	switch {
	case band.HasFrom && value < band.From:
		return "Under " + band.text(band.From)
	case band.HasTo && value >= band.To:
		return band.text(band.To) + " or more"
	}
	next := band.round(value + band.Step)
	if band.HasTo && next > band.To {
		next = band.To
	}
	return band.text(value) + " to under " + band.text(next)
}

// Name is how the grouping reads after its column: "by $5,000".
func (band NumberBand) Name() string {
	name := "by " + band.text(band.Step)
	if band.HasFrom {
		name += " from " + band.text(band.From)
	}
	if band.HasTo {
		name += " to " + band.text(band.To)
	}
	return name
}

// text is a number as the bands write it. bandNumber in web/app/field-keys.js
// writes the same.
func (band NumberBand) text(number float64) string {
	decimals := band.Decimals
	if band.Unit == "%" {
		number, decimals = number*100, max(decimals-2, 0)
	}
	if band.Unit == "$" && decimals == 1 {
		decimals = 2
	}
	digits := strconv.FormatFloat(math.Abs(number), 'f', decimals, 64)
	whole, rest, found := strings.Cut(digits, ".")
	for at := len(whole) - 3; at > 0; at -= 3 {
		whole = whole[:at] + "," + whole[at:]
	}
	if found {
		whole += "." + rest
	}
	sign := ""
	if number < 0 && strings.Trim(digits, "0.") != "" {
		sign = "-"
	}
	if band.Unit == "$" {
		sign += "$"
	}
	if band.Unit == "%" {
		whole += "%"
	}
	return sign + whole
}

// BandLabel is the label of a band's value for a field's bucket, or ok false
// when it is no band.
func BandLabel(value, bucket string) (string, bool) {
	band, ok := ReadNumberBand(bucket)
	if !ok {
		return "", false
	}
	number, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
	if err != nil {
		return "", false
	}
	return band.Label(number), true
}

// GroupingRefusal is why a column of a type cannot be grouped by a bucket, or
// nil: bands are for numbers, and the rest for dates.
func GroupingRefusal(column, columnType, bucket string) error {
	numeric := columnType == "number" || columnType == "currency" || columnType == "percent"
	if IsNumberBand(bucket) {
		if !numeric {
			return fmt.Errorf("column %q is not a number and cannot be grouped into bands", column)
		}
		return nil
	}
	if columnType != "date" {
		return fmt.Errorf("column %q is not a date and cannot be grouped by %s", column, bucket)
	}
	return nil
}
