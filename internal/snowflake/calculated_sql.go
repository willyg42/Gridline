package snowflake

import (
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

type sqlExpression struct {
	SQL  string
	Args []any
}

type formulaToken struct {
	kind  string
	value string
}

type formulaNode struct {
	kind     string
	value    string
	children []*formulaNode
	// raw is set on a node that was already compiled (a lookup), kind "raw".
	raw *sqlExpression
}

type formulaParser struct {
	tokens   []formulaToken
	position int
}

func compileCalculatedFormula(expression string, resolveReference func(string) (sqlExpression, error)) (sqlExpression, error) {
	node, err := parseCalculatedFormula(expression)
	if err != nil {
		return sqlExpression{}, err
	}
	return compileFormulaNode(node, resolveReference)
}

func parseCalculatedFormula(expression string) (*formulaNode, error) {
	source := strings.TrimSpace(expression)
	if !strings.HasPrefix(source, "=") {
		return nil, errors.New("calculated-column formulas must start with =")
	}
	tokens, err := tokenizeCalculatedFormula(strings.TrimSpace(strings.TrimPrefix(source, "=")))
	if err != nil {
		return nil, err
	}
	parser := formulaParser{tokens: tokens}
	node, err := parser.parseExpression()
	if err != nil {
		return nil, err
	}
	if parser.position != len(parser.tokens) {
		return nil, errors.New("calculated-column formula contains unexpected input")
	}
	budget := letNodeLimit
	return expandLet(node, map[string]*formulaNode{}, &budget)
}

// letNodeLimit bounds a formula once its LET names are written out, since
// each use of a name repeats what the name stands for.
const letNodeLimit = 4000

// nodeCount is the number of nodes in a formula tree, counting no further
// than limit.
func nodeCount(node *formulaNode, limit int) int {
	count := 1
	for _, child := range node.children {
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
func expandLet(node *formulaNode, scope map[string]*formulaNode, budget *int) (*formulaNode, error) {
	*budget--
	if *budget < 0 {
		return nil, errors.New("calculated-column formula is too long once its LET names are written out")
	}
	switch {
	case node.kind == "name":
		bound, ok := scope[strings.ToUpper(node.value)]
		if !ok {
			return nil, fmt.Errorf("unknown name %q in calculated-column formula", node.value)
		}
		// Each use repeats the whole of what the name stands for.
		*budget -= nodeCount(bound, *budget+1)
		if *budget < 0 {
			return nil, errors.New("calculated-column formula is too long once its LET names are written out")
		}
		return bound, nil
	case node.kind == "function" && node.value == "LET":
		if len(node.children) < 3 || len(node.children)%2 == 0 {
			return nil, errors.New("LET takes pairs of a name and its value, then a calculation that uses them")
		}
		inner := make(map[string]*formulaNode, len(scope)+len(node.children)/2)
		for name, value := range scope {
			inner[name] = value
		}
		seen := map[string]bool{}
		for index := 0; index+1 < len(node.children); index += 2 {
			nameNode := node.children[index]
			if nameNode.kind != "name" {
				return nil, errors.New("each name in LET must be a word such as net, not a column, number or formula")
			}
			name := strings.ToUpper(nameNode.value)
			if seen[name] {
				return nil, fmt.Errorf("LET names %s twice", nameNode.value)
			}
			seen[name] = true
			value, err := expandLet(node.children[index+1], inner, budget)
			if err != nil {
				return nil, err
			}
			inner[name] = value
		}
		return expandLet(node.children[len(node.children)-1], inner, budget)
	case len(node.children) == 0:
		return node, nil
	}
	expanded := *node
	expanded.children = make([]*formulaNode, len(node.children))
	for index, child := range node.children {
		value, err := expandLet(child, scope, budget)
		if err != nil {
			return nil, err
		}
		expanded.children[index] = value
	}
	return &expanded, nil
}

func tokenizeCalculatedFormula(source string) ([]formulaToken, error) {
	tokens := make([]formulaToken, 0)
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
			tokens = append(tokens, formulaToken{kind: "reference", value: value})
			index += end + 2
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
			tokens = append(tokens, formulaToken{kind: "string", value: value.String()})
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
			tokens = append(tokens, formulaToken{kind: "number", value: value})
			continue
		}
		if unicode.IsLetter(character) || source[index] == '_' {
			start := index
			for index < len(source) {
				current := rune(source[index])
				if !unicode.IsLetter(current) && !unicode.IsDigit(current) && source[index] != '_' {
					break
				}
				index++
			}
			tokens = append(tokens, formulaToken{kind: "identifier", value: source[start:index]})
			continue
		}
		if index+1 < len(source) {
			candidate := source[index : index+2]
			if candidate == "<>" || candidate == "<=" || candidate == ">=" {
				tokens = append(tokens, formulaToken{kind: "operator", value: candidate})
				index += 2
				continue
			}
		}
		if strings.ContainsRune("+-*/^&=<>", character) {
			tokens = append(tokens, formulaToken{kind: "operator", value: string(character)})
			index++
			continue
		}
		if strings.ContainsRune("(),", character) {
			tokens = append(tokens, formulaToken{kind: "punctuation", value: string(character)})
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

func (parser *formulaParser) current() *formulaToken {
	if parser.position >= len(parser.tokens) {
		return nil
	}
	return &parser.tokens[parser.position]
}

func (parser *formulaParser) consume(kind, value string) (formulaToken, error) {
	token := parser.current()
	if token == nil || token.kind != kind || (value != "" && token.value != value) {
		return formulaToken{}, errors.New("invalid calculated-column formula")
	}
	parser.position++
	return *token, nil
}

func (parser *formulaParser) parseExpression() (*formulaNode, error) {
	left, err := parser.parseConcat()
	if err != nil {
		return nil, err
	}
	for parser.current() != nil && parser.current().kind == "operator" && containsString([]string{"=", "<>", "<", "<=", ">", ">="}, parser.current().value) {
		operator := parser.current().value
		parser.position++
		right, err := parser.parseConcat()
		if err != nil {
			return nil, err
		}
		left = &formulaNode{kind: "binary", value: operator, children: []*formulaNode{left, right}}
	}
	return left, nil
}

func (parser *formulaParser) parseConcat() (*formulaNode, error) {
	return parser.parseBinary(parser.parseAdd, []string{"&"})
}

func (parser *formulaParser) parseAdd() (*formulaNode, error) {
	return parser.parseBinary(parser.parseTerm, []string{"+", "-"})
}

func (parser *formulaParser) parseTerm() (*formulaNode, error) {
	return parser.parseBinary(parser.parsePower, []string{"*", "/"})
}

func (parser *formulaParser) parseBinary(next func() (*formulaNode, error), operators []string) (*formulaNode, error) {
	left, err := next()
	if err != nil {
		return nil, err
	}
	for parser.current() != nil && parser.current().kind == "operator" && containsString(operators, parser.current().value) {
		operator := parser.current().value
		parser.position++
		right, err := next()
		if err != nil {
			return nil, err
		}
		left = &formulaNode{kind: "binary", value: operator, children: []*formulaNode{left, right}}
	}
	return left, nil
}

func (parser *formulaParser) parsePower() (*formulaNode, error) {
	left, err := parser.parseUnary()
	if err != nil {
		return nil, err
	}
	if parser.current() != nil && parser.current().value == "^" {
		parser.position++
		right, err := parser.parsePower()
		if err != nil {
			return nil, err
		}
		return &formulaNode{kind: "binary", value: "^", children: []*formulaNode{left, right}}, nil
	}
	return left, nil
}

func (parser *formulaParser) parseUnary() (*formulaNode, error) {
	if parser.current() != nil && parser.current().kind == "operator" && (parser.current().value == "+" || parser.current().value == "-") {
		operator := parser.current().value
		parser.position++
		child, err := parser.parseUnary()
		if err != nil {
			return nil, err
		}
		return &formulaNode{kind: "unary", value: operator, children: []*formulaNode{child}}, nil
	}
	return parser.parsePrimary()
}

func (parser *formulaParser) parsePrimary() (*formulaNode, error) {
	token := parser.current()
	if token == nil {
		return nil, errors.New("incomplete calculated-column formula")
	}
	switch token.kind {
	case "number", "string", "reference":
		parser.position++
		return &formulaNode{kind: token.kind, value: token.value}, nil
	case "identifier":
		name := strings.ToUpper(token.value)
		parser.position++
		if name == "TRUE" || name == "FALSE" {
			return &formulaNode{kind: "boolean", value: name}, nil
		}
		if next := parser.current(); next == nil || next.kind != "punctuation" || next.value != "(" {
			// A word on its own is a LET name, which expandLet replaces.
			return &formulaNode{kind: "name", value: token.value}, nil
		}
		parser.position++
		arguments := make([]*formulaNode, 0)
		if parser.current() == nil || parser.current().value != ")" {
			for {
				argument, err := parser.parseExpression()
				if err != nil {
					return nil, err
				}
				arguments = append(arguments, argument)
				if parser.current() == nil || parser.current().value != "," {
					break
				}
				parser.position++
			}
		}
		if _, err := parser.consume("punctuation", ")"); err != nil {
			return nil, err
		}
		return &formulaNode{kind: "function", value: name, children: arguments}, nil
	case "punctuation":
		if token.value != "(" {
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

func compileFormulaNode(node *formulaNode, resolveReference func(string) (sqlExpression, error)) (sqlExpression, error) {
	switch node.kind {
	case "number":
		value, _ := strconv.ParseFloat(node.value, 64)
		return sqlExpression{SQL: "?", Args: []any{value}}, nil
	case "string":
		return sqlExpression{SQL: "?", Args: []any{node.value}}, nil
	case "boolean":
		return sqlExpression{SQL: node.value}, nil
	case "reference":
		return resolveReference(node.value)
	case "raw":
		return *node.raw, nil
	case "unary":
		child, err := compileFormulaNode(node.children[0], resolveReference)
		if err != nil {
			return sqlExpression{}, err
		}
		return sqlExpression{SQL: "(" + node.value + child.SQL + ")", Args: child.Args}, nil
	case "binary":
		left, err := compileFormulaNode(node.children[0], resolveReference)
		if err != nil {
			return sqlExpression{}, err
		}
		right, err := compileFormulaNode(node.children[1], resolveReference)
		if err != nil {
			return sqlExpression{}, err
		}
		args := append(append([]any{}, left.Args...), right.Args...)
		switch node.value {
		case "^":
			return sqlExpression{SQL: "POW(" + left.SQL + ", " + right.SQL + ")", Args: args}, nil
		case "&":
			return sqlExpression{SQL: "(COALESCE(TO_VARCHAR(" + left.SQL + "), '') || COALESCE(TO_VARCHAR(" + right.SQL + "), ''))", Args: args}, nil
		case "/":
			return sqlExpression{SQL: "(" + left.SQL + " / NULLIF(" + right.SQL + ", 0))", Args: args}, nil
		default:
			return sqlExpression{SQL: "(" + left.SQL + " " + node.value + " " + right.SQL + ")", Args: args}, nil
		}
	case "function":
		return compileFormulaFunction(node.value, node.children, resolveReference)
	default:
		return sqlExpression{}, errors.New("invalid calculated-column formula")
	}
}

func compileFormulaFunction(name string, nodes []*formulaNode, resolveReference func(string) (sqlExpression, error)) (sqlExpression, error) {
	allowedArguments := map[string][2]int{
		"IF": {2, 3}, "ROUND": {1, 2}, "ABS": {1, 1}, "COALESCE": {1, 20},
		"YEAR": {1, 1}, "MONTH": {1, 1}, "DAY": {1, 1}, "UPPER": {1, 1},
		"LOWER": {1, 1}, "LEN": {1, 1}, "CONCAT": {1, 20}, "TRIM": {1, 1},
		"LEFT": {1, 2}, "RIGHT": {1, 2}, "AND": {1, 20}, "OR": {1, 20}, "NOT": {1, 1},
		"IFERROR": {2, 2}, "IFS": {2, 40}, "ISBLANK": {1, 1}, "MOD": {2, 2}, "SIGN": {1, 1},
		"FLOOR": {1, 1}, "CEILING": {1, 1}, "POWER": {2, 2}, "VALUE": {1, 1}, "QUARTER": {1, 1},
		"EOMONTH": {2, 2}, "EDATE": {2, 2}, "CONTAINS": {2, 2}, "SUBSTITUTE": {3, 3},
		"SWITCH": {3, 41}, "MIN": {1, 20}, "MAX": {1, 20}, "DATE": {3, 3}, "WEEKDAY": {1, 2},
		"DAYS": {2, 2}, "DATEDIF": {3, 3}, "FIND": {2, 3}, "TEXT": {2, 2},
		"TEXTBEFORE": {2, 5}, "TEXTAFTER": {2, 5},
		"MID": {3, 3}, "PROPER": {1, 1}, "ROUNDUP": {1, 2}, "ROUNDDOWN": {1, 2}, "INT": {1, 1},
		"ISNUMBER": {1, 1}, "CHOOSE": {2, 41}, "TODAY": {0, 0}, "NETWORKDAYS": {2, 2}, "TEXTJOIN": {3, 21},
	}
	if name == "LOOKUP" {
		return sqlExpression{}, errors.New(lookupUsage)
	}
	rangeLimit, ok := allowedArguments[name]
	if !ok {
		return sqlExpression{}, fmt.Errorf("function %s is not supported in warehouse calculated columns", name)
	}
	if len(nodes) < rangeLimit[0] || len(nodes) > rangeLimit[1] {
		return sqlExpression{}, fmt.Errorf("function %s expects %d to %d arguments", name, rangeLimit[0], rangeLimit[1])
	}
	arguments := make([]sqlExpression, len(nodes))
	for index, node := range nodes {
		compiled, err := compileFormulaNode(node, resolveReference)
		if err != nil {
			return sqlExpression{}, err
		}
		arguments[index] = compiled
	}
	blankEmptyResults(nodes, arguments, resultPositions(name, len(nodes)))
	allArgs := make([]any, 0)
	for _, argument := range arguments {
		allArgs = append(allArgs, argument.Args...)
	}
	sqlArguments := make([]string, len(arguments))
	for index, argument := range arguments {
		sqlArguments[index] = argument.SQL
	}
	switch name {
	case "IF":
		if len(sqlArguments) == 2 {
			sqlArguments = append(sqlArguments, "FALSE")
		}
		return sqlExpression{SQL: "IFF(" + strings.Join(sqlArguments, ", ") + ")", Args: allArgs}, nil
	case "YEAR", "MONTH", "DAY":
		return sqlExpression{SQL: "DATE_PART('" + name + "', " + sqlArguments[0] + ")", Args: allArgs}, nil
	case "LEN":
		return sqlExpression{SQL: "LENGTH(TO_VARCHAR(" + sqlArguments[0] + "))", Args: allArgs}, nil
	case "AND", "OR":
		return sqlExpression{SQL: "(" + strings.Join(sqlArguments, " "+name+" ") + ")", Args: allArgs}, nil
	case "NOT":
		return sqlExpression{SQL: "(NOT " + sqlArguments[0] + ")", Args: allArgs}, nil
	case "LEFT", "RIGHT":
		if len(sqlArguments) == 1 {
			sqlArguments = append(sqlArguments, "1")
		}
		return sqlExpression{SQL: name + "(TO_VARCHAR(" + sqlArguments[0] + "), " + sqlArguments[1] + ")", Args: allArgs}, nil
	case "IFERROR":
		// Division by zero already gives a blank in the warehouse, so a blank result is what
		// stands in for an error.
		return sqlExpression{SQL: "COALESCE(" + sqlArguments[0] + ", " + sqlArguments[1] + ")", Args: allArgs}, nil
	case "IFS":
		if len(sqlArguments)%2 != 0 {
			return sqlExpression{}, errors.New("function IFS expects pairs of a condition and a value")
		}
		var builder strings.Builder
		builder.WriteString("CASE")
		for index := 0; index < len(sqlArguments); index += 2 {
			builder.WriteString(" WHEN " + sqlArguments[index] + " THEN " + sqlArguments[index+1])
		}
		builder.WriteString(" END")
		return sqlExpression{SQL: builder.String(), Args: allArgs}, nil
	case "ISBLANK":
		return sqlExpression{SQL: "(COALESCE(TO_VARCHAR(" + sqlArguments[0] + "), '') = '')", Args: allArgs}, nil
	case "MOD":
		// The result takes the sign of the divisor, and a zero divisor gives a blank.
		args := append(append(append(append([]any{}, arguments[0].Args...), arguments[1].Args...), arguments[0].Args...), arguments[1].Args...)
		return sqlExpression{SQL: "(" + sqlArguments[0] + " - NULLIF(" + sqlArguments[1] + ", 0) * FLOOR(" + sqlArguments[0] + " / NULLIF(" + sqlArguments[1] + ", 0)))", Args: args}, nil
	case "SIGN":
		return sqlExpression{SQL: "SIGN(" + sqlArguments[0] + ")", Args: allArgs}, nil
	case "FLOOR":
		return sqlExpression{SQL: "FLOOR(" + sqlArguments[0] + ")", Args: allArgs}, nil
	case "CEILING":
		return sqlExpression{SQL: "CEIL(" + sqlArguments[0] + ")", Args: allArgs}, nil
	case "POWER":
		return sqlExpression{SQL: "POW(" + sqlArguments[0] + ", " + sqlArguments[1] + ")", Args: allArgs}, nil
	case "VALUE":
		return sqlExpression{SQL: "TRY_TO_DOUBLE(TRIM(TO_VARCHAR(" + sqlArguments[0] + ")))", Args: allArgs}, nil
	case "QUARTER":
		return sqlExpression{SQL: "DATE_PART('QUARTER', TRY_TO_DATE(TO_VARCHAR(" + sqlArguments[0] + ")))", Args: allArgs}, nil
	case "EOMONTH":
		return sqlExpression{SQL: "LAST_DAY(DATEADD('month', TRUNC(" + sqlArguments[1] + "), TRY_TO_DATE(TO_VARCHAR(" + sqlArguments[0] + "))))", Args: reorderedArgs(arguments, 1, 0)}, nil
	case "EDATE":
		return sqlExpression{SQL: "DATEADD('month', TRUNC(" + sqlArguments[1] + "), TRY_TO_DATE(TO_VARCHAR(" + sqlArguments[0] + ")))", Args: reorderedArgs(arguments, 1, 0)}, nil
	case "CONTAINS":
		return sqlExpression{SQL: "(POSITION(LOWER(TO_VARCHAR(" + sqlArguments[1] + ")), LOWER(TO_VARCHAR(" + sqlArguments[0] + "))) > 0)", Args: reorderedArgs(arguments, 1, 0)}, nil
	case "SUBSTITUTE":
		return sqlExpression{SQL: "REPLACE(TO_VARCHAR(" + sqlArguments[0] + "), TO_VARCHAR(" + sqlArguments[1] + "), TO_VARCHAR(" + sqlArguments[2] + "))", Args: allArgs}, nil
	case "SWITCH":
		// SWITCH(value, match, result, ..., [default]): an odd number of arguments after the
		// value ends with the default.
		var builder strings.Builder
		builder.WriteString("CASE " + sqlArguments[0])
		rest := sqlArguments[1:]
		for len(rest) >= 2 {
			builder.WriteString(" WHEN " + rest[0] + " THEN " + rest[1])
			rest = rest[2:]
		}
		if len(rest) == 1 {
			builder.WriteString(" ELSE " + rest[0])
		}
		builder.WriteString(" END")
		return sqlExpression{SQL: builder.String(), Args: allArgs}, nil
	case "MIN", "MAX":
		// Row-wise: the smallest or largest of the values, ignoring blanks and text.
		function := map[string]string{"MIN": "LEAST_IGNORE_NULLS", "MAX": "GREATEST_IGNORE_NULLS"}[name]
		for index := range sqlArguments {
			sqlArguments[index] = "TRY_TO_DOUBLE(TO_VARCHAR(" + sqlArguments[index] + "))"
		}
		return sqlExpression{SQL: function + "(" + strings.Join(sqlArguments, ", ") + ")", Args: allArgs}, nil
	case "DATE":
		// Months and days outside their range roll over into the next period, as in a spreadsheet.
		return sqlExpression{SQL: "DATE_FROM_PARTS(TRUNC(" + sqlArguments[0] + "), TRUNC(" + sqlArguments[1] + "), TRUNC(" + sqlArguments[2] + "))", Args: allArgs}, nil
	case "WEEKDAY":
		kind := "1"
		if len(nodes) == 2 {
			if nodes[1].kind != "number" || !containsString([]string{"1", "2", "3"}, nodes[1].value) {
				return sqlExpression{}, errors.New("function WEEKDAY expects a type of 1 (Sunday is 1), 2 (Monday is 1) or 3 (Monday is 0)")
			}
			kind = nodes[1].value
		}
		day := "DAYOFWEEKISO(TRY_TO_DATE(TO_VARCHAR(" + sqlArguments[0] + ")))"
		expression := map[string]string{"1": "(MOD(" + day + ", 7) + 1)", "2": day, "3": "(" + day + " - 1)"}[kind]
		return sqlExpression{SQL: expression, Args: reorderedArgs(arguments, 0)}, nil
	case "DAYS":
		return sqlExpression{SQL: "DATEDIFF('day', TRY_TO_DATE(TO_VARCHAR(" + sqlArguments[1] + ")), TRY_TO_DATE(TO_VARCHAR(" + sqlArguments[0] + ")))", Args: reorderedArgs(arguments, 1, 0)}, nil
	case "DATEDIF":
		// Whole days, months or years from the first date to the second; blank when the second is earlier.
		unit := ""
		if nodes[2].kind == "string" {
			unit = strings.ToUpper(strings.TrimSpace(nodes[2].value))
		}
		start := "TRY_TO_DATE(TO_VARCHAR(" + sqlArguments[0] + "))"
		end := "TRY_TO_DATE(TO_VARCHAR(" + sqlArguments[1] + "))"
		switch unit {
		case "D":
			return sqlExpression{SQL: "IFF(" + end + " >= " + start + ", DATEDIFF('day', " + start + ", " + end + "), NULL)", Args: reorderedArgs(arguments, 1, 0, 0, 1)}, nil
		case "M", "Y":
			months := "IFF(" + end + " >= " + start + ", DATEDIFF('month', " + start + ", " + end + ") - IFF(DAY(" + end + ") < DAY(" + start + "), 1, 0), NULL)"
			if unit == "Y" {
				months = "FLOOR(" + months + " / 12)"
			}
			return sqlExpression{SQL: months, Args: reorderedArgs(arguments, 1, 0, 0, 1, 1, 0)}, nil
		}
		return sqlExpression{}, errors.New(`function DATEDIF expects "D", "M" or "Y" as its unit, written as text`)
	case "FIND":
		// Case-sensitive, counting from 1; blank when the text is not found.
		position := "1"
		if len(sqlArguments) == 3 {
			position = sqlArguments[2]
		}
		return sqlExpression{SQL: "NULLIF(POSITION(TO_VARCHAR(" + sqlArguments[0] + "), TO_VARCHAR(" + sqlArguments[1] + "), " + position + "), 0)", Args: allArgs}, nil
	case "TEXTBEFORE", "TEXTAFTER":
		return textSplitSQL(name, nodes, arguments)
	case "MID":
		// Counting from 1; a start before 1 or a negative count is blank, as an error would be.
		return sqlExpression{SQL: "IFF(" + sqlArguments[1] + " >= 1 AND " + sqlArguments[2] + " >= 0, SUBSTR(TO_VARCHAR(" + sqlArguments[0] + "), TRUNC(" + sqlArguments[1] + "), TRUNC(" + sqlArguments[2] + ")), NULL)", Args: reorderedArgs(arguments, 1, 2, 0, 1, 2)}, nil
	case "PROPER":
		// A letter after anything that is not a letter starts a word, digits and apostrophes included.
		return sqlExpression{SQL: "INITCAP(TO_VARCHAR(" + sqlArguments[0] + "), ?)", Args: append(reorderedArgs(arguments, 0), properDelimiters)}, nil
	case "ROUNDUP", "ROUNDDOWN":
		// A number typed in the formula reaches Snowflake as a FLOAT, where 1.1 is a little
		// over 1.1 and 1.15 a little under. Read through its shortest text as an exact
		// decimal it is 1.1 again, so ROUNDUP(1.1, 2) is 1.1 as in a cell. (A float fallback
		// cannot be offered beside it: COALESCE would turn both back into floats.) A value
		// of 26 or more whole digits does not fit and is blank.
		digits, digitArgs := "0", []any{}
		if len(arguments) == 2 {
			// A whole-number type: a FLOAT scale would turn the rounding back into float arithmetic.
			digits, digitArgs = "TRUNC("+sqlArguments[1]+")::INTEGER", arguments[1].Args
		}
		exact := "TRY_TO_DECIMAL(TO_VARCHAR(" + sqlArguments[0] + "), 38, 12)"
		args := append(append(append([]any{}, arguments[0].Args...), arguments[0].Args...), digitArgs...)
		if name == "ROUNDDOWN" {
			return sqlExpression{SQL: "TRUNC(" + exact + ", " + digits + ")", Args: append(append([]any{}, arguments[0].Args...), digitArgs...)}, nil
		}
		// Away from zero: the size is rounded up at that scale and the sign put back.
		return sqlExpression{SQL: "(SIGN(" + exact + ") * CEIL(ABS(" + exact + "), " + digits + "))", Args: args}, nil
	case "INT":
		return sqlExpression{SQL: "FLOOR(" + sqlArguments[0] + ")", Args: allArgs}, nil
	case "ISNUMBER":
		return sqlExpression{SQL: "COALESCE(TYPEOF(TO_VARIANT(" + sqlArguments[0] + ")) IN ('INTEGER', 'DECIMAL', 'DOUBLE'), FALSE)", Args: allArgs}, nil
	case "CHOOSE":
		// The value at a position counted from 1; any other position is blank.
		var builder strings.Builder
		builder.WriteString("CASE TRUNC(" + sqlArguments[0] + ")")
		for index := 1; index < len(sqlArguments); index++ {
			builder.WriteString(fmt.Sprintf(" WHEN %d THEN %s", index, sqlArguments[index]))
		}
		builder.WriteString(" END")
		return sqlExpression{SQL: builder.String(), Args: allArgs}, nil
	case "TODAY":
		return sqlExpression{SQL: "CURRENT_DATE()"}, nil
	case "NETWORKDAYS":
		return networkDaysSQL(arguments[0], arguments[1]), nil
	case "TEXTJOIN":
		// TEXTJOIN(delimiter, ignore_empty, text, ...): ignore_empty is written TRUE or FALSE.
		if nodes[1].kind != "boolean" {
			return sqlExpression{}, errors.New("function TEXTJOIN expects TRUE or FALSE, written as such, for whether to skip empty values")
		}
		pieces := make([]string, 0, len(sqlArguments)-2)
		for _, piece := range sqlArguments[2:] {
			if nodes[1].value == "TRUE" {
				pieces = append(pieces, "NULLIF(TO_VARCHAR("+piece+"), '')")
			} else {
				pieces = append(pieces, "COALESCE(TO_VARCHAR("+piece+"), '')")
			}
		}
		order := []int{}
		for index := 2; index < len(arguments); index++ {
			order = append(order, index)
		}
		return sqlExpression{SQL: "ARRAY_TO_STRING(ARRAY_CONSTRUCT_COMPACT(" + strings.Join(pieces, ", ") + "), COALESCE(TO_VARCHAR(" + sqlArguments[0] + "), ''))", Args: append(reorderedArgs(arguments, order...), arguments[0].Args...)}, nil
	case "TEXT":
		if nodes[1].kind != "string" {
			return sqlExpression{}, errors.New("function TEXT expects its format as text, such as \"#,##0.00\" or \"yyyy-mm-dd\"")
		}
		sql, err := textFormatSQL(arguments[0].SQL, nodes[1].value)
		if err != nil {
			return sqlExpression{}, err
		}
		return sqlExpression{SQL: sql, Args: reorderedArgs(arguments, 0)}, nil
	case "CONCAT":
		for index := range sqlArguments {
			sqlArguments[index] = "COALESCE(TO_VARCHAR(" + sqlArguments[index] + "), '')"
		}
		return sqlExpression{SQL: "CONCAT(" + strings.Join(sqlArguments, ", ") + ")", Args: allArgs}, nil
	default:
		return sqlExpression{SQL: name + "(" + strings.Join(sqlArguments, ", ") + ")", Args: allArgs}, nil
	}
}

// properDelimiters are the characters after which PROPER starts a word: every
// ASCII character that is not a letter, and the common spaces, dashes, quotes
// and punctuation beyond ASCII.
const properDelimiters = " \t\n\r\f\v!\"#$%&'()*+,-./0123456789:;<=>?@[\\]^_`{|}~" +
	"\u00a0\u2000\u2001\u2002\u2003\u2009\u200a\u202f\u3000" + // spaces
	"\u2010\u2011\u2012\u2013\u2014\u2015\u2018\u2019\u201a\u201c\u201d\u201e\u2026\u00ab\u00bb\u00b7\u2022\u00bf\u00a1" // dashes, quotes and other punctuation

// networkDaysSQL counts the Mondays to Fridays from start to end, both
// included, negative when the end is first. weekdays(d) counts them from
// Monday 1970-01-05 up to d, so the count is weekdays(last + 1) - weekdays(first).
func networkDaysSQL(start, end sqlExpression) sqlExpression {
	var builder strings.Builder
	args := make([]any, 0)
	write := func(text string) { builder.WriteString(text) }
	date := func(expression sqlExpression) {
		write("TRY_TO_DATE(TO_VARCHAR(" + expression.SQL + "))")
		args = append(args, expression.Args...)
	}
	weekdays := func(expression sqlExpression, plusOne bool) {
		days := func() {
			write("DATEDIFF('day', '1970-01-05'::DATE, ")
			date(expression)
			if plusOne {
				write(" + 1")
			}
			write(")")
		}
		write("(5 * FLOOR(")
		days()
		write(" / 7) + LEAST(")
		days()
		write(" - 7 * FLOOR(")
		days()
		write(" / 7), 5))")
	}
	write("IFF(")
	date(end)
	write(" >= ")
	date(start)
	write(", ")
	weekdays(end, true)
	write(" - ")
	weekdays(start, false)
	write(", ")
	weekdays(end, false)
	write(" - ")
	weekdays(start, true)
	write(")")
	return sqlExpression{SQL: builder.String(), Args: args}
}

// reorderedArgs joins the bound values of arguments in the order their SQL appears.
// textSplitSQL writes TEXTBEFORE(text, delimiter, [instance], [match_mode],
// [match_end]) and TEXTAFTER: the text before or after the instance-th
// delimiter, counting from 1. With match_end 1 the end of the text counts as
// one more delimiter, so the last piece is found too. Not found is blank, as
// FIND is. Matching respects case (match_mode 0); match_mode and match_end are
// written as the numbers 0 or 1.
func textSplitSQL(name string, nodes []*formulaNode, arguments []sqlExpression) (sqlExpression, error) {
	flag := func(index int, label string) (bool, error) {
		if len(nodes) <= index {
			return false, nil
		}
		if nodes[index].kind != "number" || (nodes[index].value != "0" && nodes[index].value != "1") {
			return false, fmt.Errorf("function %s expects its %s as 0 or 1", name, label)
		}
		return nodes[index].value == "1", nil
	}
	insensitive, err := flag(3, "match mode")
	if err != nil {
		return sqlExpression{}, err
	}
	if insensitive {
		return sqlExpression{}, fmt.Errorf("function %s respects case in warehouse calculated columns; use match mode 0", name)
	}
	matchEnd, err := flag(4, "match end")
	if err != nil {
		return sqlExpression{}, err
	}
	text, delimiter := "TO_VARCHAR("+arguments[0].SQL+")", "TO_VARCHAR("+arguments[1].SQL+")"
	parts := "SPLIT(" + text + ", " + delimiter + ")"
	instance, order := "1", []int{}
	if len(nodes) > 2 {
		instance = arguments[2].SQL
	}
	// pieces lists the arguments in the order their SQL uses them; the
	// instance is literal when it was left out.
	pieces := func(indexes ...int) {
		for _, index := range indexes {
			if index == 2 && len(nodes) <= 2 {
				continue
			}
			order = append(order, index)
		}
	}
	found := "(" + instance + ") >= 1 AND ARRAY_SIZE(" + parts + ") > (" + instance + ")"
	pieces(2, 0, 1, 2)
	var result string
	if name == "TEXTBEFORE" {
		result = "ARRAY_TO_STRING(ARRAY_SLICE(" + parts + ", 0, " + instance + "), " + delimiter + ")"
		pieces(0, 1, 2, 1)
	} else {
		result = "ARRAY_TO_STRING(ARRAY_SLICE(" + parts + ", " + instance + ", ARRAY_SIZE(" + parts + ")), " + delimiter + ")"
		pieces(0, 1, 2, 0, 1, 1)
	}
	sql := "CASE WHEN " + found + " THEN " + result
	if matchEnd {
		sql += " WHEN (" + instance + ") >= 1 AND ARRAY_SIZE(" + parts + ") = (" + instance + ") THEN "
		pieces(2, 0, 1, 2)
		if name == "TEXTBEFORE" {
			sql += text
			pieces(0)
		} else {
			sql += "''"
		}
	}
	return sqlExpression{SQL: sql + " END", Args: reorderedArgs(arguments, order...)}, nil
}

func reorderedArgs(arguments []sqlExpression, order ...int) []any {
	args := make([]any, 0)
	for _, index := range order {
		args = append(args, arguments[index].Args...)
	}
	return args
}

func containsString(values []string, candidate string) bool {
	for _, value := range values {
		if value == candidate {
			return true
		}
	}
	return false
}

// textDateFormats are the date formats TEXT accepts, with the warehouse's format for each.
var textDateFormats = map[string]string{
	"yyyy-mm-dd": "YYYY-MM-DD", "dd/mm/yyyy": "DD/MM/YYYY", "mm/dd/yyyy": "MM/DD/YYYY", "dd-mmm-yyyy": "DD-MON-YYYY",
	"mmm yyyy": "MON YYYY", "mmmm yyyy": "MMMM YYYY", "yyyy-mm": "YYYY-MM", "yyyy": "YYYY", "mmm": "MON", "mmmm": "MMMM",
}

var textNumberFormat = regexp.MustCompile(`^(#,##)?0(?:\.(0{1,6}))?(%)?$`)

// textFormatSQL turns a value into text in one of a short list of formats: numbers as
// 0, 0.00, #,##0, #,##0.00 or either with a trailing %, and dates as listed in
// textDateFormats. Anything else is refused with the list, so a format is never
// guessed at.
func textFormatSQL(value, format string) (string, error) {
	lowered := strings.ToLower(strings.TrimSpace(format))
	if layout, ok := textDateFormats[lowered]; ok {
		return "TO_VARCHAR(TRY_TO_DATE(TO_VARCHAR(" + value + ")), '" + layout + "')", nil
	}
	if match := textNumberFormat.FindStringSubmatch(strings.TrimSpace(format)); match != nil {
		digits := "999999999999990"
		if match[1] != "" {
			digits = "999,999,999,999,990"
		}
		if match[2] != "" {
			digits += "." + match[2]
		}
		number := "TRY_TO_DOUBLE(TO_VARCHAR(" + value + "))"
		if match[3] != "" {
			return "(TO_VARCHAR(" + number + " * 100, 'FM" + digits + "') || '%')", nil
		}
		return "TO_VARCHAR(" + number + ", 'FM" + digits + "')", nil
	}
	return "", fmt.Errorf("TEXT does not support the format %q; use 0, 0.00, #,##0, #,##0.00 (any of them with %% at the end) or one of the dates yyyy-mm-dd, dd/mm/yyyy, mm/dd/yyyy, dd-mmm-yyyy, mmm yyyy, mmmm yyyy, yyyy-mm, yyyy, mmm, mmmm", format)
}

// resultPositions is which arguments of a branching function are its possible
// results.
func resultPositions(name string, count int) []int {
	var positions []int
	switch name {
	case "IF":
		positions = []int{1, 2}
	case "IFERROR":
		positions = []int{0, 1}
	case "IFS":
		for index := 1; index < count; index += 2 {
			positions = append(positions, index)
		}
	case "CHOOSE":
		for index := 1; index < count; index++ {
			positions = append(positions, index)
		}
	case "SWITCH":
		for index := 2; index < count; index += 2 {
			positions = append(positions, index)
		}
		if count > 1 && (count-1)%2 == 1 {
			positions = append(positions, count-1)
		}
	}
	kept := positions[:0]
	for _, position := range positions {
		if position < count {
			kept = append(kept, position)
		}
	}
	return kept
}

// blankEmptyResults turns an "" result into a blank (NULL) when another result
// is not text, as in =IF([Sales] > 100, [Sales], ""). Snowflake gives a
// branching expression one type, so it would otherwise try to read "" as a
// number and fail the whole query. A blank shows and counts the same as "",
// and & and ISBLANK already treat the two alike. Results that are all text
// keep "".
func blankEmptyResults(nodes []*formulaNode, arguments []sqlExpression, positions []int) {
	textOnly := true
	for _, position := range positions {
		if nodes[position].kind != "string" {
			textOnly = false
		}
	}
	if textOnly {
		return
	}
	for _, position := range positions {
		if nodes[position].kind == "string" && nodes[position].value == "" {
			arguments[position] = sqlExpression{SQL: "NULL"}
		}
	}
}
