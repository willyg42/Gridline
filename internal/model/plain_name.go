package model

import (
	"strings"
	"unicode"
)

// PlainName is a name someone typed (a schedule, a sheet, a value) as one
// plain line: line breaks, other control characters, direction overrides
// and line or paragraph separators become spaces; zero-width and other
// invisible format characters are dropped; runs of spaces become one. So a
// name reads the same in a dialog, a file, a message and its subject.
func PlainName(text string) string {
	cleaned := strings.Map(func(r rune) rune {
		switch {
		case unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) || unicode.Is(unicode.Zl, r) || unicode.Is(unicode.Zp, r):
			return ' '
		case unicode.Is(unicode.Cf, r):
			return -1
		}
		return r
	}, text)
	return strings.Join(strings.Fields(cleaned), " ")
}
