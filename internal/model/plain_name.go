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
//
// A zero-width joiner or non-joiner between two visible characters stays, as
// Persian and Indic names and emoji sequences need it.
func PlainName(text string) string {
	runes := []rune(text)
	visible := func(at int) bool {
		if at < 0 || at >= len(runes) {
			return false
		}
		r := runes[at]
		return !unicode.IsSpace(r) && !unicode.IsControl(r) && !unicode.Is(unicode.Cf, r)
	}
	var out strings.Builder
	for at, r := range runes {
		switch {
		case unicode.IsControl(r) || unicode.Is(unicode.Bidi_Control, r) || unicode.Is(unicode.Zl, r) || unicode.Is(unicode.Zp, r):
			out.WriteRune(' ')
		case (r == '\u200c' || r == '\u200d') && visible(at-1) && visible(at+1):
			out.WriteRune(r)
		case unicode.Is(unicode.Cf, r):
		default:
			out.WriteRune(r)
		}
	}
	return strings.Join(strings.Fields(out.String()), " ")
}
