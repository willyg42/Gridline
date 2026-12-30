package server

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
)

// The formulas of a report sheet that a schedule works out again on the server
// at each run (report_sheet.go). The browser works formulas out; the server
// takes only the part of them it can work out the same way, and refuses a
// schedule whose sheet holds anything else, naming the cell. This file reads
// one formula into a tree; it works nothing out.

// reportExpr is one part of a formula. Kind is "number", "text", "boolean",
// "ref", "spill" (A1#, the list a cell's formula spills), "unary", "binary" (Op is the operator) or "call" (Op is the
// function's name, in capitals). Inside a grouped summary, "name" is a
// function named alone (SUM) and "omitted" an argument left empty.
type reportExpr struct {
	Kind     string
	Op       string
	Number   float64
	Text     string
	Ref      *reportRef
	Children []*reportExpr
}

// reportRef is a cell, a range, or whole columns, on the report sheet (Sheet
// is empty) or on another. Columns are counted from 0 and rows from 1; rows
// are 0 for whole columns.
type reportRef struct {
	Sheet                string
	FromColumn, ToColumn int
	FromRow, ToRow       int
	Whole                bool
	written              string
	hasSheet, isRange    bool
}

// maximumReportFormula bounds one formula, and maximumReportDepth how far it
// may nest.
const (
	maximumReportFormula = 1000
	maximumReportDepth   = 40
)

var reportReference = regexp.MustCompile(`^(?:(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_.]*))!)?(?:\$?([A-Za-z]{1,2})\$?([0-9]{1,7})(?::\$?([A-Za-z]{1,2})\$?([0-9]{1,7}))?|\$?([A-Za-z]{1,2}):\$?([A-Za-z]{1,2}))`)

type reportToken struct {
	kind, text string
	number     float64
	ref        *reportRef
}

// columnNumberOf is a column's place from its letters: A is 0, AA is 26.
func columnNumberOf(letters string) int {
	total := 0
	for _, letter := range strings.ToUpper(letters) {
		total = total*26 + int(letter-'A') + 1
	}
	return total - 1
}

func isNameByte(c byte) bool {
	return c == '_' || c == '.' || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c >= 0x80
}

func tokenizeReport(source string) ([]reportToken, error) {
	var tokens []reportToken
	for index := 0; index < len(source); {
		c := source[index]
		if c == ' ' || c == '\t' || c == '\r' || c == '\n' {
			index++
			continue
		}
		if c == '"' {
			var value strings.Builder
			closed := false
			for index++; index < len(source); index++ {
				if source[index] != '"' {
					value.WriteByte(source[index])
					continue
				}
				if index+1 < len(source) && source[index+1] == '"' {
					value.WriteByte('"')
					index++
					continue
				}
				index, closed = index+1, true
				break
			}
			if !closed {
				return nil, errors.New("has text that is not closed with a quote")
			}
			tokens = append(tokens, reportToken{kind: "text", text: value.String()})
			continue
		}
		if match := reportReference.FindStringSubmatch(source[index:]); match != nil {
			length := len(match[0])
			// A name such as LOG10 or a column-like start of a word is not a cell.
			after := index + length
			if after >= len(source) || (!isNameByte(source[after]) && source[after] != '(' && source[after] != '!') {
				ref := &reportRef{written: match[0]}
				if match[1] != "" {
					ref.Sheet, ref.hasSheet = strings.ReplaceAll(match[1], "''", "'"), true
				} else if match[2] != "" {
					ref.Sheet, ref.hasSheet = match[2], true
				}
				if match[7] != "" {
					ref.Whole, ref.isRange = true, true
					ref.FromColumn, ref.ToColumn = columnNumberOf(match[7]), columnNumberOf(match[8])
				} else {
					ref.FromColumn = columnNumberOf(match[3])
					ref.FromRow, _ = strconv.Atoi(match[4])
					ref.ToColumn, ref.ToRow = ref.FromColumn, ref.FromRow
					if match[5] != "" {
						ref.isRange = true
						ref.ToColumn = columnNumberOf(match[5])
						ref.ToRow, _ = strconv.Atoi(match[6])
					}
					if ref.FromRow < 1 || ref.ToRow < 1 {
						return nil, errors.New("points to a row that does not exist")
					}
				}
				if ref.FromColumn > ref.ToColumn {
					ref.FromColumn, ref.ToColumn = ref.ToColumn, ref.FromColumn
				}
				if ref.FromRow > ref.ToRow {
					ref.FromRow, ref.ToRow = ref.ToRow, ref.FromRow
				}
				kind := "ref"
				if after < len(source) && source[after] == '#' && !ref.hasSheet && !ref.isRange {
					kind, ref.written = "spill", ref.written+"#"
					length++
				}
				tokens = append(tokens, reportToken{kind: kind, ref: ref})
				index += length
				continue
			}
		}
		switch {
		case (c >= '0' && c <= '9') || (c == '.' && index+1 < len(source) && source[index+1] >= '0' && source[index+1] <= '9'):
			start := index
			for index < len(source) && ((source[index] >= '0' && source[index] <= '9') || source[index] == '.') {
				index++
			}
			if index < len(source) && (source[index] == 'e' || source[index] == 'E') {
				index++
				if index < len(source) && (source[index] == '+' || source[index] == '-') {
					index++
				}
				for index < len(source) && source[index] >= '0' && source[index] <= '9' {
					index++
				}
			}
			number, err := strconv.ParseFloat(source[start:index], 64)
			if err != nil || math.IsInf(number, 0) {
				return nil, fmt.Errorf("has a number that cannot be read (%s)", source[start:index])
			}
			tokens = append(tokens, reportToken{kind: "number", number: number})
		case c == '_' || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z'):
			start := index
			for index < len(source) && isNameByte(source[index]) {
				index++
			}
			tokens = append(tokens, reportToken{kind: "name", text: source[start:index]})
		default:
			if index+1 < len(source) {
				if two := source[index : index+2]; two == "<>" || two == "<=" || two == ">=" {
					tokens = append(tokens, reportToken{kind: "op", text: two})
					index += 2
					continue
				}
			}
			if !strings.ContainsRune("+-*/^&=<>(),", rune(c)) {
				return nil, fmt.Errorf("uses %q, which a scheduled sheet cannot work out", string(rune(c)))
			}
			kind := "op"
			if strings.ContainsRune("(),", rune(c)) {
				kind = "punct"
			}
			tokens = append(tokens, reportToken{kind: kind, text: string(rune(c))})
			index++
		}
	}
	return tokens, nil
}

type reportParser struct {
	tokens []reportToken
	at     int
	depth  int
	// summary counts the grouped summaries being read.
	summary int
}

// parseReportFormula reads a formula that starts with =.
func parseReportFormula(expression string) (*reportExpr, error) {
	source := strings.TrimSpace(expression)
	if len(source) > maximumReportFormula {
		return nil, fmt.Errorf("is longer than %d characters", maximumReportFormula)
	}
	tokens, err := tokenizeReport(strings.TrimPrefix(source, "="))
	if err != nil {
		return nil, err
	}
	parser := &reportParser{tokens: tokens}
	node, err := parser.expression()
	if err == nil && parser.at != len(parser.tokens) {
		err = errors.New("cannot be read")
	}
	return node, err
}

func (p *reportParser) is(kind, text string) bool {
	return p.at < len(p.tokens) && p.tokens[p.at].kind == kind && p.tokens[p.at].text == text
}

func (p *reportParser) binary(next func() (*reportExpr, error), operators ...string) (*reportExpr, error) {
	left, err := next()
	for err == nil {
		operator := ""
		for _, each := range operators {
			if p.is("op", each) {
				operator = each
			}
		}
		if operator == "" {
			break
		}
		p.at++
		var right *reportExpr
		if right, err = next(); err == nil {
			left = &reportExpr{Kind: "binary", Op: operator, Children: []*reportExpr{left, right}}
		}
	}
	return left, err
}

func (p *reportParser) expression() (*reportExpr, error) {
	p.depth++
	defer func() { p.depth-- }()
	if p.depth > maximumReportDepth {
		return nil, errors.New("is nested too deeply")
	}
	return p.binary(p.concat, "=", "<>", "<", "<=", ">", ">=")
}

func (p *reportParser) concat() (*reportExpr, error) { return p.binary(p.add, "&") }
func (p *reportParser) add() (*reportExpr, error)    { return p.binary(p.term, "+", "-") }
func (p *reportParser) term() (*reportExpr, error)   { return p.binary(p.power, "*", "/") }

func (p *reportParser) power() (*reportExpr, error) {
	left, err := p.unary()
	if err == nil && p.is("op", "^") {
		p.at++
		var right *reportExpr
		p.depth++
		defer func() { p.depth-- }()
		if p.depth > maximumReportDepth {
			return nil, errors.New("is nested too deeply")
		}
		if right, err = p.power(); err == nil {
			left = &reportExpr{Kind: "binary", Op: "^", Children: []*reportExpr{left, right}}
		}
	}
	return left, err
}

func (p *reportParser) unary() (*reportExpr, error) {
	if p.is("op", "+") || p.is("op", "-") {
		operator := p.tokens[p.at].text
		p.at++
		p.depth++
		defer func() { p.depth-- }()
		if p.depth > maximumReportDepth {
			return nil, errors.New("is nested too deeply")
		}
		child, err := p.unary()
		if err != nil {
			return nil, err
		}
		return &reportExpr{Kind: "unary", Op: operator, Children: []*reportExpr{child}}, nil
	}
	return p.primary()
}

func (p *reportParser) primary() (*reportExpr, error) {
	if p.at >= len(p.tokens) {
		return nil, errors.New("is not finished")
	}
	token := p.tokens[p.at]
	switch token.kind {
	case "number":
		p.at++
		return &reportExpr{Kind: "number", Number: token.number}, nil
	case "text":
		p.at++
		return &reportExpr{Kind: "text", Text: token.text}, nil
	case "ref", "spill":
		p.at++
		return &reportExpr{Kind: token.kind, Ref: token.ref}, nil
	case "name":
		p.at++
		name := strings.ToUpper(token.text)
		if name == "TRUE" || name == "FALSE" {
			return &reportExpr{Kind: "boolean", Text: name}, nil
		}
		if !p.is("punct", "(") {
			// A grouped summary names its function alone.
			if p.summary > 0 && summaryFunctions[name] != "" {
				return &reportExpr{Kind: "name", Op: name}, nil
			}
			return nil, fmt.Errorf("uses the name %s, which a scheduled sheet cannot read", token.text)
		}
		p.at++
		call := &reportExpr{Kind: "call", Op: name}
		summary := name == "GROUPBY" || name == "PIVOTBY"
		if summary {
			p.summary++
			defer func() { p.summary-- }()
		}
		if !p.is("punct", ")") {
			for {
				var argument *reportExpr
				if summary && (p.is("punct", ",") || p.is("punct", ")")) {
					argument = &reportExpr{Kind: "omitted"}
				} else {
					var err error
					if argument, err = p.expression(); err != nil {
						return nil, err
					}
				}
				call.Children = append(call.Children, argument)
				if !p.is("punct", ",") {
					break
				}
				p.at++
			}
		}
		if !p.is("punct", ")") {
			return nil, errors.New("is missing a )")
		}
		p.at++
		return call, nil
	case "punct":
		if token.text == "(" {
			p.at++
			node, err := p.expression()
			if err != nil {
				return nil, err
			}
			if !p.is("punct", ")") {
				return nil, errors.New("is missing a )")
			}
			p.at++
			return node, nil
		}
	}
	return nil, errors.New("cannot be read")
}
