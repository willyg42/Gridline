package model

import (
	"strings"
	"unicode/utf8"
)

// ComparedLeftOut is a table a pivot is compared with on screen whose values
// its file cannot hold, as it lacks one of the pivot's fields: the file and
// its email say so rather than show a pivot without them.
type ComparedLeftOut struct {
	// Table is its short name, and Reason why, as the page says it:
	// "SALES_TARGETS has no Status field".
	Table  string `json:"table"`
	Reason string `json:"reason"`
}

// maximumLeftOutText is the most characters each keeps.
const maximumLeftOutText = 300

// Clean is it with its texts as plain lines, or nil when it says nothing.
func (left *ComparedLeftOut) Clean() *ComparedLeftOut {
	if left == nil {
		return nil
	}
	plain := func(text string) string {
		text = strings.TrimSpace(PlainName(text))
		if utf8.RuneCountInString(text) > maximumLeftOutText {
			text = string([]rune(text)[:maximumLeftOutText])
		}
		return text
	}
	out := &ComparedLeftOut{Table: plain(left.Table), Reason: plain(left.Reason)}
	if out.Table == "" || out.Reason == "" {
		return nil
	}
	return out
}

// Text is "Values from SALES_TARGETS are not in the file: SALES_TARGETS has no
// Status field", or "".
func (left *ComparedLeftOut) Text() string {
	if left == nil {
		return ""
	}
	return "Values from " + left.Table + " are not in the file: " + left.Reason
}
