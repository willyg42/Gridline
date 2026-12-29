package snowflake

import (
	"errors"
	"fmt"
	"github.com/willyg42/gridline/internal/formula"
	"strconv"
	"strings"
)

// sheetRangeUsage says where a calculated column can read a blank sheet.
const sheetRangeUsage = "a calculated column reads a blank sheet's range only inside XLOOKUP, such as XLOOKUP([Rep], Quotas!A2:A20, Quotas!B2:B20)"

type sqlExpression struct {
	SQL  string
	Args []any
}

func compileCalculatedFormula(expression string, resolveReference func(string) (sqlExpression, error)) (sqlExpression, error) {
	node, err := formula.Parse(expression)
	if err != nil {
		return sqlExpression{}, err
	}
	return compileFormulaNode(node, resolveReference)
}

func compileFormulaNode(node *formula.Node, resolveReference func(string) (sqlExpression, error)) (sqlExpression, error) {
	switch node.Kind {
	case "number":
		value, _ := strconv.ParseFloat(node.Value, 64)
		return sqlExpression{SQL: "?", Args: []any{value}}, nil
	case "string":
		return sqlExpression{SQL: "?", Args: []any{node.Value}}, nil
	case "boolean":
		return sqlExpression{SQL: node.Value}, nil
	case "reference":
		return resolveReference(node.Value)
	case "raw":
		return *node.Raw.(*sqlExpression), nil
	case "unary":
		child, err := compileFormulaNode(node.Children[0], resolveReference)
		if err != nil {
			return sqlExpression{}, err
		}
		return sqlExpression{SQL: "(" + node.Value + child.SQL + ")", Args: child.Args}, nil
	case "binary":
		left, err := compileFormulaNode(node.Children[0], resolveReference)
		if err != nil {
			return sqlExpression{}, err
		}
		right, err := compileFormulaNode(node.Children[1], resolveReference)
		if err != nil {
			return sqlExpression{}, err
		}
		args := append(append([]any{}, left.Args...), right.Args...)
		switch node.Value {
		case "^":
			return sqlExpression{SQL: "POW(" + left.SQL + ", " + right.SQL + ")", Args: args}, nil
		case "&":
			return sqlExpression{SQL: "(COALESCE(TO_VARCHAR(" + left.SQL + "), '') || COALESCE(TO_VARCHAR(" + right.SQL + "), ''))", Args: args}, nil
		case "/":
			return sqlExpression{SQL: "(" + left.SQL + " / NULLIF(" + right.SQL + ", 0))", Args: args}, nil
		default:
			return sqlExpression{SQL: "(" + left.SQL + " " + node.Value + " " + right.SQL + ")", Args: args}, nil
		}
	case "function":
		return compileFormulaFunction(node.Value, node.Children, resolveReference)
	case "array", "range":
		return sqlExpression{}, errors.New(sheetRangeUsage)
	default:
		return sqlExpression{}, errors.New("invalid calculated-column formula")
	}
}

func compileFormulaFunction(name string, nodes []*formula.Node, resolveReference func(string) (sqlExpression, error)) (sqlExpression, error) {
	if name == "LOOKUP" {
		return sqlExpression{}, errors.New(lookupUsage)
	}
	if err := formula.CheckArguments(name, len(nodes)); err != nil {
		return sqlExpression{}, err
	}
	if name == "XLOOKUP" {
		return sheetLookupSQL(nodes, resolveReference)
	}
	if name == "INDEX" || name == "TEXTSPLIT" {
		parts, err := formula.SplitPart(name, nodes)
		if err != nil {
			return sqlExpression{}, err
		}
		nodes = parts
	}
	arguments := make([]sqlExpression, len(nodes))
	for index, node := range nodes {
		compiled, err := compileFormulaNode(node, resolveReference)
		if err != nil {
			return sqlExpression{}, err
		}
		arguments[index] = compiled
	}
	blankEmptyResults(nodes, arguments, formula.ResultPositions(name, len(nodes)))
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
	case "FLOOR", "CEILING":
		if err := formula.CheckStep(name, nodes); err != nil {
			return sqlExpression{}, err
		}
		function := map[string]string{"FLOOR": "FLOOR", "CEILING": "CEIL"}[name]
		if len(arguments) == 1 {
			return sqlExpression{SQL: function + "(" + sqlArguments[0] + ")", Args: allArgs}, nil
		}
		// A step of 0 or less has no multiples: blank. The steps are read to 9
		// decimals, so that 0.3 is 3 steps of 0.1 though neither is exact.
		step := "IFF(" + sqlArguments[1] + " > 0, " + sqlArguments[1] + ", NULL)"
		if nodes[1].Kind == "number" {
			step = sqlArguments[1]
			return sqlExpression{SQL: "(" + function + "(ROUND(" + sqlArguments[0] + " / " + step + ", 9)) * " + step + ")", Args: reorderedArgs(arguments, 0, 1, 1)}, nil
		}
		return sqlExpression{SQL: "(" + function + "(ROUND(" + sqlArguments[0] + " / " + step + ", 9)) * " + step + ")", Args: reorderedArgs(arguments, 0, 1, 1, 1, 1)}, nil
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
			if nodes[1].Kind != "number" || !containsString([]string{"1", "2", "3"}, nodes[1].Value) {
				return sqlExpression{}, errors.New("function WEEKDAY expects a type of 1 (Sunday is 1), 2 (Monday is 1) or 3 (Monday is 0)")
			}
			kind = nodes[1].Value
		}
		day := "DAYOFWEEKISO(TRY_TO_DATE(TO_VARCHAR(" + sqlArguments[0] + ")))"
		expression := map[string]string{"1": "(MOD(" + day + ", 7) + 1)", "2": day, "3": "(" + day + " - 1)"}[kind]
		return sqlExpression{SQL: expression, Args: reorderedArgs(arguments, 0)}, nil
	case "WEEKNUM", "ISOWEEKNUM":
		kind := "1"
		if name == "ISOWEEKNUM" {
			kind = "21"
		} else if len(nodes) == 2 {
			if nodes[1].Kind != "number" || !containsString([]string{"1", "2", "21"}, nodes[1].Value) {
				return sqlExpression{}, errors.New("function WEEKNUM expects a type of 1 (weeks start on Sunday), 2 (on Monday) or 21 (ISO weeks)")
			}
			kind = nodes[1].Value
		}
		date := "TRY_TO_DATE(TO_VARCHAR(" + sqlArguments[0] + "))"
		if kind == "21" {
			// WEEKISO follows ISO 8601 whatever the session's week settings.
			return sqlExpression{SQL: "WEEKISO(" + date + ")", Args: reorderedArgs(arguments, 0)}, nil
		}
		// Week 1 holds 1 January; each week starts on Sunday (1) or Monday (2).
		firstDay := "DAYOFWEEKISO(DATE_FROM_PARTS(YEAR(" + date + "), 1, 1))"
		shift := map[string]string{"1": "MOD(" + firstDay + ", 7)", "2": "(" + firstDay + " - 1)"}[kind]
		return sqlExpression{SQL: "(FLOOR((DAYOFYEAR(" + date + ") - 1 + " + shift + ") / 7) + 1)", Args: reorderedArgs(arguments, 0, 0)}, nil
	case "DAYS":
		return sqlExpression{SQL: "DATEDIFF('day', TRY_TO_DATE(TO_VARCHAR(" + sqlArguments[1] + ")), TRY_TO_DATE(TO_VARCHAR(" + sqlArguments[0] + ")))", Args: reorderedArgs(arguments, 1, 0)}, nil
	case "DATEDIF":
		// Whole days, months or years from the first date to the second; blank when the second is earlier.
		unit := ""
		if nodes[2].Kind == "string" {
			unit = strings.ToUpper(strings.TrimSpace(nodes[2].Value))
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
	case "INDEX":
		// The n-th part of a split text, counting from 1; blank past the last.
		return sqlExpression{SQL: "GET(SPLIT(TO_VARCHAR(" + sqlArguments[0] + "), TO_VARCHAR(" + sqlArguments[1] + ")), TRUNC(" + sqlArguments[2] + ")::INTEGER - 1)::VARCHAR", Args: allArgs}, nil
	case "REGEXMATCH", "REGEXEXTRACT", "REGEXREPLACE":
		return patternSQL(name, nodes, arguments[0])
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
		if nodes[1].Kind != "boolean" {
			return sqlExpression{}, errors.New("function TEXTJOIN expects TRUE or FALSE, written as such, for whether to skip empty values")
		}
		pieces := make([]string, 0, len(sqlArguments)-2)
		for _, piece := range sqlArguments[2:] {
			if nodes[1].Value == "TRUE" {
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
		if nodes[1].Kind != "string" {
			return sqlExpression{}, errors.New("function TEXT expects its format as text, such as \"#,##0.00\" or \"yyyy-mm-dd\"")
		}
		sql, uses, suffix, err := textFormatSQL(arguments[0].SQL, nodes[1].Value)
		if err != nil {
			return sqlExpression{}, err
		}
		args := reorderedArgs(arguments, make([]int, uses)...)
		if suffix != "" {
			// Typed by the person, so it is bound, not written into the statement.
			sql, args = "("+sql+" || ?)", append(args, suffix)
		}
		return sqlExpression{SQL: sql, Args: args}, nil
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

// patternSQL writes the REGEX functions. The pattern and the replacement are
// text of the formula, checked, and always bound as values. REGEXMATCH looks
// for the pattern anywhere (REGEXP_LIKE would ask it to be the whole text),
// and REGEXEXTRACT gives the pattern's first group when it has one.
func patternSQL(name string, nodes []*formula.Node, text sqlExpression) (sqlExpression, error) {
	pattern, err := formula.ReadPattern(name, nodes[1])
	if err != nil {
		return sqlExpression{}, err
	}
	args := append(append([]any{}, text.Args...), pattern.Text)
	subject := "TO_VARCHAR(" + text.SQL + ")"
	switch name {
	case "REGEXMATCH":
		return sqlExpression{SQL: "(REGEXP_INSTR(" + subject + ", ?) > 0)", Args: args}, nil
	case "REGEXEXTRACT":
		if pattern.Groups > 0 {
			return sqlExpression{SQL: "REGEXP_SUBSTR(" + subject + ", ?, 1, 1, 'e', 1)", Args: args}, nil
		}
		return sqlExpression{SQL: "REGEXP_SUBSTR(" + subject + ", ?)", Args: args}, nil
	}
	parts, err := formula.ReadReplacement(nodes[2], pattern.Groups)
	if err != nil {
		return sqlExpression{}, err
	}
	// The warehouse writes a group as \1, so a backslash itself is doubled.
	var replacement strings.Builder
	for _, part := range parts {
		if part.Group > 0 {
			replacement.WriteString("\\" + strconv.Itoa(part.Group))
			continue
		}
		replacement.WriteString(strings.ReplaceAll(part.Text, "\\", "\\\\"))
	}
	return sqlExpression{SQL: "REGEXP_REPLACE(" + subject + ", ?, ?)", Args: append(args, replacement.String())}, nil
}

// reorderedArgs joins the bound values of arguments in the order their SQL appears.
// textSplitSQL writes TEXTBEFORE(text, delimiter, [instance], [match_mode],
// [match_end]) and TEXTAFTER: the text before or after the instance-th
// delimiter, counting from 1. With match_end 1 the end of the text counts as
// one more delimiter, so the last piece is found too. Not found is blank, as
// FIND is. Matching respects case (match_mode 0); match_mode and match_end are
// written as the numbers 0 or 1.
func textSplitSQL(name string, nodes []*formula.Node, arguments []sqlExpression) (sqlExpression, error) {
	flag := func(index int, label string) (bool, error) {
		if len(nodes) <= index {
			return false, nil
		}
		if nodes[index].Kind != "number" || (nodes[index].Value != "0" && nodes[index].Value != "1") {
			return false, fmt.Errorf("function %s expects its %s as 0 or 1", name, label)
		}
		return nodes[index].Value == "1", nil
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

// textDateFormats is the warehouse's format for each part of a date TEXT
// writes. It has none for a day or month without a leading zero (5), or for
// the weekday in full (Monday): datePartSQL works those out.
var textDateFormats = map[string]string{"yyyy": "YYYY", "yy": "YY", "mmmm": "MMMM", "mmm": "MON", "mm": "MM", "ddd": "DY", "dd": "DD"}

func datePartSQL(date, part string) string {
	switch part {
	case "d":
		return "TO_VARCHAR(DAY(" + date + "))"
	case "m":
		return "TO_VARCHAR(MONTH(" + date + "))"
	}
	// The warehouse's formats only name the weekday short (Mon), so the full
	// name (Monday) comes from that short name.
	sql := "DECODE(DAYNAME(" + date + ")"
	for _, day := range []string{"Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"} {
		sql += ", '" + day[:3] + "', '" + day + "'"
	}
	return sql + ")"
}

// numberModel is the warehouse's number format for 15 whole digits, the last
// `forced` always written (0) and the others only when needed (9), grouped
// by thousands when asked: 2 forced gives 999999999999900, writing 5 as 05.
func numberModel(forced int, grouped bool) string {
	var model strings.Builder
	for index := 0; index < 15; index++ {
		if grouped && index > 0 && (15-index)%3 == 0 {
			model.WriteByte(',')
		}
		if index >= 15-forced {
			model.WriteByte('0')
		} else {
			model.WriteByte('9')
		}
	}
	return model.String()
}

// textFormatSQL turns a value into text in one of the formats TEXT accepts
// (formula.ParseTextFormat). It also says how many times the value is written
// in the expression, since its arguments are bound once for each, and the text
// to write after a number ("M"), if any, for the caller to bind.
func textFormatSQL(value, format string) (sql string, uses int, suffix string, err error) {
	parsed, err := formula.ParseTextFormat(format)
	if err != nil {
		return "", 0, "", err
	}
	if len(parsed.Date) == 0 {
		digits := numberModel(parsed.Whole, parsed.Grouped)
		if parsed.Decimals > 0 {
			digits += "." + strings.Repeat("0", parsed.Decimals)
		}
		number := "TRY_TO_DOUBLE(TO_VARCHAR(" + value + "))"
		if parsed.Thousands > 0 {
			// Rounded first, and 0 added, so a small negative amount reads 0.0,
			// not -0.0, as in a cell.
			number = "ROUND(" + number + " / 1" + strings.Repeat("000", parsed.Thousands) + ", " + strconv.Itoa(parsed.Decimals) + ") + 0"
		}
		switch {
		case parsed.Percent:
			return "(TO_VARCHAR(" + number + " * 100, 'FM" + digits + "') || '%')", 1, "", nil
		case parsed.Dollars:
			// The sign goes before the dollar: -$1,234.
			return "REPLACE('$' || TO_VARCHAR(" + number + ", 'FM" + digits + "'), '$-', '-$')", 1, parsed.Suffix, nil
		}
		return "TO_VARCHAR(" + number + ", 'FM" + digits + "')", 1, parsed.Suffix, nil
	}
	date := "TRY_TO_DATE(TO_VARCHAR(" + value + "))"
	var pieces []string
	// run is the warehouse's own format for the parts since the last piece.
	run, dated := "", false
	endRun := func() {
		switch {
		case dated:
			pieces = append(pieces, "TO_VARCHAR("+date+", '"+run+"')")
			uses++
		case run != "":
			pieces = append(pieces, "'"+run+"'")
		}
		run, dated = "", false
	}
	for _, part := range parsed.Date {
		switch layout, known := textDateFormats[part]; {
		case known:
			run, dated = run+layout, true
		case part == "d" || part == "m" || part == "dddd":
			endRun()
			pieces = append(pieces, datePartSQL(date, part))
			uses++
		default:
			// Only spaces, commas, dots, dashes and slashes come between parts.
			run += part
		}
	}
	endRun()
	if len(pieces) == 1 {
		return pieces[0], uses, "", nil
	}
	return "(" + strings.Join(pieces, " || ") + ")", uses, "", nil
}

// blankEmptyResults turns an "" result into a blank (NULL) when another result
// is not text, as in =IF([Sales] > 100, [Sales], ""). Snowflake gives a
// branching expression one type, so it would otherwise try to read "" as a
// number and fail the whole query. A blank shows and counts the same as "",
// and & and ISBLANK already treat the two alike. Results that are all text
// keep "".
func blankEmptyResults(nodes []*formula.Node, arguments []sqlExpression, positions []int) {
	textOnly := true
	for _, position := range positions {
		if nodes[position].Kind != "string" {
			textOnly = false
		}
	}
	if textOnly {
		return
	}
	for _, position := range positions {
		if nodes[position].Kind == "string" && nodes[position].Value == "" {
			arguments[position] = sqlExpression{SQL: "NULL"}
		}
	}
}

// sheetLookupSQL compiles XLOOKUP(value, keys, results[, if not found]) over
// a blank sheet's ranges into a CASE over the value as upper-case text, each
// key and result a bound parameter, so a typed quota table never becomes SQL
// text. A value not found is the fourth argument, or NULL.
func sheetLookupSQL(nodes []*formula.Node, resolveReference func(string) (sqlExpression, error)) (sqlExpression, error) {
	pairs, err := formula.LookupPairs(nodes)
	if err != nil {
		return sqlExpression{}, err
	}
	value, err := compileFormulaNode(nodes[0], resolveReference)
	if err != nil {
		return sqlExpression{}, err
	}
	otherwise := sqlExpression{SQL: "NULL"}
	if len(nodes) == 4 {
		if otherwise, err = compileFormulaNode(nodes[3], resolveReference); err != nil {
			return sqlExpression{}, err
		}
	}
	if len(pairs) == 0 {
		return otherwise, nil
	}
	// Results of mixed kinds are all text, as one column has one type.
	textResults := false
	for _, pair := range pairs {
		if _, isText := pair.Result.(string); isText {
			textResults = true
		}
	}
	var sql strings.Builder
	args := append([]any{}, value.Args...)
	sql.WriteString("CASE UPPER(TRIM(TO_VARCHAR(" + value.SQL + ")))")
	for _, pair := range pairs {
		result := pair.Result
		if textResults && result != nil {
			result = formula.LookupText(result)
		}
		sql.WriteString(" WHEN ? THEN ?")
		args = append(args, pair.Key, result)
	}
	sql.WriteString(" ELSE " + otherwise.SQL + " END")
	args = append(args, otherwise.Args...)
	return sqlExpression{SQL: "(" + sql.String() + ")", Args: args}, nil
}
