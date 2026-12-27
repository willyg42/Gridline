package formula

import (
	"fmt"
	"regexp"
	"strings"
)

// TextFormat is a format TEXT writes a value in, read once for every place
// that works the formula out: a number's digits, or a date's parts.
type TextFormat struct {
	// Date is the parts of a date format in order, each a part ("yyyy", "yy",
	// "mmmm", "mmm", "mm", "m", "dddd", "ddd", "dd" or "d") or the text
	// between two (", "). It is empty for a number format.
	Date []string
	// Whole is how many digits a number has at least before its point, and
	// Decimals how many after it.
	Whole, Decimals           int
	Grouped, Percent, Dollars bool
	// Thousands is how many times the number is divided by a thousand, one for
	// each comma after its digits: 2 writes millions.
	Thousands int
	// Suffix is the text written after the number, such as "M".
	Suffix string
}

// textNumberFormat is 0, 0.00, #,##0 or #,##0.00, with $ before or % after;
// more zeros before the point write at least as many digits (00: 05). Commas
// after the digits each divide by a thousand ($#,##0.0,, is millions), and K,
// M or B behind them, or any text in quotes, is written after the number.
var textNumberFormat = regexp.MustCompile(`^(\$)?(#,##)?(0{1,10})(?:\.(0{1,6}))?(?:(%)|(,{1,4})?(?:( ?)"([^"]{1,20})")?|(,{1,4})( ?[KMB]))$`)

// textDateParts cuts a date format into its parts and the text between them.
var textDateParts = regexp.MustCompile(`y+|m+|d+|[ ,./-]+`)

var textDatePart = map[string]bool{"yyyy": true, "yy": true, "mmmm": true, "mmm": true, "mm": true, "m": true, "dddd": true, "ddd": true, "dd": true, "d": true}

// ParseTextFormat reads a format as TEXT accepts it. Anything else is refused
// with what is supported, so a format is never guessed at.
func ParseTextFormat(format string) (TextFormat, error) {
	trimmed := strings.TrimSpace(format)
	if match := textNumberFormat.FindStringSubmatch(trimmed); match != nil && (match[1] == "" || match[5] == "") {
		return TextFormat{Dollars: match[1] != "", Grouped: match[2] != "", Whole: len(match[3]), Decimals: len(match[4]), Percent: match[5] != "", Thousands: len(match[6]) + len(match[9]), Suffix: match[7] + match[8] + match[10]}, nil
	}
	lowered := strings.ToLower(trimmed)
	parts := textDateParts.FindAllString(lowered, -1)
	dated := false
	for _, part := range parts {
		if strings.ContainsAny(part, "ymd") {
			if !textDatePart[part] {
				dated = false
				break
			}
			dated = true
		}
	}
	if !dated || strings.Join(parts, "") != lowered || len(parts) > 20 {
		return TextFormat{}, fmt.Errorf("TEXT does not support the format %q; use a number format such as 0, 00, 0.00, #,##0, #,##0.00 or 0.0%%, with $ in front for dollars ($#,##0) or commas at the end for thousands, millions or billions ($#,##0.0,,), or a date made of d, dd, ddd, dddd, m, mm, mmm, mmmm, yy and yyyy with spaces, commas, dots, - or / between, such as mmm d, yyyy", format)
	}
	return TextFormat{Date: parts}, nil
}
