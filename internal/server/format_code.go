package server

import (
	"math"
	"strings"
)

// codeNumber writes a number as a spreadsheet number format code shows it,
// for the codes the app gives a file's values: `"$"#,##0.00`, `0.0%`,
// `#,##0.0,,"M"_);(#,##0.0,,"M");"–"_)` and the like. Sections split by ";"
// are for positive, negative and zero values; quoted text and $ ( ) - + and
// spaces are written as they are; a comma after the last digit divides by a
// thousand each; % multiplies by a hundred; _x pads, which plain text skips.
// ok is false for a code it does not read (a date, text or scientific code),
// so the caller writes the number its own way.
func codeNumber(value float64, code string) (text string, ok bool) {
	if strings.TrimSpace(code) == "" || math.IsNaN(value) || math.IsInf(value, 0) {
		return "", false
	}
	sections := splitCodeSections(code)
	if len(sections) == 0 {
		return "", false
	}
	section, negative := sections[0], value < 0
	switch {
	case value < 0 && len(sections) > 1:
		// The negative section says how a negative looks, brackets or a sign.
		section, negative = sections[1], false
		value = -value
		// One that rounds to nothing is a zero, not "(0.0)", when the other
		// section shows it as one too.
		if out, ok := codeSection(value, section); ok && strings.Contains(out, "0") && !strings.ContainsAny(out, "123456789") {
			if plain, ok := codeSection(value, sections[0]); ok && !strings.ContainsAny(plain, "123456789") {
				return plain, true
			}
		}
	case value == 0 && len(sections) > 2:
		section = sections[2]
	}
	out, ok := codeSection(math.Abs(value), section)
	if !ok {
		return "", false
	}
	if negative && strings.ContainsAny(out, "123456789") {
		out = "-" + out
	}
	return out, true
}

// splitCodeSections splits a code at the semicolons outside quoted text.
func splitCodeSections(code string) []string {
	var sections []string
	var current strings.Builder
	quoted := false
	for _, r := range code {
		switch {
		case r == '"':
			quoted = !quoted
			current.WriteRune(r)
		case r == ';' && !quoted:
			sections = append(sections, current.String())
			current.Reset()
		default:
			current.WriteRune(r)
		}
	}
	return append(sections, current.String())
}

// codeSection writes a non-negative value by one section of a code.
func codeSection(value float64, section string) (string, bool) {
	type token struct {
		literal string
		digits  bool
	}
	var tokens []token
	number := ""
	numberAt := -1
	percent := false
	runes := []rune(section)
	for index := 0; index < len(runes); index++ {
		r := runes[index]
		switch {
		case r == '"':
			end := index + 1
			for end < len(runes) && runes[end] != '"' {
				end++
			}
			tokens = append(tokens, token{literal: string(runes[index+1 : min(end, len(runes))])})
			index = end
		case r == '\\' && index+1 < len(runes):
			tokens = append(tokens, token{literal: string(runes[index+1])})
			index++
		case r == '_' && index+1 < len(runes):
			index++ // padding as wide as the next character: nothing in plain text
		case r == '[':
			end := index + 1
			for end < len(runes) && runes[end] != ']' {
				end++
			}
			inside := string(runes[index+1 : min(end, len(runes))])
			// [$€-407] is a currency symbol; [Red] and the like are colours.
			if symbol, isCurrency := strings.CutPrefix(inside, "$"); isCurrency {
				symbol, _, _ = strings.Cut(symbol, "-")
				tokens = append(tokens, token{literal: symbol})
			}
			index = end
		case strings.ContainsRune("0#?,.", r):
			if numberAt >= 0 && numberAt != len(tokens)-1 {
				return "", false // two numbers in one section
			}
			if numberAt < 0 {
				numberAt = len(tokens)
				tokens = append(tokens, token{digits: true})
			}
			number += string(r)
		case r == '%':
			percent = true
			tokens = append(tokens, token{literal: "%"})
		case strings.ContainsRune("$-+()/: –—", r):
			tokens = append(tokens, token{literal: string(r)})
		default:
			return "", false // a date, text or scientific code
		}
	}
	if percent {
		value *= 100
	}
	if numberAt < 0 {
		// A section of only text (zero shown as a dash).
		var out strings.Builder
		for _, part := range tokens {
			out.WriteString(part.literal)
		}
		return out.String(), true
	}
	digits := strings.TrimRight(number, ",")
	for range len(number) - len(digits) {
		value /= 1000
	}
	whole, fraction, _ := strings.Cut(digits, ".")
	decimals := strings.Count(fraction, "0") + strings.Count(fraction, "#") + strings.Count(fraction, "?")
	grouped := strings.Contains(whole, ",")
	written := groupedDecimal(math.Abs(value), decimals)
	if !grouped {
		written = strings.ReplaceAll(written, ",", "")
	}
	var out strings.Builder
	for _, part := range tokens {
		if part.digits {
			out.WriteString(written)
		} else {
			out.WriteString(part.literal)
		}
	}
	return out.String(), true
}
