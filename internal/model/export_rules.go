package model

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// ExportRule is one of the sheet's conditional formatting rules, for a file
// to colour its cells by: structured choices, never a formula. A formula rule
// names its column alone, as a file cannot carry it.
type ExportRule struct {
	// Column is the column the rule colours: a view's column key. For a pivot
	// it is the name of a value the file does not write as it is shown.
	Column string `json:"column,omitempty"`
	// Measure is, for a pivot, the value it colours: its place among the
	// values written (PivotExportOptions.Values).
	Measure *int `json:"measure,omitempty"`
	// Condition is how it picks cells, one of RuleConditions; Value and
	// ValueTo are what it compares them with, and Count how many of a Top or
	// Bottom N.
	Condition string `json:"condition"`
	Value     string `json:"value,omitempty"`
	ValueTo   string `json:"valueTo,omitempty"`
	Count     int    `json:"count,omitempty"`
	// Style, Scale, Bar and Icons say how the cells are formatted.
	Style   string `json:"style,omitempty"`
	Scale   string `json:"scale,omitempty"`
	Bar     string `json:"bar,omitempty"`
	Icons   string `json:"icons,omitempty"`
	Reverse bool   `json:"reverse,omitempty"`
}

// MaximumExportRules is the most rules a worksheet has.
const MaximumExportRules = 20

// RuleStyle is a highlight's fill and text colour, each empty for none.
type RuleStyle struct{ Name, Fill, Text string }

// The styles, scales and bars of web/app/conditional-format-model.js.
var (
	RuleStyles = map[string]RuleStyle{
		"light-red": {"light red fill", "ffc7ce", "9c0006"}, "yellow": {"yellow fill", "ffeb9c", "9c5700"},
		"green": {"green fill", "c6efce", "006100"}, "red-fill": {"light red fill", "ffc7ce", ""}, "red-text": {"red text", "", "c00000"},
	}
	RuleScales = map[string][]string{
		"red-green": {"f8696b", "ffeb84", "63be7b"}, "green-red": {"63be7b", "ffeb84", "f8696b"},
		"white-green": {"ffffff", "63be7b"}, "white-red": {"ffffff", "f8696b"},
	}
	RuleBars = map[string]string{"blue": "638ec6", "green": "63be7b", "red": "f8696b", "orange": "ffb628", "purple": "966ec8"}
	// RuleIcons are the icon sets, each icon from the top third down.
	RuleIcons = map[string][3]RuleIcon{
		"arrows":  {{"▲", "1e7a44", "Up arrow"}, {"▶", "8a5c00", "Side arrow"}, {"▼", "c62828", "Down arrow"}},
		"shapes":  {{"●", "1e7a44", "Green circle"}, {"▲", "8a5c00", "Amber triangle"}, {"◆", "c62828", "Red diamond"}},
		"symbols": {{"✔", "1e7a44", "Check"}, {"!", "8a5c00", "Exclamation mark"}, {"✖", "c62828", "Cross"}},
		"circles": {{"●", "4a5568", "Full circle"}, {"◐", "4a5568", "Half circle"}, {"○", "4a5568", "Empty circle"}},
	}
)

// RuleIcon is one icon of a set: its sign, colour and name.
type RuleIcon struct{ Glyph, Colour, Name string }

// RuleConditions are the conditions, each with how it reads after its column.
var RuleConditions = map[string]string{
	"greater_than": "greater than", "greater_than_or_equal": "at least", "less_than": "less than", "less_than_or_equal": "at most",
	"between": "between", "equal_to": "equal to", "not_equal_to": "not equal to", "text_contains": "contains", "blank": "is blank", "not_blank": "is not blank",
	"top": "", "bottom": "", "formula": "", "color_scale": "", "data_bar": "", "icon_set": "",
}

// ValidateExportRules checks the rules as sent, and drops the operands of
// formula rules and of those that name no value written: they are only named.
// values is how many values a pivot writes, or -1 for a view's rows.
func ValidateExportRules(rules []ExportRule, values int) error {
	if len(rules) > MaximumExportRules {
		return fmt.Errorf("a file can have at most %d conditional formatting rules", MaximumExportRules)
	}
	for index := range rules {
		rule := &rules[index]
		if _, ok := RuleConditions[rule.Condition]; !ok {
			return errors.New("a conditional formatting rule has a condition that is not known")
		}
		if utf8.RuneCountInString(rule.Column) > 255 || utf8.RuneCountInString(rule.Value) > 200 || utf8.RuneCountInString(rule.ValueTo) > 200 {
			return errors.New("a conditional formatting rule is too long")
		}
		if values < 0 {
			rule.Measure = nil
		} else if rule.Measure != nil && (*rule.Measure < 0 || *rule.Measure >= values) {
			return errors.New("a conditional formatting rule colours one of the values written")
		}
		if rule.Condition == "formula" || (values >= 0 && rule.Measure == nil) {
			*rule = rule.Bare()
			continue
		}
		// A rule on a column the file leaves out is named by its column alone.
		bare := *rule == rule.Bare()
		if !rule.Styled() && !bare {
			return errors.New("a conditional formatting rule has a style that is not known")
		}
		if (rule.Condition == "top" || rule.Condition == "bottom") && !bare && (rule.Count < 1 || rule.Count > 1000) {
			return errors.New("a Top or Bottom N rule has a count from 1 to 1,000")
		}
	}
	return nil
}

// Bare is the rule with only what names it: its column and condition.
func (rule ExportRule) Bare() ExportRule {
	return ExportRule{Column: rule.Column, Measure: rule.Measure, Condition: rule.Condition}
}

// Ranks says the rule compares its cells with each other, not with a value.
func (rule ExportRule) Ranks() bool {
	return slices.Contains([]string{"top", "bottom", "color_scale", "data_bar", "icon_set"}, rule.Condition)
}

// Styled says the rule names a style, scale, bar or icon set that is known.
func (rule ExportRule) Styled() bool {
	known := false
	switch rule.Condition {
	case "color_scale":
		_, known = RuleScales[rule.Scale]
	case "data_bar":
		_, known = RuleBars[rule.Bar]
	case "icon_set":
		_, known = RuleIcons[rule.Icons]
	default:
		_, known = RuleStyles[rule.Style]
	}
	return known
}

// Text is the rule as the panel lists it, "Net sales less than 5000", and
// how it formats: "(light red fill)".
func (rule ExportRule) Text(column string) string {
	switch rule.Condition {
	case "top":
		return fmt.Sprintf("Top %d of %s (%s)", rule.Count, column, RuleStyles[rule.Style].Name)
	case "bottom":
		return fmt.Sprintf("Bottom %d of %s (%s)", rule.Count, column, RuleStyles[rule.Style].Name)
	case "color_scale":
		return "Color scale on " + column
	case "data_bar":
		return "Data bars on " + column
	case "icon_set":
		return "Icons on " + column
	case "formula":
		return "a formula rule on " + column
	}
	text := column + " " + RuleConditions[rule.Condition]
	if rule.Value != "" {
		text += " " + rule.Value
	}
	if rule.ValueTo != "" {
		text += " and " + rule.ValueTo
	}
	return text + " (" + RuleStyles[rule.Style].Name + ")"
}

// RuleNumber reads a typed operand as the grid does: separators and a dollar
// sign are skipped, and "25%" is 0.25.
func RuleNumber(text string) (float64, bool) {
	text = strings.TrimSpace(text)
	plain := strings.Map(func(r rune) rune {
		if strings.ContainsRune(",$% \t", r) {
			return -1
		}
		return r
	}, text)
	number, err := strconv.ParseFloat(plain, 64)
	if err != nil || math.IsNaN(number) || math.IsInf(number, 0) {
		return 0, false
	}
	if strings.HasSuffix(text, "%") {
		number /= 100
	}
	return number, true
}

// RuleDay reads a typed operand of a date column, "2026-10-01" or as a
// person writes one.
func RuleDay(text string) (time.Time, bool) {
	text = strings.TrimSpace(text)
	if len(text) >= 10 {
		if day, err := time.Parse(time.DateOnly, text[:10]); err == nil {
			return day, true
		}
	}
	for _, layout := range []string{"1/2/2006", "Jan 2, 2006", "January 2, 2006", "2 Jan 2006", "2 January 2006"} {
		if day, err := time.Parse(layout, text); err == nil {
			return day, true
		}
	}
	return time.Time{}, false
}
