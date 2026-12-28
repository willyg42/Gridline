package demo

import (
	"errors"
	"fmt"
	"math"
	"math/big"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/willyg42/gridline/internal/formula"
	"github.com/willyg42/gridline/internal/model"
)

// The demo works out calculated columns itself, row by row, so they can be
// sorted, filtered, summed and pivoted over the whole table as they are on
// Snowflake. Values are nil (blank), float64, string, bool or time.Time while a
// formula runs; a date result is stored as yyyy-mm-dd text, as the generated
// dates are. The functions give the answers the Snowflake compiler's SQL gives.

// evaluator works out one formula, or part of one, for a row.
type evaluator func(row map[string]any) any

// calculation is one calculated column of a request.
type calculation struct {
	column   model.Column
	evaluate evaluator
}

// table is the demo table as one request sees it: the generated columns and
// the request's calculated columns, in an order where each calculation comes
// after the ones it reads.
type table struct {
	calculations []calculation
	columns      []model.Column
	// source names the demo table. fixed holds a small table's rows when it is
	// not the generated one (see targets.go); such a table is read whole.
	source model.DataSource
	fixed  []map[string]any
	// orderID holds the calculated columns that read the order ID, directly
	// or through another calculation.
	orderID map[string]bool
	// signature tells requests with different calculations apart in caches.
	signature string
}

// plainTable is the table without calculated columns.
var plainTable = table{columns: Columns, source: restaurantSource}

// tableIn is a demo table, by its name ("" is the generated one), as one
// request sees it, with its calculated columns.
func tableIn(source string, specs []model.CalculatedColumnSpec) (table, error) {
	switch {
	case source == "" || source == restaurantSource.Identifier:
		return tableFor(specs)
	case source == targetsSource.Identifier:
		return tableFrom(targetsTable(), specs)
	}
	return table{}, errors.New("unknown demo source")
}

// rowCount is how many rows the table has.
func (t table) rowCount() int64 {
	if t.fixed != nil {
		return int64(len(t.fixed))
	}
	return RowCount
}

// tableFor reads a request's calculated columns. A formula may use the
// generated columns, by label or key, and other calculated columns, by name or
// key. Every generated column but the order ID repeats every demoPeriod rows,
// which is what lets the demo add up all of its rows exactly; a calculation
// that reads the order ID is, like the order ID, summarized over the first
// cycle only (see dependsOnOrderID).
func tableFor(specs []model.CalculatedColumnSpec) (table, error) {
	return tableFrom(plainTable, specs)
}

// tableFrom adds a request's calculated columns to a demo table.
func tableFrom(base table, specs []model.CalculatedColumnSpec) (table, error) {
	if len(specs) == 0 {
		return base, nil
	}
	sourceColumnNamed := base.baseColumnNamed
	names := make(map[string]int, len(specs)*2)
	for index, spec := range specs {
		for _, candidate := range []string{spec.Key, spec.Name} {
			normalized := strings.ToLower(strings.TrimSpace(candidate))
			if _, found := sourceColumnNamed(candidate); found {
				return table{}, fmt.Errorf("calculated column %q conflicts with a source column", spec.Name)
			}
			if existing, found := names[normalized]; found && existing != index {
				return table{}, fmt.Errorf("calculated column reference %q is ambiguous", candidate)
			}
			names[normalized] = index
		}
	}
	result := table{columns: append([]model.Column{}, base.columns...), orderID: map[string]bool{}, source: base.source, fixed: base.fixed}
	signature := fmt.Sprintf("%#v", specs)
	done := make([]bool, len(specs))
	visiting := make([]bool, len(specs))
	var add func(index int) error
	add = func(index int) error {
		if done[index] {
			return nil
		}
		if visiting[index] {
			return fmt.Errorf("calculated column %q contains a circular reference", specs[index].Name)
		}
		visiting[index] = true
		var resolve func(string) (evaluator, error)
		// A whole-column call reads the table with the calculated columns
		// worked out so far, which are the ones it can read.
		whole := func(call formula.WholeColumn) (evaluator, error) {
			partial := result
			partial.calculations = append([]calculation(nil), result.calculations...)
			return wholeColumn(partial, call, resolve, signature)
		}
		resolve = func(reference string) (evaluator, error) {
			if column, found := sourceColumnNamed(reference); found {
				if column.Key == "order_id" {
					result.orderID[specs[index].Key] = true
				}
				return readColumn(column), nil
			}
			dependency, found := names[strings.ToLower(strings.TrimSpace(reference))]
			if !found {
				return nil, fmt.Errorf("unknown column [%s]", reference)
			}
			if err := add(dependency); err != nil {
				return nil, err
			}
			key := specs[dependency].Key
			if result.orderID[key] {
				result.orderID[specs[index].Key] = true
			}
			dependencyType := specs[dependency].Type
			return func(row map[string]any) any { return fromStored(row[key], dependencyType) }, nil
		}
		evaluate, err := compileFormula(specs[index], resolve, whole)
		visiting[index] = false
		if err != nil {
			return fmt.Errorf("calculated column %q: %w", specs[index].Name, err)
		}
		column := model.Column{Key: specs[index].Key, Label: specs[index].Name, Type: specs[index].Type, Width: 160, Sortable: true, Calculated: true}
		result.calculations = append(result.calculations, calculation{column: column, evaluate: evaluate})
		result.columns = append(result.columns, column)
		done[index] = true
		return nil
	}
	for index := range specs {
		if err := add(index); err != nil {
			return table{}, err
		}
	}
	result.signature = fmt.Sprintf("%#v", specs)
	return result, nil
}

// row is generated row index with its calculated columns worked out.
func (t table) row(index int64) map[string]any {
	var row map[string]any
	if t.fixed != nil {
		row = make(map[string]any, len(t.fixed[index])+len(t.calculations))
		for key, value := range t.fixed[index] {
			row[key] = value
		}
	} else {
		row = Row(index)
	}
	for _, calculation := range t.calculations {
		row[calculation.column.Key] = stored(calculation.evaluate(row))
	}
	return row
}

// column finds a column of the table by key.
func (t table) column(key string) (model.Column, bool) {
	for _, column := range t.columns {
		if column.Key == key {
			return column, true
		}
	}
	return model.Column{}, false
}

// readsOrderID says whether a column is the order ID or a calculation that
// reads it.
func (t table) readsOrderID(key string) bool {
	return key == "order_id" || t.orderID[key]
}

// has says whether the table has a column with the key.
func (t table) has(key string) bool {
	_, ok := t.column(key)
	return ok
}

// baseColumnNamed finds one of the table's own (not calculated) columns by
// its label or key, ignoring case.
func (t table) baseColumnNamed(reference string) (model.Column, bool) {
	reference = strings.TrimSpace(reference)
	for _, column := range t.columns {
		if column.Calculated {
			continue
		}
		if strings.EqualFold(column.Key, reference) || strings.EqualFold(column.Label, reference) {
			return column, true
		}
	}
	return model.Column{}, false
}

// readColumn reads a generated column as a formula sees it: dates as dates
// and whole numbers as numbers.
func readColumn(column model.Column) evaluator {
	key, columnType := column.Key, column.Type
	return func(row map[string]any) any { return fromStored(row[key], columnType) }
}

// fromStored is a row's value as a formula sees it.
func fromStored(value any, columnType string) any {
	switch typed := value.(type) {
	case int64:
		return float64(typed)
	case int:
		return float64(typed)
	case string:
		if columnType == "date" {
			if date, ok := asDate(typed); ok {
				return date
			}
			return nil
		}
	}
	return value
}

// stored is a formula's result as a row keeps it.
func stored(value any) any {
	switch typed := value.(type) {
	case time.Time:
		return typed.Format("2006-01-02")
	case float64:
		if math.IsNaN(typed) || math.IsInf(typed, 0) {
			return nil
		}
	}
	return value
}

func compileFormula(spec model.CalculatedColumnSpec, resolve func(string) (evaluator, error), whole func(formula.WholeColumn) (evaluator, error)) (evaluator, error) {
	node, err := formula.Parse(spec.Expression)
	if err != nil {
		return nil, err
	}
	if err := formula.BindRanges(node, spec.Ranges); err != nil {
		return nil, err
	}
	if formula.UsesWholeColumns(node) {
		node, err = formula.ReplaceWholeColumns(node, func(call formula.WholeColumn) (*formula.Node, error) {
			evaluate, err := whole(call)
			if err != nil {
				return nil, err
			}
			return &formula.Node{Kind: "raw", Raw: evaluate}, nil
		})
		if err != nil {
			return nil, err
		}
	}
	return compileNode(node, resolve)
}

func compileNode(node *formula.Node, resolve func(string) (evaluator, error)) (evaluator, error) {
	switch node.Kind {
	case "number":
		value, _ := strconv.ParseFloat(node.Value, 64)
		return constant(value), nil
	case "string":
		return constant(node.Value), nil
	case "boolean":
		return constant(node.Value == "TRUE"), nil
	case "reference":
		return resolve(node.Value)
	case "raw":
		// A whole-column call, already worked out (see whole_columns.go).
		if evaluate, ok := node.Raw.(evaluator); ok {
			return evaluate, nil
		}
		return nil, errors.New("invalid calculated-column formula")
	case "unary":
		child, err := compileNode(node.Children[0], resolve)
		if err != nil {
			return nil, err
		}
		negate := node.Value == "-"
		return func(row map[string]any) any {
			number, ok := asNumber(child(row))
			if !ok {
				return nil
			}
			if negate {
				return -number
			}
			return number
		}, nil
	case "binary":
		left, err := compileNode(node.Children[0], resolve)
		if err != nil {
			return nil, err
		}
		right, err := compileNode(node.Children[1], resolve)
		if err != nil {
			return nil, err
		}
		return binary(node.Value, left, right), nil
	case "function":
		return compileFunction(node.Value, node.Children, resolve)
	case "array", "range":
		return nil, errors.New("a calculated column reads a blank sheet's range only inside XLOOKUP, such as XLOOKUP([Rep], Quotas!A2:A20, Quotas!B2:B20)")
	}
	return nil, errors.New("invalid calculated-column formula")
}

// stepsOf is how many whole steps a value is, rounded with `round`. The steps
// are read to 9 decimals first, so 0.3 is 3 steps of 0.1, as the warehouse's
// SQL does.
func stepsOf(value, step float64, round func(float64) float64) float64 {
	steps := value / step
	if nearest := math.Round(steps); math.Abs(steps-nearest) < 5e-10 {
		return nearest
	}
	return round(steps)
}

func constant(value any) evaluator {
	return func(map[string]any) any { return value }
}

func binary(operator string, left, right evaluator) evaluator {
	switch operator {
	case "&":
		return func(row map[string]any) any { return asText(left(row)) + asText(right(row)) }
	case "=", "<>", "<", "<=", ">", ">=":
		return func(row map[string]any) any {
			order, ok := compare(left(row), right(row))
			if !ok {
				return nil
			}
			switch operator {
			case "=":
				return order == 0
			case "<>":
				return order != 0
			case "<":
				return order < 0
			case "<=":
				return order <= 0
			case ">":
				return order > 0
			}
			return order >= 0
		}
	}
	return func(row map[string]any) any {
		leftValue, rightValue := left(row), right(row)
		// A date moves by whole days, and two dates are days apart, as in
		// Snowflake and a spreadsheet: [Business date] + 7, a date minus its
		// weekday, [Shipped] - [Ordered].
		if operator == "+" || operator == "-" {
			if date, ok := asDate(leftValue); ok {
				if other, ok := asDate(rightValue); ok && operator == "-" {
					return math.Round(date.Sub(other).Hours() / 24)
				}
				if days, ok := asNumber(rightValue); ok {
					if operator == "-" {
						days = -days
					}
					return date.AddDate(0, 0, int(math.Floor(days)))
				}
				return nil
			}
			if date, ok := asDate(rightValue); ok && operator == "+" {
				if days, ok := asNumber(leftValue); ok {
					return date.AddDate(0, 0, int(math.Floor(days)))
				}
				return nil
			}
		}
		a, okA := asNumber(leftValue)
		b, okB := asNumber(rightValue)
		if !okA || !okB {
			return nil
		}
		switch operator {
		case "+":
			return a + b
		case "-":
			return a - b
		case "*":
			return a * b
		case "/":
			if b == 0 {
				return nil
			}
			return a / b
		case "^":
			return math.Pow(a, b)
		}
		return nil
	}
}

// compare orders two values: as numbers when both are, as dates when both
// are, and otherwise as text. A blank compares with nothing.
func compare(a, b any) (int, bool) {
	if a == nil || b == nil {
		return 0, false
	}
	if x, ok := a.(time.Time); ok {
		if y, ok := asDate(b); ok {
			return x.Compare(y), true
		}
	}
	if y, ok := b.(time.Time); ok {
		if x, ok := asDate(a); ok {
			return x.Compare(y), true
		}
	}
	_, aText := a.(string)
	_, bText := b.(string)
	if !aText || !bText {
		if x, ok := asNumber(a); ok {
			if y, ok := asNumber(b); ok {
				switch {
				case x < y:
					return -1, true
				case x > y:
					return 1, true
				}
				return 0, true
			}
		}
	}
	return strings.Compare(asText(a), asText(b)), true
}

func asNumber(value any) (float64, bool) {
	switch typed := value.(type) {
	case float64:
		return typed, true
	case int64:
		return float64(typed), true
	case int:
		return float64(typed), true
	case string:
		number, err := strconv.ParseFloat(strings.TrimSpace(typed), 64)
		return number, err == nil
	}
	return 0, false
}

// asText is a value as text, as the warehouse writes it: whole numbers
// without decimals, dates as yyyy-mm-dd and a blank as "".
func asText(value any) string {
	switch typed := value.(type) {
	case nil:
		return ""
	case string:
		return typed
	case float64:
		return strconv.FormatFloat(typed, 'f', -1, 64)
	case bool:
		return strconv.FormatBool(typed)
	case time.Time:
		return typed.Format("2006-01-02")
	}
	return fmt.Sprint(value)
}

func asDate(value any) (time.Time, bool) {
	switch typed := value.(type) {
	case time.Time:
		return typed, true
	case string:
		date, err := time.Parse("2006-01-02", strings.TrimSpace(typed))
		return date, err == nil
	}
	return time.Time{}, false
}

// truthy is how a condition reads a value: a blank is not true.
func truthy(value any) bool {
	switch typed := value.(type) {
	case bool:
		return typed
	case float64:
		return typed != 0
	}
	return false
}

func compileFunction(name string, nodes []*formula.Node, resolve func(string) (evaluator, error)) (evaluator, error) {
	if name == "LOOKUP" {
		// The demo has a second table to browse (SALES_TARGETS), but its
		// calculated columns are worked out row by row here, with no join.
		return nil, model.ShownError{Message: "LOOKUP from another Snowflake table runs once you connect to Snowflake; in the demo, look values up in a blank sheet's range with XLOOKUP, such as XLOOKUP([Region], Targets!A2:A10, Targets!B2:B10)"}
	}
	if err := formula.CheckArguments(name, len(nodes)); err != nil {
		return nil, err
	}
	if name == "XLOOKUP" {
		return sheetLookup(nodes, resolve)
	}
	if name == "INDEX" || name == "TEXTSPLIT" {
		parts, err := formula.SplitPart(name, nodes)
		if err != nil {
			return nil, err
		}
		nodes = parts
	}
	arguments := make([]evaluator, len(nodes))
	for index, node := range nodes {
		compiled, err := compileNode(node, resolve)
		if err != nil {
			return nil, err
		}
		arguments[index] = compiled
	}
	blankEmptyResults(nodes, arguments, formula.ResultPositions(name, len(nodes)))
	argument := func(row map[string]any, index int) any { return arguments[index](row) }
	number := func(row map[string]any, index int) (float64, bool) { return asNumber(arguments[index](row)) }
	date := func(row map[string]any, index int) (time.Time, bool) { return asDate(arguments[index](row)) }
	numeric := func(apply func(float64) float64) evaluator {
		return func(row map[string]any) any {
			value, ok := number(row, 0)
			if !ok {
				return nil
			}
			return apply(value)
		}
	}
	text := func(apply func(string) any) evaluator {
		return func(row map[string]any) any {
			value := argument(row, 0)
			if value == nil {
				return nil
			}
			return apply(asText(value))
		}
	}
	dated := func(apply func(time.Time) any) evaluator {
		return func(row map[string]any) any {
			value, ok := date(row, 0)
			if !ok {
				return nil
			}
			return apply(value)
		}
	}
	switch name {
	case "IF":
		return func(row map[string]any) any {
			if truthy(argument(row, 0)) {
				return argument(row, 1)
			}
			if len(arguments) == 2 {
				return false
			}
			return argument(row, 2)
		}, nil
	case "IFS":
		if len(arguments)%2 != 0 {
			return nil, errors.New("function IFS expects pairs of a condition and a value")
		}
		return func(row map[string]any) any {
			for index := 0; index < len(arguments); index += 2 {
				if truthy(argument(row, index)) {
					return argument(row, index+1)
				}
			}
			return nil
		}, nil
	case "IFERROR", "COALESCE":
		return func(row map[string]any) any {
			for index := range arguments {
				if value := argument(row, index); value != nil {
					return value
				}
			}
			return nil
		}, nil
	case "AND", "OR":
		return func(row map[string]any) any {
			blank := false
			for index := range arguments {
				value := argument(row, index)
				if value == nil {
					blank = true
					continue
				}
				if truthy(value) == (name == "OR") {
					return name == "OR"
				}
			}
			if blank {
				return nil
			}
			return name == "AND"
		}, nil
	case "NOT":
		return func(row map[string]any) any {
			value := argument(row, 0)
			if value == nil {
				return nil
			}
			return !truthy(value)
		}, nil
	case "ROUND", "ROUNDUP", "ROUNDDOWN":
		return func(row map[string]any) any {
			value, ok := number(row, 0)
			if !ok {
				return nil
			}
			digits := 0.0
			if len(arguments) == 2 {
				if digits, ok = number(row, 1); !ok {
					return nil
				}
			}
			return roundTo(name, value, int(math.Trunc(digits)))
		}, nil
	case "ABS":
		return numeric(math.Abs), nil
	case "SIGN":
		return numeric(func(value float64) float64 {
			switch {
			case value > 0:
				return 1
			case value < 0:
				return -1
			}
			return 0
		}), nil
	case "INT":
		return numeric(math.Floor), nil
	case "FLOOR", "CEILING":
		if err := formula.CheckStep(name, nodes); err != nil {
			return nil, err
		}
		round := math.Floor
		if name == "CEILING" {
			round = math.Ceil
		}
		if len(nodes) == 1 {
			return numeric(round), nil
		}
		return func(row map[string]any) any {
			value, okValue := number(row, 0)
			step, okStep := number(row, 1)
			if !okValue || !okStep || step <= 0 {
				return nil
			}
			return stepsOf(value, step, round) * step
		}, nil
	case "POWER":
		return binary("^", arguments[0], arguments[1]), nil
	case "MOD":
		return func(row map[string]any) any {
			a, okA := number(row, 0)
			b, okB := number(row, 1)
			if !okA || !okB || b == 0 {
				return nil
			}
			return a - b*math.Floor(a/b)
		}, nil
	case "MIN", "MAX":
		return func(row map[string]any) any {
			var result any
			for index := range arguments {
				value, ok := number(row, index)
				if !ok {
					continue
				}
				if current, has := result.(float64); !has || (name == "MIN" && value < current) || (name == "MAX" && value > current) {
					result = value
				}
			}
			return result
		}, nil
	case "VALUE":
		return text(func(value string) any {
			number, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
			if err != nil {
				return nil
			}
			return number
		}), nil
	case "ISNUMBER":
		return func(row map[string]any) any {
			_, ok := argument(row, 0).(float64)
			return ok
		}, nil
	case "ISBLANK":
		return func(row map[string]any) any { return asText(argument(row, 0)) == "" }, nil
	case "UPPER":
		return text(func(value string) any { return strings.ToUpper(value) }), nil
	case "LOWER":
		return text(func(value string) any { return strings.ToLower(value) }), nil
	case "TRIM":
		return text(func(value string) any { return strings.TrimSpace(value) }), nil
	case "LEN":
		return text(func(value string) any { return float64(utf8.RuneCountInString(value)) }), nil
	case "PROPER":
		return text(func(value string) any { return proper(value) }), nil
	case "LEFT", "RIGHT":
		return func(row map[string]any) any {
			value := argument(row, 0)
			count := 1.0
			if len(arguments) == 2 {
				var ok bool
				if count, ok = number(row, 1); !ok {
					return nil
				}
			}
			if value == nil || count < 0 {
				return nil
			}
			runes := []rune(asText(value))
			size := min(len(runes), int(count))
			if name == "LEFT" {
				return string(runes[:size])
			}
			return string(runes[len(runes)-size:])
		}, nil
	case "MID":
		return func(row map[string]any) any {
			value := argument(row, 0)
			start, okStart := number(row, 1)
			count, okCount := number(row, 2)
			if value == nil || !okStart || !okCount || start < 1 || count < 0 {
				return nil
			}
			runes := []rune(asText(value))
			from := min(len(runes), int(start)-1)
			return string(runes[from:min(len(runes), from+int(count))])
		}, nil
	case "CONCAT":
		return func(row map[string]any) any {
			var builder strings.Builder
			for index := range arguments {
				builder.WriteString(asText(argument(row, index)))
			}
			return builder.String()
		}, nil
	case "TEXTJOIN":
		if nodes[1].Kind != "boolean" {
			return nil, errors.New("function TEXTJOIN expects TRUE or FALSE, written as such, for whether to skip empty values")
		}
		skipEmpty := nodes[1].Value == "TRUE"
		return func(row map[string]any) any {
			pieces := make([]string, 0, len(arguments)-2)
			for index := 2; index < len(arguments); index++ {
				piece := asText(argument(row, index))
				if piece == "" && skipEmpty {
					continue
				}
				pieces = append(pieces, piece)
			}
			return strings.Join(pieces, asText(argument(row, 0)))
		}, nil
	case "CONTAINS":
		return func(row map[string]any) any {
			value, part := argument(row, 0), argument(row, 1)
			if value == nil || part == nil {
				return nil
			}
			return strings.Contains(strings.ToLower(asText(value)), strings.ToLower(asText(part)))
		}, nil
	case "SUBSTITUTE":
		return func(row map[string]any) any {
			value, old, replacement := argument(row, 0), argument(row, 1), argument(row, 2)
			if value == nil || old == nil || replacement == nil {
				return nil
			}
			if asText(old) == "" {
				return asText(value)
			}
			return strings.ReplaceAll(asText(value), asText(old), asText(replacement))
		}, nil
	case "FIND":
		return func(row map[string]any) any {
			needle, haystack := argument(row, 0), argument(row, 1)
			start := 1.0
			if len(arguments) == 3 {
				var ok bool
				if start, ok = number(row, 2); !ok {
					return nil
				}
			}
			if needle == nil || haystack == nil {
				return nil
			}
			runes := []rune(asText(haystack))
			from := max(0, int(start)-1)
			if from > len(runes) {
				return nil
			}
			position := strings.Index(string(runes[from:]), asText(needle))
			if position < 0 {
				return nil
			}
			return float64(from + utf8.RuneCountInString(string(runes[from:])[:position]) + 1)
		}, nil
	case "REGEXMATCH", "REGEXEXTRACT", "REGEXREPLACE":
		apply, err := patternFunction(name, nodes)
		if err != nil {
			return nil, err
		}
		return text(apply), nil
	case "INDEX":
		// The n-th part of TEXTSPLIT, counting from 1; blank past the last.
		return func(row map[string]any) any {
			value, delimiter := argument(row, 0), argument(row, 1)
			place, ok := number(row, 2)
			if value == nil || delimiter == nil || !ok {
				return nil
			}
			parts := []string{asText(value)}
			if asText(delimiter) != "" {
				parts = strings.Split(asText(value), asText(delimiter))
			}
			if place < 1 || place >= float64(len(parts)+1) {
				return nil
			}
			return parts[int(place)-1]
		}, nil
	case "TEXTBEFORE", "TEXTAFTER":
		return textSplit(name, nodes, arguments)
	case "TEXT":
		if nodes[1].Kind != "string" {
			return nil, errors.New("function TEXT expects its format as text, such as \"#,##0.00\" or \"yyyy-mm-dd\"")
		}
		format, err := textFormatter(nodes[1].Value)
		if err != nil {
			return nil, err
		}
		return func(row map[string]any) any { return format(argument(row, 0)) }, nil
	case "SWITCH":
		return func(row map[string]any) any {
			value := argument(row, 0)
			rest := arguments[1:]
			for len(rest) >= 2 {
				if order, ok := compare(value, rest[0](row)); ok && order == 0 {
					return rest[1](row)
				}
				rest = rest[2:]
			}
			if len(rest) == 1 {
				return rest[0](row)
			}
			return nil
		}, nil
	case "CHOOSE":
		return func(row map[string]any) any {
			position, ok := number(row, 0)
			index := int(math.Trunc(position))
			if !ok || index < 1 || index >= len(arguments) {
				return nil
			}
			return argument(row, index)
		}, nil
	case "YEAR":
		return dated(func(value time.Time) any { return float64(value.Year()) }), nil
	case "MONTH":
		return dated(func(value time.Time) any { return float64(value.Month()) }), nil
	case "DAY":
		return dated(func(value time.Time) any { return float64(value.Day()) }), nil
	case "QUARTER":
		return dated(func(value time.Time) any { return float64((int(value.Month())-1)/3 + 1) }), nil
	case "EDATE", "EOMONTH":
		return func(row map[string]any) any {
			start, okDate := date(row, 0)
			months, okMonths := number(row, 1)
			if !okDate || !okMonths {
				return nil
			}
			moved := addMonths(start, int(math.Trunc(months)))
			if name == "EOMONTH" {
				return time.Date(moved.Year(), moved.Month()+1, 0, 0, 0, 0, 0, time.UTC)
			}
			return moved
		}, nil
	case "DATE":
		return func(row map[string]any) any {
			year, okYear := number(row, 0)
			month, okMonth := number(row, 1)
			day, okDay := number(row, 2)
			if !okYear || !okMonth || !okDay {
				return nil
			}
			return time.Date(int(math.Trunc(year)), time.Month(int(math.Trunc(month))), int(math.Trunc(day)), 0, 0, 0, 0, time.UTC)
		}, nil
	case "WEEKDAY":
		kind := "1"
		if len(nodes) == 2 {
			if nodes[1].Kind != "number" || (nodes[1].Value != "1" && nodes[1].Value != "2" && nodes[1].Value != "3") {
				return nil, errors.New("function WEEKDAY expects a type of 1 (Sunday is 1), 2 (Monday is 1) or 3 (Monday is 0)")
			}
			kind = nodes[1].Value
		}
		return dated(func(value time.Time) any {
			iso := (int(value.Weekday())+6)%7 + 1
			switch kind {
			case "2":
				return float64(iso)
			case "3":
				return float64(iso - 1)
			}
			return float64(iso%7 + 1)
		}), nil
	case "WEEKNUM", "ISOWEEKNUM":
		kind := "1"
		if name == "ISOWEEKNUM" {
			kind = "21"
		} else if len(nodes) == 2 {
			if nodes[1].Kind != "number" || (nodes[1].Value != "1" && nodes[1].Value != "2" && nodes[1].Value != "21") {
				return nil, errors.New("function WEEKNUM expects a type of 1 (weeks start on Sunday), 2 (on Monday) or 21 (ISO weeks)")
			}
			kind = nodes[1].Value
		}
		return dated(func(value time.Time) any {
			if kind == "21" {
				_, week := value.ISOWeek()
				return float64(week)
			}
			first := time.Date(value.Year(), 1, 1, 0, 0, 0, 0, time.UTC)
			shift := int(first.Weekday()) // Sunday is 0
			if kind == "2" {
				shift = (shift + 6) % 7
			}
			return float64((value.YearDay()-1+shift)/7 + 1)
		}), nil
	case "DAYS":
		return func(row map[string]any) any {
			end, okEnd := date(row, 0)
			start, okStart := date(row, 1)
			if !okEnd || !okStart {
				return nil
			}
			return float64(daysBetween(start, end))
		}, nil
	case "DATEDIF":
		unit := ""
		if nodes[2].Kind == "string" {
			unit = strings.ToUpper(strings.TrimSpace(nodes[2].Value))
		}
		if unit != "D" && unit != "M" && unit != "Y" {
			return nil, errors.New(`function DATEDIF expects "D", "M" or "Y" as its unit, written as text`)
		}
		return func(row map[string]any) any {
			start, okStart := date(row, 0)
			end, okEnd := date(row, 1)
			if !okStart || !okEnd || end.Before(start) {
				return nil
			}
			if unit == "D" {
				return float64(daysBetween(start, end))
			}
			months := (end.Year()-start.Year())*12 + int(end.Month()) - int(start.Month())
			if end.Day() < start.Day() {
				months--
			}
			if unit == "Y" {
				return math.Floor(float64(months) / 12)
			}
			return float64(months)
		}, nil
	case "NETWORKDAYS":
		return func(row map[string]any) any {
			start, okStart := date(row, 0)
			end, okEnd := date(row, 1)
			if !okStart || !okEnd {
				return nil
			}
			if !end.Before(start) {
				return float64(weekdaysBefore(end, true) - weekdaysBefore(start, false))
			}
			return float64(weekdaysBefore(end, false) - weekdaysBefore(start, true))
		}, nil
	case "TODAY":
		return func(map[string]any) any {
			now := time.Now()
			return time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
		}, nil
	}
	return nil, fmt.Errorf("function %s is not supported in warehouse calculated columns", name)
}

// blankEmptyResults turns an "" result into a blank when another result is
// not text, as in =IF([Net sales] > 100, [Net sales], ""), as on Snowflake.
func blankEmptyResults(nodes []*formula.Node, arguments []evaluator, positions []int) {
	textOnly := true
	for _, position := range positions {
		textOnly = textOnly && nodes[position].Kind == "string"
	}
	if textOnly {
		return
	}
	for _, position := range positions {
		if nodes[position].Kind == "string" && nodes[position].Value == "" {
			arguments[position] = constant(nil)
		}
	}
}

// roundTo rounds to digits places: ROUND half away from zero, ROUNDUP away
// from zero and ROUNDDOWN towards it. The number is read through its shortest
// text, so ROUNDUP(1.1, 2) is 1.1, as in a cell.
func roundTo(name string, value float64, digits int) any {
	exact, ok := new(big.Rat).SetString(strconv.FormatFloat(value, 'g', -1, 64))
	if !ok {
		return nil
	}
	scale := new(big.Rat).SetInt(new(big.Int).Exp(big.NewInt(10), big.NewInt(int64(abs(digits))), nil))
	if digits >= 0 {
		exact.Mul(exact, scale)
	} else {
		exact.Quo(exact, scale)
	}
	negative := exact.Sign() < 0
	exact.Abs(exact)
	whole, remainder := new(big.Int).QuoRem(exact.Num(), exact.Denom(), new(big.Int))
	switch name {
	case "ROUNDUP":
		if remainder.Sign() != 0 {
			whole.Add(whole, big.NewInt(1))
		}
	case "ROUND":
		if new(big.Int).Mul(remainder, big.NewInt(2)).Cmp(exact.Denom()) >= 0 {
			whole.Add(whole, big.NewInt(1))
		}
	}
	result := new(big.Rat).SetInt(whole)
	if digits >= 0 {
		result.Quo(result, scale)
	} else {
		result.Mul(result, scale)
	}
	if negative {
		result.Neg(result)
	}
	rounded, _ := result.Float64()
	return rounded
}

func abs(value int) int {
	if value < 0 {
		return -value
	}
	return value
}

// proper capitalizes the first letter of each word and lowers the rest; a
// letter after anything that is not a letter starts a word.
func proper(value string) string {
	var builder strings.Builder
	startsWord := true
	for _, character := range value {
		if unicode.IsLetter(character) {
			if startsWord {
				builder.WriteRune(unicode.ToUpper(character))
			} else {
				builder.WriteRune(unicode.ToLower(character))
			}
			startsWord = false
			continue
		}
		builder.WriteRune(character)
		startsWord = true
	}
	return builder.String()
}

// addMonths moves a date by whole months, staying within a shorter month.
func addMonths(value time.Time, months int) time.Time {
	first := time.Date(value.Year(), value.Month()+time.Month(months), 1, 0, 0, 0, 0, time.UTC)
	last := time.Date(first.Year(), first.Month()+1, 0, 0, 0, 0, 0, time.UTC).Day()
	return time.Date(first.Year(), first.Month(), min(value.Day(), last), 0, 0, 0, 0, time.UTC)
}

func daysBetween(start, end time.Time) int {
	return int(math.Round(end.Sub(start).Hours() / 24))
}

// weekdaysBefore counts the Mondays to Fridays from Monday 1970-01-05 up to
// the date, or through it with through set.
func weekdaysBefore(value time.Time, through bool) int {
	days := daysBetween(time.Date(1970, 1, 5, 0, 0, 0, 0, time.UTC), value)
	if through {
		days++
	}
	weeks := int(math.Floor(float64(days) / 7))
	return 5*weeks + min(days-7*weeks, 5)
}

// patternFunction is a REGEX function over one text, as the warehouse works
// it out: no match is blank for REGEXEXTRACT, and REGEXREPLACE changes every
// match.
func patternFunction(name string, nodes []*formula.Node) (func(string) any, error) {
	pattern, err := formula.ReadPattern(name, nodes[1])
	if err != nil {
		return nil, err
	}
	switch name {
	case "REGEXMATCH":
		return func(value string) any { return pattern.Regexp.MatchString(value) }, nil
	case "REGEXEXTRACT":
		return func(value string) any {
			found := pattern.Regexp.FindStringSubmatch(value)
			if found == nil {
				return nil
			}
			return found[min(1, pattern.Groups)]
		}, nil
	}
	parts, err := formula.ReadReplacement(nodes[2], pattern.Groups)
	if err != nil {
		return nil, err
	}
	var template strings.Builder
	for _, part := range parts {
		if part.Group > 0 {
			template.WriteString("${" + strconv.Itoa(part.Group) + "}")
			continue
		}
		template.WriteString(strings.ReplaceAll(part.Text, "$", "$$"))
	}
	return func(value string) any { return pattern.Regexp.ReplaceAllString(value, template.String()) }, nil
}

func textSplit(name string, nodes []*formula.Node, arguments []evaluator) (evaluator, error) {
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
		return nil, err
	}
	if insensitive {
		return nil, fmt.Errorf("function %s respects case in warehouse calculated columns; use match mode 0", name)
	}
	matchEnd, err := flag(4, "match end")
	if err != nil {
		return nil, err
	}
	return func(row map[string]any) any {
		value, delimiterValue := arguments[0](row), arguments[1](row)
		if value == nil || delimiterValue == nil {
			return nil
		}
		instance := 1
		if len(arguments) > 2 {
			number, ok := asNumber(arguments[2](row))
			if !ok {
				return nil
			}
			instance = int(math.Trunc(number))
		}
		text, delimiter := asText(value), asText(delimiterValue)
		parts := []string{text}
		if delimiter != "" {
			parts = strings.Split(text, delimiter)
		}
		switch {
		case instance >= 1 && len(parts) > instance:
			if name == "TEXTBEFORE" {
				return strings.Join(parts[:instance], delimiter)
			}
			return strings.Join(parts[instance:], delimiter)
		case matchEnd && instance >= 1 && len(parts) == instance:
			if name == "TEXTBEFORE" {
				return text
			}
			return ""
		}
		return nil
	}, nil
}

// textDateLayouts writes each part of a date format.
var textDateLayouts = map[string]string{"yyyy": "2006", "yy": "06", "mmmm": "January", "mmm": "Jan", "mm": "01", "m": "1", "dddd": "Monday", "ddd": "Mon", "dd": "02", "d": "2"}

// textFormatter writes a value in one of the formats TEXT accepts.
func textFormatter(format string) (func(any) any, error) {
	parsed, err := formula.ParseTextFormat(format)
	if err != nil {
		return nil, err
	}
	if len(parsed.Date) > 0 {
		return func(value any) any {
			date, ok := asDate(value)
			if !ok {
				return nil
			}
			var written strings.Builder
			for _, part := range parsed.Date {
				if layout, ok := textDateLayouts[part]; ok {
					part = date.Format(layout)
				}
				written.WriteString(part)
			}
			return written.String()
		}, nil
	}
	return func(value any) any {
		number, ok := asNumber(value)
		if !ok {
			return nil
		}
		if parsed.Percent {
			number *= 100
		}
		number /= math.Pow(1000, float64(parsed.Thousands))
		rounded, _ := roundTo("ROUND", number, parsed.Decimals).(float64)
		written := strconv.FormatFloat(math.Abs(rounded), 'f', parsed.Decimals, 64)
		if whole, _, _ := strings.Cut(written, "."); len(whole) < parsed.Whole {
			written = strings.Repeat("0", parsed.Whole-len(whole)) + written
		}
		if parsed.Grouped {
			written = groupThousands(written)
		}
		if parsed.Dollars {
			written = "$" + written
		}
		if rounded < 0 {
			written = "-" + written
		}
		if parsed.Percent {
			written += "%"
		}
		return written + parsed.Suffix
	}, nil
}

func groupThousands(written string) string {
	whole, fraction, hasFraction := strings.Cut(written, ".")
	var builder strings.Builder
	for index, digit := range whole {
		if index > 0 && (len(whole)-index)%3 == 0 {
			builder.WriteByte(',')
		}
		builder.WriteRune(digit)
	}
	if hasFraction {
		builder.WriteString("." + fraction)
	}
	return builder.String()
}

// sheetLookup answers XLOOKUP over a blank sheet's ranges as Snowflake does:
// the value as upper-case text against the first of each key, results of
// mixed kinds as text, and a miss the fourth argument or nil.
func sheetLookup(nodes []*formula.Node, resolve func(string) (evaluator, error)) (evaluator, error) {
	pairs, err := formula.LookupPairs(nodes)
	if err != nil {
		return nil, err
	}
	value, err := compileNode(nodes[0], resolve)
	if err != nil {
		return nil, err
	}
	otherwise := constant(nil)
	if len(nodes) == 4 {
		if otherwise, err = compileNode(nodes[3], resolve); err != nil {
			return nil, err
		}
	}
	textResults := false
	for _, pair := range pairs {
		if _, isText := pair.Result.(string); isText {
			textResults = true
		}
	}
	results := make(map[string]any, len(pairs))
	for _, pair := range pairs {
		result := pair.Result
		if textResults && result != nil {
			result = formula.LookupText(result)
		}
		results[pair.Key] = result
	}
	return func(row map[string]any) any {
		found := value(row)
		if found == nil {
			return otherwise(row)
		}
		if result, ok := results[strings.ToUpper(strings.TrimSpace(formula.LookupText(found)))]; ok {
			return result
		}
		return otherwise(row)
	}, nil
}
