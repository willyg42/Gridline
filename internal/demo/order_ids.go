package demo

import (
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// Rows picked by their order ID. Every other column repeats (see cycle.go),
// but an ID is ORD- and the row's number in ten digits, different on every
// row, so which rows "starts with ORD-00004" keeps is worked out from the
// numbers. They are taken in blocks that share all but their last five digits:
// a condition on the text sees most blocks alike, so a few kinds of block,
// each laid over the repeating rows at its 177 possible offsets, give the exact
// count and place of every match among 1.2 billion rows.

const (
	orderIDPrefix = "ord-"
	idBlock       = int64(100_000)
	// idOffsets is how many blocks go by before one starts at the same row of
	// the cycle again.
	idOffsets = demoPeriod / 800
	// maximumBlockKinds bounds the kinds of block kept for one view; a view
	// with more (a long list of IDs joined by "or") is not counted.
	maximumBlockKinds = 40
)

// idTest is a condition on the order ID.
type idTest struct {
	name string // tells two conditions apart, for the caches
	// key is alike for blocks whose numbers meet the condition alike.
	key func(block int64) uint64
	// within is the condition for the numbers of one block.
	within func(block int64) func(number int64) bool
	// members, when not nil, are the only numbers that can meet it, in order.
	members []int64
}

// idToken is a piece of a pattern: a character, any one, or any number of them.
type idToken struct {
	letter rune
	one    bool
	many   bool
}

// wildcardTokens reads a pattern of the spreadsheet kind: * and ?, and ~ to
// make the next one plain.
func wildcardTokens(text string) []idToken {
	var tokens []idToken
	letters := []rune(strings.ToLower(text))
	for index := 0; index < len(letters); index++ {
		switch letter := letters[index]; {
		case letter == '~' && index+1 < len(letters) && strings.ContainsRune("*?~", letters[index+1]):
			index++
			tokens = append(tokens, idToken{letter: letters[index]})
		case letter == '*':
			if len(tokens) == 0 || !tokens[len(tokens)-1].many {
				tokens = append(tokens, idToken{many: true})
			}
		case letter == '?':
			tokens = append(tokens, idToken{one: true})
		default:
			tokens = append(tokens, idToken{letter: letter})
		}
	}
	return tokens
}

func plainTokens(text string) []idToken {
	var tokens []idToken
	for _, letter := range strings.ToLower(text) {
		tokens = append(tokens, idToken{letter: letter})
	}
	return tokens
}

// patternTest is whether an ID matches the tokens (or, inverted, does not).
// Reading an ID keeps the set of places in the pattern it may have reached, so
// blocks whose first digits reach the same places are alike.
func patternTest(tokens []idToken, inverted bool) idTest {
	name := fmt.Sprintf("pattern %v %v", tokens, inverted)
	needed := 0
	for _, token := range tokens {
		if !token.many {
			needed++
		}
	}
	if needed > len(orderIDPrefix)+10 {
		return constantTest(inverted)
	}
	// skip adds the places after a "*", which may stand for nothing.
	skip := func(places uint64) uint64 {
		for index, token := range tokens {
			if token.many && places&(1<<index) != 0 {
				places |= 1 << (index + 1)
			}
		}
		return places
	}
	step := func(places uint64, letter rune) uint64 {
		next := uint64(0)
		for index, token := range tokens {
			if places&(1<<index) == 0 {
				continue
			}
			if token.many {
				next |= 1 << index
			} else if token.one || token.letter == letter {
				next |= 1 << (index + 1)
			}
		}
		return skip(next)
	}
	start := skip(1)
	for _, letter := range orderIDPrefix {
		start = step(start, letter)
	}
	digits := func(places uint64, number, divisor int64) uint64 {
		for ; divisor > 0 && places != 0; divisor /= 10 {
			places = step(places, rune('0'+number/divisor%10))
		}
		return places
	}
	key := func(block int64) uint64 { return digits(start, block, idBlock/10) }
	return idTest{name: name, key: key, within: func(block int64) func(int64) bool {
		reached := key(block)
		return func(number int64) bool {
			return (digits(reached, number%idBlock, idBlock/10)&(1<<len(tokens)) != 0) != inverted
		}
	}}
}

func constantTest(holds bool) idTest {
	return idTest{name: fmt.Sprint(holds), key: func(int64) uint64 { return 0 }, within: func(int64) func(int64) bool {
		return func(int64) bool { return holds }
	}}
}

// betweenTest is the numbers from first to last.
func betweenTest(first, last int64) idTest {
	return idTest{name: fmt.Sprintf("between %d %d", first, last), key: func(block int64) uint64 {
		low, high := block*idBlock, (block+1)*idBlock-1
		switch {
		case high < first || low > last:
			return 0
		case low >= first && high <= last:
			return 1
		}
		return uint64(block) + 2
	}, within: func(int64) func(int64) bool {
		return func(number int64) bool { return number >= first && number <= last }
	}}
}

// listTest is the IDs among some texts.
func listTest(texts []string) idTest {
	held := map[int64]bool{}
	blocks := map[int64]bool{}
	members := []int64{}
	for _, text := range texts {
		digits, found := strings.CutPrefix(strings.ToLower(text), orderIDPrefix)
		number, err := strconv.ParseInt(digits, 10, 64)
		if !found || err != nil || number < 1 || number > RowCount || !strings.EqualFold(text, orderID(number)) || held[number] {
			continue
		}
		held[number], blocks[number/idBlock] = true, true
		members = append(members, number)
	}
	sort.Slice(members, func(i, j int) bool { return members[i] < members[j] })
	return idTest{name: fmt.Sprintf("list %v", members), members: members, key: func(block int64) uint64 {
		if blocks[block] {
			return uint64(block) + 1
		}
		return 0
	}, within: func(int64) func(int64) bool {
		return func(number int64) bool { return held[number] }
	}}
}

func orderID(number int64) string { return fmt.Sprintf("ORD-%010d", number) }

// filterIDTest is a filter on the order ID, or false for one the demo's rows
// are not placed by.
func filterIDTest(filter model.Filter) (idTest, bool) {
	many := idToken{many: true}
	text := plainTokens(filter.Value)
	switch filter.Operator {
	case "contains", "not_contains":
		return patternTest(append(append([]idToken{many}, text...), many), filter.Operator == "not_contains"), true
	case "starts_with":
		return patternTest(append(text, many), false), true
	case "ends_with":
		return patternTest(append([]idToken{many}, text...), false), true
	case "equals":
		return listTest([]string{filter.Value}), true
	case "not_equals":
		return patternTest(text, true), true
	case "in_list":
		values, _ := model.FilterList(filter)
		return listTest(values), true
	case "is_blank", "is_not_blank":
		return constantTest(filter.Operator == "is_not_blank"), true
	}
	return idTest{}, false
}

// criterionIDTest is a COUNTIFS-style condition on the order ID.
func criterionIDTest(criterion model.Criterion) idTest {
	equality := criterion.Operator == "=" || criterion.Operator == "<>"
	if criterion.Numeric {
		// An ID is text, so it is unlike any number.
		return constantTest(criterion.Operator == "<>")
	}
	if equality {
		tokens := plainTokens(criterion.Text)
		if criterion.Wildcard {
			tokens = wildcardTokens(criterion.Text)
		}
		return patternTest(tokens, criterion.Operator == "<>")
	}
	// IDs sort as their numbers do, so a comparison changes its answer once.
	first := criterion.Matches(orderID(1))
	change := 1 + int64(sort.Search(int(RowCount), func(i int) bool { return criterion.Matches(orderID(int64(i)+1)) != first }))
	if first {
		return betweenTest(1, change-1)
	}
	return betweenTest(change, RowCount)
}

// viewConditions is a view's search and filters, split into conditions on the
// order ID and conditions the repeating columns decide.
type viewConditions struct {
	ids  []idTest
	rows []func(row map[string]any) bool
	// keeps says whether a row is in the view, given which conditions of each
	// kind it meets (a bit each).
	keeps func(ids, rows uint64) bool
	// members, when not nil, are the only numbers the view can hold.
	members []int64
}

type conditionTerm struct {
	id  bool
	bit int
}

func (term conditionTerm) met(ids, rows uint64) bool {
	if term.id {
		return ids&(1<<term.bit) != 0
	}
	return rows&(1<<term.bit) != 0
}

const maximumConditions = 64

// viewConditionsOf splits a view's conditions; `also` are more conditions on
// the order ID, all of which must be met. It is false for a view the demo
// cannot place: one that a calculated column reading the order ID picks.
func (t table) viewConditionsOf(search string, searchColumns []string, filters []model.Filter, also []idTest) (viewConditions, bool) {
	if t.pickedByFormula(search, searchColumns, filters) {
		return viewConditions{}, false
	}
	type group struct {
		or    bool
		terms []conditionTerm
	}
	var view viewConditions
	var groups []*group
	addID := func(test idTest) conditionTerm {
		view.ids = append(view.ids, test)
		return conditionTerm{id: true, bit: len(view.ids) - 1}
	}
	addRow := func(test func(map[string]any) bool) conditionTerm {
		view.rows = append(view.rows, test)
		return conditionTerm{bit: len(view.rows) - 1}
	}
	if strings.TrimSpace(search) != "" {
		either := &group{or: true}
		if searchCouldMatchOrderID(search, searchColumns) {
			contains, _ := filterIDTest(model.Filter{Operator: "contains", Value: strings.TrimSpace(search)})
			either.terms = append(either.terms, addID(contains))
		}
		var others []string
		for _, column := range t.columns {
			if !t.readsOrderID(column.Key) && (len(searchColumns) == 0 || contains(searchColumns, column.Key)) {
				others = append(others, column.Key)
			}
		}
		if len(others) > 0 {
			either.terms = append(either.terms, addRow(func(row map[string]any) bool { return rowMatches(row, search, others) }))
		}
		groups = append(groups, either)
	}
	named := map[string]*group{}
	for _, filter := range filters {
		name := model.NormalizedFilterGroup(filter)
		joined := named[name]
		if joined == nil {
			joined = &group{or: model.NormalizedFilterGroupLogic(filter) == "or"}
			named[name] = joined
			groups = append(groups, joined)
		}
		if filter.Column == "order_id" {
			test, ok := filterIDTest(filter)
			if !ok {
				return viewConditions{}, false
			}
			joined.terms = append(joined.terms, addID(test))
			continue
		}
		joined.terms = append(joined.terms, addRow(func(row map[string]any) bool {
			return RowMatchesFilters(row, []model.Filter{filter})
		}))
	}
	for _, test := range also {
		groups = append(groups, &group{terms: []conditionTerm{addID(test)}})
	}
	if len(view.ids) > maximumConditions || len(view.rows) > maximumConditions {
		return viewConditions{}, false
	}
	for _, joined := range groups {
		if joined.or && len(joined.terms) != 1 {
			continue
		}
		for _, term := range joined.terms {
			if term.id && view.ids[term.bit].members != nil && (view.members == nil || len(view.ids[term.bit].members) < len(view.members)) {
				view.members = view.ids[term.bit].members
			}
		}
	}
	view.keeps = func(ids, rows uint64) bool {
		for _, joined := range groups {
			met := !joined.or
			for _, term := range joined.terms {
				if term.met(ids, rows) == joined.or {
					met = joined.or
					break
				}
			}
			if !met {
				return false
			}
		}
		return true
	}
	return view, true
}

func contains(values []string, wanted string) bool {
	for _, value := range values {
		if value == wanted {
			return true
		}
	}
	return false
}

// idMatches is where the rows of a view picked by order ID fall.
type idMatches struct {
	kinds     []blockKind
	blockKind []int   // each block's kind
	before    []int64 // matching rows before each block, and in all at the end
	weights   []int64 // matching rows that are copies of each cycle row
	// rowKind is which of the view's other conditions each cycle row meets, as
	// a place in keeps[id kind].
	rowKind []int32
	keeps   [][]bool
}

// blockKind is the numbers (their last five digits) of a kind of block that
// can match, with which conditions on the ID each meets.
type blockKind struct {
	lows    []int32
	idKinds []int32
}

func (kind blockKind) count(matches *idMatches, block int64, upTo int64) int64 {
	count := int64(0)
	for at, low := range kind.lows {
		if int64(low) >= upTo {
			break
		}
		if matches.keeps[kind.idKinds[at]][matches.rowKind[cycleRow(block*idBlock+int64(low))]] {
			count++
		}
	}
	return count
}

// cycleRow is the cycle row an order number's row is a copy of.
func cycleRow(number int64) int64 { return (number - 1) % demoPeriod }

// matchByID places the rows of a view with conditions on the order ID.
func (t table) matchByID(view viewConditions) (*idMatches, bool) {
	matches := &idMatches{weights: make([]int64, demoPeriod), rowKind: make([]int32, demoPeriod)}
	var rowBits []uint64
	rowKinds := map[uint64]int32{}
	for index := int64(0); index < demoPeriod; index++ {
		bits := uint64(0)
		if len(view.rows) > 0 {
			row := t.row(index)
			for bit, test := range view.rows {
				if test(row) {
					bits |= 1 << bit
				}
			}
		}
		kind, found := rowKinds[bits]
		if !found {
			kind = int32(len(rowBits))
			rowKinds[bits] = kind
			rowBits = append(rowBits, bits)
		}
		matches.rowKind[index] = kind
	}
	// An ID's conditions, and whether any row at all can match with them.
	idKinds := map[uint64]int32{}
	var possible []bool
	idKindOf := func(bits uint64) int32 {
		kind, found := idKinds[bits]
		if !found {
			kind = int32(len(matches.keeps))
			idKinds[bits] = kind
			keeps, any := make([]bool, len(rowBits)), false
			for at, rows := range rowBits {
				keeps[at] = view.keeps(bits, rows)
				any = any || keeps[at]
			}
			matches.keeps, possible = append(matches.keeps, keeps), append(possible, any)
		}
		return kind
	}
	build := func(block int64) blockKind {
		tests := make([]func(int64) bool, len(view.ids))
		for at, test := range view.ids {
			tests[at] = test.within(block)
		}
		var kind blockKind
		consider := func(number int64) {
			bits := uint64(0)
			for bit, test := range tests {
				if test(number) {
					bits |= 1 << bit
				}
			}
			if idKind := idKindOf(bits); possible[idKind] {
				kind.lows = append(kind.lows, int32(number%idBlock))
				kind.idKinds = append(kind.idKinds, idKind)
			}
		}
		if view.members != nil {
			for at := sort.Search(len(view.members), func(i int) bool { return view.members[i] >= block*idBlock }); at < len(view.members) && view.members[at] < (block+1)*idBlock; at++ {
				consider(view.members[at])
			}
			return kind
		}
		for number := max(1, block*idBlock); number <= min(RowCount, (block+1)*idBlock-1); number++ {
			consider(number)
		}
		return kind
	}
	type laid struct {
		kind   int
		offset int64
	}
	lastBlock := RowCount / idBlock
	numbers := map[string]int{}
	counts, copies, sample := map[laid]int64{}, map[laid]int64{}, map[laid]int64{}
	rows := int64(0)
	for block := int64(0); block <= lastBlock; block++ {
		key := []byte{}
		for _, test := range view.ids {
			key = strconv.AppendUint(append(key, ' '), test.key(block), 36)
		}
		if block == 0 || block == lastBlock {
			// Row 0 does not exist, and the last block is cut short.
			key = append(key, 'e', byte(min(block, 1)))
		}
		kind, found := numbers[string(key)]
		if !found {
			if view.members == nil && len(matches.kinds) == maximumBlockKinds {
				return nil, false
			}
			kind = len(matches.kinds)
			numbers[string(key)] = kind
			matches.kinds = append(matches.kinds, build(block))
		}
		at := laid{kind, block % idOffsets}
		if _, counted := counts[at]; !counted {
			counts[at], sample[at] = matches.kinds[kind].count(matches, block, idBlock), block
		}
		copies[at]++
		matches.blockKind = append(matches.blockKind, kind)
		matches.before = append(matches.before, rows)
		rows += counts[at]
	}
	matches.before = append(matches.before, rows)
	for at, times := range copies {
		kind, first := matches.kinds[at.kind], sample[at]*idBlock
		for position, low := range kind.lows {
			row := cycleRow(first + int64(low))
			if matches.keeps[kind.idKinds[position]][matches.rowKind[row]] {
				matches.weights[row] += times
			}
		}
	}
	return matches, true
}

// walk calls visit with the table row (from 0) of each matching row from
// place `from` to `to`-1 of the view, in table order, until it returns false.
func (matches *idMatches) walk(from, to int64, visit func(position int64) bool) {
	to = min(to, matches.before[len(matches.before)-1])
	if from >= to {
		return
	}
	block := int64(sort.Search(len(matches.blockKind), func(i int) bool { return matches.before[i+1] > from }))
	for place := matches.before[block]; place < to; block++ {
		kind := matches.kinds[matches.blockKind[block]]
		for at, low := range kind.lows {
			number := block*idBlock + int64(low)
			if !matches.keeps[kind.idKinds[at]][matches.rowKind[cycleRow(number)]] {
				continue
			}
			if place >= from && !visit(number-1) {
				return
			}
			if place++; place >= to {
				return
			}
		}
	}
}

// rowsBefore is how many matching rows come before a table row (from 0).
func (matches *idMatches) rowsBefore(position int64) int64 {
	number := position + 1
	block := number / idBlock
	if block >= int64(len(matches.blockKind)) {
		return matches.before[len(matches.before)-1]
	}
	return matches.before[block] + matches.kinds[matches.blockKind[block]].count(matches, block, number%idBlock)
}

// has is whether a table row (from 0) matches.
func (matches *idMatches) has(position int64) bool {
	number := position + 1
	kind := matches.kinds[matches.blockKind[number/idBlock]]
	low := int32(number % idBlock)
	at := sort.Search(len(kind.lows), func(i int) bool { return kind.lows[i] >= low })
	return at < len(kind.lows) && kind.lows[at] == low && matches.keeps[kind.idKinds[at]][matches.rowKind[cycleRow(number)]]
}
