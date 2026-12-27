// Package formula parses calculated-column formulas such as
// =IF([Net sales] > 100, "High", "Low") into a tree that a provider compiles to
// its own query language or evaluates row by row.
package formula

import (
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

type lexeme struct {
	Kind  string
	Value string
}

// Node is one part of a parsed formula. Kind is "number", "string",
// "boolean", "reference" (a [column]), "range" (a sheet range; Value is its
// RangeKey, and BindRanges makes it an "array" of values), "unary", "binary" (Value is the
// operator), "function" (Value is its upper-case name) or "name" (a LET name,
// which Parse writes out). A provider may set Kind "raw" and Raw on a node it
// has already compiled, such as a lookup.
type Node struct {
	Kind     string
	Value    string
	Children []*Node
	Raw      any
}

type parserState struct {
	tokens   []lexeme
	position int
}

// Parse reads a formula that starts with =, checks it is well formed, and
// writes its LET names out. It does not check function names or arguments:
// each provider knows which functions it supports.
func Parse(expression string) (*Node, error) {
	source := strings.TrimSpace(expression)
	if !strings.HasPrefix(source, "=") {
		return nil, errors.New("calculated-column formulas must start with =")
	}
	tokens, err := tokenizeCalculatedFormula(strings.TrimSpace(strings.TrimPrefix(source, "=")))
	if err != nil {
		return nil, err
	}
	parser := parserState{tokens: tokens}
	node, err := parser.parseExpression()
	if (err != nil || parser.position != len(parser.tokens)) && misplacedWithin(tokens) {
		return nil, errors.New("WITHIN goes around the function, such as WITHIN(SUM([Pay]), [Department])")
	}
	if err != nil {
		return nil, err
	}
	if parser.position != len(parser.tokens) {
		return nil, errors.New("calculated-column formula contains unexpected input")
	}
	budget := letNodeLimit
	return expandLet(node, map[string]*Node{}, &budget)
}

// misplacedWithin is whether a formula has WITHIN between a value and a
// column, as in SUM([Pay] WITHIN [Department]).
func misplacedWithin(tokens []lexeme) bool {
	for index, token := range tokens {
		if token.Kind == "identifier" && strings.EqualFold(token.Value, "WITHIN") && index+1 < len(tokens) && tokens[index+1].Kind == "reference" {
			return true
		}
	}
	return false
}

// letNodeLimit bounds a formula once its LET names are written out, since
// each use of a name repeats what the name stands for.
const letNodeLimit = 4000

// nodeCount is the number of nodes in a formula tree, counting no further
// than limit.
func nodeCount(node *Node, limit int) int {
	count := 1
	for _, child := range node.Children {
		if count > limit {
			break
		}
		count += nodeCount(child, limit-count)
	}
	return count
}

// expandLet writes LET out: each name is replaced by what it stands for, so
// =LET(net, [Sales]-[Cost], net/[Sales]) compiles as ([Sales]-[Cost])/[Sales].
// A name holds from the argument after it to the end of its LET, and an inner
// LET may reuse an outer name.
func expandLet(node *Node, scope map[string]*Node, budget *int) (*Node, error) {
	*budget--
	if *budget < 0 {
		return nil, errors.New("calculated-column formula is too long once its LET names are written out")
	}
	switch {
	case node.Kind == "name":
		bound, ok := scope[strings.ToUpper(node.Value)]
		if !ok {
			return nil, fmt.Errorf("unknown name %q in calculated-column formula", node.Value)
		}
		// Each use repeats the whole of what the name stands for.
		*budget -= nodeCount(bound, *budget+1)
		if *budget < 0 {
			return nil, errors.New("calculated-column formula is too long once its LET names are written out")
		}
		return bound, nil
	case node.Kind == "function" && node.Value == "LET":
		if len(node.Children) < 3 || len(node.Children)%2 == 0 {
			return nil, errors.New("LET takes pairs of a name and its value, then a calculation that uses them")
		}
		inner := make(map[string]*Node, len(scope)+len(node.Children)/2)
		for name, value := range scope {
			inner[name] = value
		}
		seen := map[string]bool{}
		for index := 0; index+1 < len(node.Children); index += 2 {
			nameNode := node.Children[index]
			if nameNode.Kind != "name" {
				return nil, errors.New("each name in LET must be a word such as net, not a column, number or formula")
			}
			name := strings.ToUpper(nameNode.Value)
			if seen[name] {
				return nil, fmt.Errorf("LET names %s twice", nameNode.Value)
			}
			seen[name] = true
			value, err := expandLet(node.Children[index+1], inner, budget)
			if err != nil {
				return nil, err
			}
			inner[name] = value
		}
		return expandLet(node.Children[len(node.Children)-1], inner, budget)
	case len(node.Children) == 0:
		return node, nil
	}
	expanded := *node
	expanded.Children = make([]*Node, len(node.Children))
	for index, child := range node.Children {
		value, err := expandLet(child, scope, budget)
		if err != nil {
			return nil, err
		}
		expanded.Children[index] = value
	}
	return &expanded, nil
}

func tokenizeCalculatedFormula(source string) ([]lexeme, error) {
	tokens := make([]lexeme, 0)
	for index := 0; index < len(source); {
		character := rune(source[index])
		if unicode.IsSpace(character) {
			index++
			continue
		}
		if source[index] == '[' {
			end := strings.IndexByte(source[index+1:], ']')
			if end < 0 {
				return nil, errors.New("unclosed calculated-column reference")
			}
			value := strings.TrimSpace(source[index+1 : index+1+end])
			if value == "" {
				return nil, errors.New("calculated-column references cannot be empty")
			}
			tokens = append(tokens, lexeme{Kind: "reference", Value: value})
			index += end + 2
			continue
		}
		if sheet, start, end, length, ok := sheetRangeAt(source[index:]); ok {
			tokens = append(tokens, lexeme{Kind: "range", Value: RangeKey(sheet, start, end)})
			index += length
			continue
		}
		if source[index] == '"' {
			index++
			var value strings.Builder
			closed := false
			for index < len(source) {
				if source[index] != '"' {
					value.WriteByte(source[index])
					index++
					continue
				}
				if index+1 < len(source) && source[index+1] == '"' {
					value.WriteByte('"')
					index += 2
					continue
				}
				index++
				closed = true
				break
			}
			if !closed {
				return nil, errors.New("unclosed string in calculated-column formula")
			}
			tokens = append(tokens, lexeme{Kind: "string", Value: value.String()})
			continue
		}
		if (source[index] >= '0' && source[index] <= '9') || source[index] == '.' {
			start := index
			seenDigit := false
			for index < len(source) && ((source[index] >= '0' && source[index] <= '9') || source[index] == '.') {
				if source[index] >= '0' && source[index] <= '9' {
					seenDigit = true
				}
				index++
			}
			if !seenDigit {
				return nil, errors.New("invalid number in calculated-column formula")
			}
			if index < len(source) && (source[index] == 'e' || source[index] == 'E') {
				index++
				if index < len(source) && (source[index] == '+' || source[index] == '-') {
					index++
				}
				exponentStart := index
				for index < len(source) && source[index] >= '0' && source[index] <= '9' {
					index++
				}
				if exponentStart == index {
					return nil, errors.New("invalid exponent in calculated-column formula")
				}
			}
			value := source[start:index]
			if _, err := strconv.ParseFloat(value, 64); err != nil {
				return nil, errors.New("invalid number in calculated-column formula")
			}
			tokens = append(tokens, lexeme{Kind: "number", Value: value})
			continue
		}
		if unicode.IsLetter(character) || source[index] == '_' {
			start := index
			for index < len(source) {
				current := rune(source[index])
				// A dotted name (RANK.EQ) is one word when a letter or digit follows the dot.
				dotted := source[index] == '.' && index+1 < len(source) && (unicode.IsLetter(rune(source[index+1])) || unicode.IsDigit(rune(source[index+1])))
				if !unicode.IsLetter(current) && !unicode.IsDigit(current) && source[index] != '_' && !dotted {
					break
				}
				index++
			}
			tokens = append(tokens, lexeme{Kind: "identifier", Value: source[start:index]})
			continue
		}
		if index+1 < len(source) {
			candidate := source[index : index+2]
			if candidate == "<>" || candidate == "<=" || candidate == ">=" {
				tokens = append(tokens, lexeme{Kind: "operator", Value: candidate})
				index += 2
				continue
			}
		}
		if strings.ContainsRune("+-*/^&=<>", character) {
			tokens = append(tokens, lexeme{Kind: "operator", Value: string(character)})
			index++
			continue
		}
		if strings.ContainsRune("(),", character) {
			tokens = append(tokens, lexeme{Kind: "punctuation", Value: string(character)})
			index++
			continue
		}
		return nil, fmt.Errorf("unsupported character %q in calculated-column formula", character)
	}
	if len(tokens) == 0 {
		return nil, errors.New("calculated-column formula cannot be empty")
	}
	return tokens, nil
}

func (parser *parserState) current() *lexeme {
	if parser.position >= len(parser.tokens) {
		return nil
	}
	return &parser.tokens[parser.position]
}

func (parser *parserState) consume(kind, value string) (lexeme, error) {
	token := parser.current()
	if token == nil || token.Kind != kind || (value != "" && token.Value != value) {
		return lexeme{}, errors.New("invalid calculated-column formula")
	}
	parser.position++
	return *token, nil
}

func (parser *parserState) parseExpression() (*Node, error) {
	left, err := parser.parseConcat()
	if err != nil {
		return nil, err
	}
	for parser.current() != nil && parser.current().Kind == "operator" && containsString([]string{"=", "<>", "<", "<=", ">", ">="}, parser.current().Value) {
		operator := parser.current().Value
		parser.position++
		right, err := parser.parseConcat()
		if err != nil {
			return nil, err
		}
		left = &Node{Kind: "binary", Value: operator, Children: []*Node{left, right}}
	}
	return left, nil
}

func (parser *parserState) parseConcat() (*Node, error) {
	return parser.parseBinary(parser.parseAdd, []string{"&"})
}

func (parser *parserState) parseAdd() (*Node, error) {
	return parser.parseBinary(parser.parseTerm, []string{"+", "-"})
}

func (parser *parserState) parseTerm() (*Node, error) {
	return parser.parseBinary(parser.parsePower, []string{"*", "/"})
}

func (parser *parserState) parseBinary(next func() (*Node, error), operators []string) (*Node, error) {
	left, err := next()
	if err != nil {
		return nil, err
	}
	for parser.current() != nil && parser.current().Kind == "operator" && containsString(operators, parser.current().Value) {
		operator := parser.current().Value
		parser.position++
		right, err := next()
		if err != nil {
			return nil, err
		}
		left = &Node{Kind: "binary", Value: operator, Children: []*Node{left, right}}
	}
	return left, nil
}

func (parser *parserState) parsePower() (*Node, error) {
	left, err := parser.parseUnary()
	if err != nil {
		return nil, err
	}
	if parser.current() != nil && parser.current().Value == "^" {
		parser.position++
		right, err := parser.parsePower()
		if err != nil {
			return nil, err
		}
		return &Node{Kind: "binary", Value: "^", Children: []*Node{left, right}}, nil
	}
	return left, nil
}

func (parser *parserState) parseUnary() (*Node, error) {
	if parser.current() != nil && parser.current().Kind == "operator" && (parser.current().Value == "+" || parser.current().Value == "-") {
		operator := parser.current().Value
		parser.position++
		child, err := parser.parseUnary()
		if err != nil {
			return nil, err
		}
		return &Node{Kind: "unary", Value: operator, Children: []*Node{child}}, nil
	}
	return parser.parsePrimary()
}

func (parser *parserState) parsePrimary() (*Node, error) {
	token := parser.current()
	if token == nil {
		return nil, errors.New("incomplete calculated-column formula")
	}
	switch token.Kind {
	case "number", "string", "reference", "range":
		parser.position++
		return &Node{Kind: token.Kind, Value: token.Value}, nil
	case "identifier":
		name := strings.ToUpper(token.Value)
		parser.position++
		if name == "TRUE" || name == "FALSE" {
			return &Node{Kind: "boolean", Value: name}, nil
		}
		if next := parser.current(); next == nil || next.Kind != "punctuation" || next.Value != "(" {
			// A word on its own is a LET name, which expandLet replaces.
			return &Node{Kind: "name", Value: token.Value}, nil
		}
		parser.position++
		arguments := make([]*Node, 0)
		if parser.current() == nil || parser.current().Value != ")" {
			for {
				argument, err := parser.parseExpression()
				if err != nil {
					return nil, err
				}
				arguments = append(arguments, argument)
				if parser.current() == nil || parser.current().Value != "," {
					break
				}
				parser.position++
			}
		}
		if _, err := parser.consume("punctuation", ")"); err != nil {
			return nil, err
		}
		if alias, found := otherNames[name]; found {
			name = alias
		}
		return &Node{Kind: "function", Value: name, Children: arguments}, nil
	case "punctuation":
		if token.Value != "(" {
			break
		}
		parser.position++
		node, err := parser.parseExpression()
		if err != nil {
			return nil, err
		}
		if _, err := parser.consume("punctuation", ")"); err != nil {
			return nil, err
		}
		return node, nil
	}
	return nil, errors.New("invalid calculated-column formula")
}

func containsString(values []string, candidate string) bool {
	for _, value := range values {
		if value == candidate {
			return true
		}
	}
	return false
}

// sheetRangePattern is a range of cells on a worksheet of the workbook, such
// as Quotas!A2:A20 or 'Q4 targets'!$A$2:$B$20. The browser sends the cells'
// values with the formula (CalculatedColumnSpec.Ranges); the warehouse never
// sees the sheet.
var sheetRangePattern = regexp.MustCompile(`^(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_.]*))!(\$?[A-Za-z]{1,3}\$?[0-9]+):(\$?[A-Za-z]{1,3}\$?[0-9]+)`)

func sheetRangeAt(source string) (sheet, start, end string, length int, ok bool) {
	match := sheetRangePattern.FindStringSubmatch(source)
	if match == nil {
		return "", "", "", 0, false
	}
	sheet = match[2]
	if match[1] != "" {
		sheet = strings.ReplaceAll(match[1], "''", "'")
	}
	return sheet, match[3], match[4], len(match[0]), true
}

// RangeKey is how a sheet range is named in CalculatedColumnSpec.Ranges: the
// sheet's name in lower case, then the corners without $ in upper case, so
// Quotas!$a$2:A20 and quotas!A2:A20 are the same range.
func RangeKey(sheet, start, end string) string {
	corner := func(reference string) string { return strings.ToUpper(strings.ReplaceAll(reference, "$", "")) }
	return strings.ToLower(sheet) + "!" + corner(start) + ":" + corner(end)
}

// BindRanges replaces each sheet range in a parsed formula with the values
// sent for it, as an "array" node whose Raw is the []any of values.
func BindRanges(node *Node, ranges map[string][]any) error {
	if node.Kind == "range" {
		values, found := ranges[node.Value]
		if !found {
			return fmt.Errorf("the values of %s were not sent with the formula", node.Value)
		}
		node.Kind = "array"
		node.Raw = values
		return nil
	}
	for _, child := range node.Children {
		if err := BindRanges(child, ranges); err != nil {
			return err
		}
	}
	return nil
}
