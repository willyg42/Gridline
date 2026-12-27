package formula

import (
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"
)

// The limits of a text pattern (REGEXMATCH, REGEXEXTRACT, REGEXREPLACE), the
// same in web/text-pattern.js, which works them out in cells.
const (
	maximumPatternLength     = 200
	maximumReplacementLength = 500
	maximumPatternSize       = 500
	maximumPatternGroups     = 9
	maximumPatternRepeat     = 100
)

// TextPattern is a checked pattern: its text as typed, how many groups it
// has, and the pattern ready to run here, in time that grows only with the
// text.
type TextPattern struct {
	Text   string
	Groups int
	Regexp *regexp.Regexp
}

// ReadPattern checks the pattern of a REGEX function in a calculated column:
// text written in the formula, in the part of the pattern language that cells,
// this server and the warehouse read alike.
func ReadPattern(name string, node *Node) (TextPattern, error) {
	if node.Kind != "string" {
		return TextPattern{}, fmt.Errorf("function %s expects its pattern as text in quotes, such as \"[0-9]+\"", name)
	}
	if utf8.RuneCountInString(node.Value) > maximumPatternLength {
		return TextPattern{}, fmt.Errorf("function %s takes a pattern of at most %d characters", name, maximumPatternLength)
	}
	parser := patternParser{source: []rune(node.Value)}
	size, err := parser.alternation()
	switch {
	case err != nil:
	case parser.at < len(parser.source):
		err = errors.New("a ) has no ( before it")
	case len(parser.source) == 0:
		err = errors.New("it is empty")
	case size > maximumPatternSize:
		err = errors.New("its repeats add up to too much")
	}
	var compiled *regexp.Regexp
	if err == nil {
		if compiled, err = regexp.Compile(node.Value); err != nil {
			err = errors.New("it cannot be read")
		}
	}
	if err != nil {
		return TextPattern{}, fmt.Errorf("function %s cannot use this pattern: %w", name, err)
	}
	return TextPattern{Text: node.Value, Groups: parser.groups, Regexp: compiled}, nil
}

// patternParser walks a pattern to check it, adding up the steps it takes.
type patternParser struct {
	source []rune
	at     int
	groups int
}

func (parser *patternParser) peek(ahead int) rune {
	if at := parser.at + ahead; at < len(parser.source) {
		return parser.source[at]
	}
	return -1
}

func (parser *patternParser) alternation() (int, error) {
	total, err := parser.sequence()
	for err == nil && parser.peek(0) == '|' {
		parser.at++
		var size int
		size, err = parser.sequence()
		total += size + 2
	}
	return total, err
}

func (parser *patternParser) sequence() (int, error) {
	total := 0
	for parser.at < len(parser.source) && parser.peek(0) != '|' && parser.peek(0) != ')' {
		size, place, err := parser.atom()
		if err != nil {
			return 0, err
		}
		least, most, repeated, err := parser.quantifier()
		if err != nil {
			return 0, err
		}
		if repeated {
			if place {
				return 0, errors.New("^, $ and \\b cannot be repeated")
			}
			if next := parser.peek(0); next >= 0 && strings.ContainsRune("*+?{", next) {
				return 0, errors.New("a repeat cannot follow another, as in +? or **")
			}
			switch {
			case most < 0 && least == 0:
				size += 2
			case most < 0:
				size = least*size + 1
			default:
				size = least*size + (most-least)*(size+1)
			}
		}
		total += size
		// Kept small, so repeats of repeats never add up past a number's size.
		if total > maximumPatternSize {
			total = maximumPatternSize + 1
		}
	}
	return total, nil
}

// atom reads one thing to match and says whether it is a place (^, $ or \b)
// rather than a character.
func (parser *patternParser) atom() (size int, place bool, err error) {
	switch character := parser.peek(0); character {
	case '(':
		parser.at++
		if parser.peek(0) == '?' {
			return 0, false, errors.New("groups that start with (? are not supported")
		}
		parser.groups++
		if parser.groups > maximumPatternGroups {
			return 0, false, fmt.Errorf("it has more than %d groups", maximumPatternGroups)
		}
		inner, err := parser.alternation()
		if err != nil {
			return 0, false, err
		}
		if parser.peek(0) != ')' {
			return 0, false, errors.New("a ( is not closed")
		}
		parser.at++
		return inner + 2, false, nil
	case '[':
		return 1, false, parser.class()
	case '\\':
		if parser.peek(1) == 'b' {
			parser.at += 2
			return 1, true, nil
		}
		_, _, err := parser.escaped()
		return 1, false, err
	case '*', '+', '?', '{':
		return 0, false, fmt.Errorf("a %c has nothing to repeat; write \\%c for the character itself", character, character)
	case '^', '$':
		parser.at++
		return 1, true, nil
	}
	parser.at++
	return 1, false, nil
}

// escaped reads a backslash and what follows: a class such as \d, or a
// character.
func (parser *patternParser) escaped() (code rune, class bool, err error) {
	character := parser.peek(1)
	parser.at += 2
	switch {
	case character < 0:
		return 0, false, errors.New("it ends in a backslash")
	case strings.ContainsRune("dDwWsS", character):
		return 0, true, nil
	case character == 't':
		return '\t', false, nil
	case character == 'n':
		return '\n', false, nil
	case character == 'r':
		return '\r', false, nil
	case character < ' ' || character >= 0x7f || character == '_' || (character >= '0' && character <= '9') || (character >= 'A' && character <= 'Z') || (character >= 'a' && character <= 'z'):
		return 0, false, fmt.Errorf("\\%c is not supported", character)
	}
	return character, false, nil
}

func (parser *patternParser) class() error {
	open := errors.New("a [ is not closed; write \\[ for the character itself")
	parser.at++
	if parser.peek(0) == '^' {
		parser.at++
	}
	one := func() (rune, bool, error) {
		switch parser.peek(0) {
		case '\\':
			return parser.escaped()
		case '[':
			return 0, false, errors.New("write \\[ for a [ between square brackets")
		}
		parser.at++
		return parser.source[parser.at-1], false, nil
	}
	for first := true; first || parser.peek(0) != ']'; first = false {
		if parser.peek(0) < 0 {
			return open
		}
		if first && parser.peek(0) == ']' {
			return errors.New("[ ] holds nothing to match; write \\] for the character itself")
		}
		if parser.peek(0) == '-' && !first && parser.peek(1) != ']' {
			return errors.New("a - between square brackets goes first or last, or is written \\-")
		}
		from, class, err := one()
		if err != nil {
			return err
		}
		if class || parser.peek(0) != '-' || parser.peek(1) < 0 || parser.peek(1) == ']' {
			continue
		}
		parser.at++
		to, class, err := one()
		if err != nil {
			return err
		}
		if class || to < from {
			return errors.New("a range between square brackets runs from low to high, as in a-z")
		}
	}
	parser.at++
	return nil
}

var patternRepeat = regexp.MustCompile(`^\{(\d{1,3})(?:(,)(\d{1,3})?)?\}`)

// quantifier reads *, +, ? or {n,m}; most is -1 when there is no limit.
func (parser *patternParser) quantifier() (least, most int, repeated bool, err error) {
	switch parser.peek(0) {
	case '*':
		parser.at++
		return 0, -1, true, nil
	case '+':
		parser.at++
		return 1, -1, true, nil
	case '?':
		parser.at++
		return 0, 1, true, nil
	case '{':
	default:
		return 0, 0, false, nil
	}
	written := patternRepeat.FindStringSubmatch(string(parser.source[parser.at:min(parser.at+9, len(parser.source))]))
	if written == nil {
		return 0, 0, false, errors.New("a repeat is written {2}, {2,} or {2,5}; write \\{ for the character itself")
	}
	parser.at += len(written[0])
	least, _ = strconv.Atoi(written[1])
	most = least
	if written[2] != "" {
		most = -1
	}
	if written[3] != "" {
		most, _ = strconv.Atoi(written[3])
	}
	if least > maximumPatternRepeat || most > maximumPatternRepeat || (most >= 0 && most < least) {
		return 0, 0, false, fmt.Errorf("a repeat such as {2,5} runs from low to high, up to %d", maximumPatternRepeat)
	}
	return least, most, true, nil
}

// PatternReplacement is what replaces a match: text, or, when Group is not 0,
// what that group of the pattern matched.
type PatternReplacement struct {
	Text  string
	Group int
}

// ReadReplacement reads REGEXREPLACE's replacement, text written in the
// formula: $1 to $9 stand for the pattern's groups, and $$ for a dollar sign.
func ReadReplacement(node *Node, groups int) ([]PatternReplacement, error) {
	if node.Kind != "string" {
		return nil, errors.New("function REGEXREPLACE expects its replacement as text in quotes, such as \"-\" or \"$1\"")
	}
	if utf8.RuneCountInString(node.Value) > maximumReplacementLength {
		return nil, fmt.Errorf("function REGEXREPLACE takes a replacement of at most %d characters", maximumReplacementLength)
	}
	var parts []PatternReplacement
	var text strings.Builder
	for rest := node.Value; rest != ""; {
		if rest[0] != '$' || len(rest) < 2 || (rest[1] != '$' && (rest[1] < '0' || rest[1] > '9')) {
			text.WriteByte(rest[0])
			rest = rest[1:]
			continue
		}
		if rest[1] == '$' {
			text.WriteByte('$')
			rest = rest[2:]
			continue
		}
		group := int(rest[1] - '0')
		if group == 0 || group > groups {
			return nil, fmt.Errorf("function REGEXREPLACE: $%d is not a group of the pattern, which has %d; write $$ for a dollar sign", group, groups)
		}
		if text.Len() > 0 {
			parts = append(parts, PatternReplacement{Text: text.String()})
			text.Reset()
		}
		parts = append(parts, PatternReplacement{Group: group})
		rest = rest[2:]
	}
	if text.Len() > 0 {
		parts = append(parts, PatternReplacement{Text: text.String()})
	}
	return parts, nil
}

// SplitPart is INDEX(TEXTSPLIT(text, delimiter), n), the one way a calculated
// column uses either: the nodes of the text, the delimiter and n.
func SplitPart(name string, nodes []*Node) ([]*Node, error) {
	const usage = "TEXTSPLIT gives several values, and a cell holds one: pick a part with INDEX, such as INDEX(TEXTSPLIT([Campaign], \"_\"), 2)"
	if name != "INDEX" || nodes[0].Kind != "function" || nodes[0].Value != "TEXTSPLIT" {
		return nil, errors.New(usage)
	}
	if err := CheckArguments("TEXTSPLIT", len(nodes[0].Children)); err != nil {
		return nil, err
	}
	return []*Node{nodes[0].Children[0], nodes[0].Children[1], nodes[1]}, nil
}
