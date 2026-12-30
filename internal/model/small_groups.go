package model

import (
	"cmp"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
)

// Hiding small groups: a pivot may hide every cell, subtotal and total worked
// out from fewer rows than a limit, so that one person's pay is not read off a
// median "by department and grade". It is worked out on the server, over the
// whole pivot, before anything else reads its values: a Top N, a share, a
// difference, a file or the browser only ever has the hidden mark.
//
// Hiding the small cells alone is not enough: a row's total less its other
// cells is the cell hidden. So further cells are hidden with them, the smallest
// that will do, until no small group can be worked out from what is left.

const (
	minimumHideBelow = 2
	maximumHideBelow = 1000
	// smallGroupPartners bounds how many cells beside a small one, in each
	// direction, are considered for hiding with it.
	smallGroupPartners = 12
)

// PivotSmallGroups asks for groups of fewer than Below rows to be hidden. Rows
// and Columns are the fields of the pivot shown, when this request is for only
// some of its totals: what is hidden is decided over that whole pivot, so that
// every read of it hides the same cells.
// Of, when set, is a column whose different values are counted instead of
// rows ("fewer than 5 employees"), for a table with several rows per person.
type PivotSmallGroups struct {
	Below   int      `json:"below"`
	Of      string   `json:"of,omitempty"`
	Rows    []string `json:"rows,omitempty"`
	Columns []string `json:"columns,omitempty"`
}

// HiddenCell stands in for a value of a small group ("<5") or of one hidden
// with it. It is text, never a number, so nothing is worked out from it.
type HiddenCell string

// HiddenAlso marks a value hidden only because it would give a small one away.
const HiddenAlso HiddenCell = "hidden"

// HiddenBelow marks a value worked out from fewer rows than the limit.
func HiddenBelow(limit int) HiddenCell { return HiddenCell("<" + strconv.Itoa(limit)) }

// IsHidden says whether a value is hidden.
func IsHidden(value any) bool {
	_, hidden := value.(HiddenCell)
	return hidden
}

// AnyHidden says whether one of some values is hidden, so that what is worked
// out from them is too.
func AnyHidden(values ...any) bool { return slices.ContainsFunc(values, IsHidden) }

// validateSmallGroups checks a pivot's limit and that the request's fields are
// the leading ones of the pivot it is of.
func validateSmallGroups(spec *PivotSpec) error {
	asked := spec.HideSmall
	if asked == nil {
		return nil
	}
	if asked.Below < minimumHideBelow || asked.Below > maximumHideBelow {
		return fmt.Errorf("groups can be hidden below %d to %d rows", minimumHideBelow, maximumHideBelow)
	}
	whole := PivotSmallGroups{Below: asked.Below, Of: strings.TrimSpace(asked.Of), Rows: slices.Clone(asked.Rows), Columns: slices.Clone(asked.Columns)}
	// A difference of two such counts is not the count of the rest, so a
	// condition or a date rule could leave a small group to be worked out.
	if whole.Of != "" && slices.ContainsFunc(spec.Measures, func(measure AggregateMeasure) bool {
		return !measure.Support && (measure.When != nil || measure.TimeRule != "")
	}) {
		return errors.New("hiding groups by the different values of a column does not work with a value that has a condition or a date rule: count rows instead")
	}
	if len(whole.Rows)+len(whole.Columns) == 0 {
		whole.Rows, whole.Columns = slices.Clone(spec.Rows), slices.Clone(spec.Columns)
	}
	if len(whole.Rows) > 4 || len(whole.Columns) > 3 || len(whole.Rows)+len(whole.Columns) > maximumAggregateDimensions {
		return errors.New("small groups are hidden over a pivot of too many fields")
	}
	leads := func(some, all []string) bool {
		return len(some) <= len(all) && slices.EqualFunc(some, all[:len(some)], func(left, right string) bool {
			return strings.EqualFold(strings.TrimSpace(left), strings.TrimSpace(right))
		})
	}
	if !leads(spec.Rows, whole.Rows) || !leads(spec.Columns, whole.Columns) {
		return errors.New("small groups must be hidden over the pivot's own fields")
	}
	spec.HideSmall = &whole
	return nil
}

// WithRowSupport adds to a pivot's values the row counts they are worked out
// from, and gives the place of each value's own among them: every row of the
// cell comes first, then, for each value, the rows that hold a value and meet
// its condition. The browser never sees them. With `of`, what is counted is
// its different values instead: the place of all of a cell's is `people`
// (-1 without it), and each value's own is over the rows that hold one.
func WithRowSupport(measures []AggregateMeasure, of string) (all []AggregateMeasure, cell, people int, own []int) {
	all = slices.Clone(measures)
	place := func(support AggregateMeasure) int {
		key := strings.ToLower(AggregateColumnKey(support))
		if at := slices.IndexFunc(all, func(measure AggregateMeasure) bool { return strings.ToLower(AggregateColumnKey(measure)) == key }); at >= 0 {
			return at
		}
		support.Support = true
		all = append(all, support)
		return len(all) - 1
	}
	cell, people = place(AggregateMeasure{Function: "count"}), -1
	if of != "" {
		people = place(AggregateMeasure{Function: "distinct", Column: of})
	}
	for _, measure := range measures {
		if of != "" {
			if measure.Column == "" || strings.EqualFold(measure.Column, of) {
				own = append(own, people)
			} else {
				own = append(own, place(AggregateMeasure{Function: "distinct", Column: of, When: &Filter{Column: measure.Column, Operator: "is_not_blank"}}))
			}
			continue
		}
		support := AggregateMeasure{Function: "count", Column: measure.Column, When: measure.When}
		// A balance on the last date is worked out from that day's rows alone.
		if rule := strings.ToLower(strings.TrimSpace(measure.TimeRule)); rule == "last" || rule == "first" {
			support.TimeRule, support.TimeColumn = rule, measure.TimeColumn
		}
		own = append(own, place(support))
	}
	return all, cell, people, own
}

// ShownMeasures is how many of a query's values were asked for, the row counts
// behind them left out.
func ShownMeasures(measures []AggregateMeasure) int {
	count := 0
	for _, measure := range measures {
		if !measure.Support {
			count++
		}
	}
	return count
}

// SmallGroupCell is one innermost cell of a pivot: its labels, the counts of
// rows it is worked out from (every row first), and for each value that is a
// largest (or, negated, a smallest) one, that value.
type SmallGroupCell struct {
	Rows, Columns []any
	Supports      []int64
	Extremes      []SmallGroupExtreme
}

// SmallGroupExtreme is a Max, or a Min negated; Known is false for none.
type SmallGroupExtreme struct {
	Value float64
	Known bool
}

type hiddenState uint8

const (
	shownGroup hiddenState = iota
	alsoHidden
	smallGroup
)

type maskNode struct {
	parent, depth int
}

// maskAxis is a pivot's rows or columns as a tree: the total, then each field's
// items under those of the field before it.
type maskAxis struct {
	nodes []maskNode
	known map[string]int
}

func newMaskAxis() *maskAxis {
	return &maskAxis{nodes: []maskNode{{parent: -1}}, known: map[string]int{}}
}

func labelsKey(labels []any) string {
	var text strings.Builder
	for _, label := range labels {
		fmt.Fprintf(&text, "%#v\x1f", label)
	}
	return text.String()
}

func (axis *maskAxis) leaf(labels []any) int {
	at := 0
	for depth := 1; depth <= len(labels); depth++ {
		key := labelsKey(labels[:depth])
		next, found := axis.known[key]
		if !found {
			next = len(axis.nodes)
			axis.nodes = append(axis.nodes, maskNode{parent: at, depth: depth})
			axis.known[key] = next
		}
		at = next
	}
	return at
}

func (axis *maskAxis) find(labels []any) (int, bool) {
	if len(labels) == 0 {
		return 0, true
	}
	at, found := axis.known[labelsKey(labels)]
	return at, found
}

// path is a node and everything above it, the total last.
func (axis *maskAxis) path(node int) []int {
	var out []int
	for ; node >= 0; node = axis.nodes[node].parent {
		out = append(out, node)
	}
	return out
}

type maskCell struct {
	supports []int64
	state    hiddenState
	// covers says a hidden cell is under it, and shownMost and hiddenMost are
	// the largest of each extreme among those shown and hidden.
	covers                bool
	shownMost, hiddenMost []SmallGroupExtreme
}

// SmallGroupMask says what a pivot hides, at every level of its totals.
type SmallGroupMask struct {
	below int64
	// distinct says the counts after the first are of the different values of
	// a column, which do not add up over cells: each total's are read too.
	distinct      bool
	rows, columns *maskAxis
	cells         map[[2]int]*maskCell
	leaves        [][2]int
	// besideRows are, for each column, the rows with a cell there by their size,
	// under each group and in all; and the same for each row's columns.
	besideRows, besideColumns map[[2]int][]int
}

// NewSmallGroupMask decides what to hide in a pivot of these innermost cells,
// all of them, to hide every group of fewer than `below` rows.
//
// A small cell is safe when the figures shown would be the same with some of
// its rows moved elsewhere. With a second row and a second column hidden, one
// more in the cell and in the cell opposite, and one less in the other two,
// changes no total: so those four are hidden together. Where there is no such
// second row (or column), the totals above the cell are hidden instead. The cells
// moved to must hold enough rows that those hidden together are no small group
// either, and their counts must be able to change within what their marks say.
//
// `conditions` name what each count of a cell's Supports is of (every row, or
// those that meet a condition).
func NewSmallGroupMask(below int, conditions []string, cells []SmallGroupCell) *SmallGroupMask {
	return newSmallGroupMask(below, false, withDifferences(conditions, cells), nil)
}

// NewDistinctGroupMask is NewSmallGroupMask by the different values of a
// column: a cell's Supports are its rows, then the values in them. `totals`
// are every subtotal and total of the pivot, by their leading row and column
// labels, with the same counts read for them.
func NewDistinctGroupMask(below int, cells, totals []SmallGroupCell) *SmallGroupMask {
	return newSmallGroupMask(below, true, cells, totals)
}

func newSmallGroupMask(below int, distinct bool, cells, totals []SmallGroupCell) *SmallGroupMask {
	mask := &SmallGroupMask{below: int64(below), distinct: distinct, rows: newMaskAxis(), columns: newMaskAxis(), cells: map[[2]int]*maskCell{}}
	extremes := make([][]SmallGroupExtreme, 0, len(cells))
	for _, each := range cells {
		row, column := mask.rows.leaf(each.Rows), mask.columns.leaf(each.Columns)
		mask.leaves = append(mask.leaves, [2]int{row, column})
		extremes = append(extremes, each.Extremes)
		for _, above := range mask.rows.path(row) {
			for _, over := range mask.columns.path(column) {
				cell := mask.cells[[2]int{above, over}]
				if cell == nil {
					cell = &maskCell{supports: make([]int64, len(each.Supports))}
					mask.cells[[2]int{above, over}] = cell
				}
				for index, support := range each.Supports {
					cell.supports[index] += support
				}
			}
		}
	}
	for _, total := range totals {
		if cell := mask.at(total.Rows, total.Columns); cell != nil {
			copy(cell.supports, total.Supports)
		}
	}
	for _, cell := range mask.cells {
		if mask.small(cell) {
			cell.state = smallGroup
		}
	}
	mask.index()
	for _, leaf := range mask.leaves {
		if mask.cells[leaf].state == smallGroup {
			mask.protect(leaf[0], leaf[1])
		}
	}
	mask.noteExtremes(extremes)
	return mask
}

// withDifferences adds, for two counts of which one never passes the other
// (every row, and those that meet a condition), the rows between them: a sum
// less the same sum under a condition is that of the rest.
func withDifferences(conditions []string, cells []SmallGroupCell) []SmallGroupCell {
	if len(cells) == 0 || len(cells[0].Supports) < 2 || len(conditions) != len(cells[0].Supports) {
		return cells
	}
	type pair struct{ more, less int }
	var pairs []pair
	count := len(cells[0].Supports)
	for more := range count {
		for less := range count {
			nested, differs := conditions[more] != conditions[less], false
			for _, cell := range cells {
				if !nested {
					break
				}
				nested = cell.Supports[more] >= cell.Supports[less]
				differs = differs || cell.Supports[more] != cell.Supports[less]
			}
			if nested && differs {
				pairs = append(pairs, pair{more, less})
			}
		}
	}
	if len(pairs) == 0 {
		return cells
	}
	out := slices.Clone(cells)
	for index := range out {
		supports := slices.Clone(out[index].Supports)
		for _, pair := range pairs {
			supports = append(supports, supports[pair.more]-supports[pair.less])
		}
		out[index].Supports = supports
	}
	return out
}

// small says a cell, or a part of it a value is of, has some rows but too few.
func (mask *SmallGroupMask) small(cell *maskCell) bool {
	// Rows that name nobody are counted as nobody, so they are small too.
	if mask.distinct && cell.supports[0] > 0 && cell.supports[1] < mask.below {
		return true
	}
	return slices.ContainsFunc(cell.supports, func(rows int64) bool { return rows > 0 && rows < mask.below })
}

// index lists the cells beside each one, smallest first.
func (mask *SmallGroupMask) index() {
	mask.besideRows, mask.besideColumns = map[[2]int][]int{}, map[[2]int][]int{}
	add := func(into map[[2]int][]int, axis *maskAxis, node, across int) {
		parent := axis.nodes[node].parent
		if parent < 0 {
			return
		}
		into[[2]int{parent, across}] = append(into[[2]int{parent, across}], node)
		// In all, under no one group.
		into[[2]int{-1, across}] = append(into[[2]int{-1, across}], node)
	}
	for _, leaf := range mask.leaves {
		add(mask.besideRows, mask.rows, leaf[0], leaf[1])
		add(mask.besideColumns, mask.columns, leaf[1], leaf[0])
	}
	bySize := func(lists map[[2]int][]int, cell func(node, across int) *maskCell) {
		for key, nodes := range lists {
			slices.SortStableFunc(nodes, func(left, right int) int {
				return cmp.Or(cmp.Compare(cell(left, key[1]).supports[0], cell(right, key[1]).supports[0]), cmp.Compare(left, right))
			})
		}
	}
	bySize(mask.besideRows, func(row, column int) *maskCell { return mask.cells[[2]int{row, column}] })
	bySize(mask.besideColumns, func(column, row int) *maskCell { return mask.cells[[2]int{row, column}] })
}

// maskStep is one direction of a move: the nodes that gain and those that
// lose, and the innermost node that loses (-1 when the totals change instead).
type maskStep struct {
	gains, loses []int
	partner      int
}

// steps are the ways rows can leave a node without its totals changing (to a
// node beside it), then the one where every total above it changes.
func (mask *SmallGroupMask) steps(axis *maskAxis, beside map[[2]int][]int, node, across int, own *maskCell, cellAt func(partner int) *maskCell) []maskStep {
	path := axis.path(node)
	var steps []maskStep
	parent := axis.nodes[node].parent
	if parent >= 0 {
		tried := map[int]bool{node: true}
		for _, group := range []int{parent, -1} {
			list := beside[[2]int{group, across}]
			// The two together must be no small group themselves.
			from, _ := slices.BinarySearchFunc(list, mask.below-own.supports[0], func(candidate int, wanted int64) int {
				return cmp.Compare(cellAt(candidate).supports[0], wanted)
			})
			taken := 0
			for _, partner := range list[from:] {
				if taken == smallGroupPartners {
					break
				}
				if tried[partner] || !mask.enoughTogether(own, cellAt(partner)) {
					continue
				}
				tried[partner] = true
				taken++
				theirs := axis.path(partner)
				gains, loses := path, theirs
				for len(gains) > 0 && len(loses) > 0 && gains[len(gains)-1] == loses[len(loses)-1] {
					gains, loses = gains[:len(gains)-1], loses[:len(loses)-1]
				}
				steps = append(steps, maskStep{gains: gains, loses: loses, partner: partner})
			}
		}
	}
	return append(steps, maskStep{gains: path, partner: -1})
}

// enoughTogether says two hidden cells make up no small group for any value
// the first is too small for.
func (mask *SmallGroupMask) enoughTogether(own, other *maskCell) bool {
	for index, rows := range own.supports {
		together := rows + other.supports[index]
		few := rows > 0 && rows < mask.below
		if mask.distinct && index > 0 {
			// The same ones may be in both.
			together = max(rows, other.supports[index])
			few = own.supports[0] > 0 && rows < mask.below
		}
		if few && together < mask.below {
			return false
		}
	}
	return true
}

// protect hides, with a small innermost cell, the fewest rows' worth of others
// that leave it unknown.
func (mask *SmallGroupMask) protect(row, column int) {
	own := mask.cells[[2]int{row, column}]
	rowSteps := mask.steps(mask.rows, mask.besideRows, row, column, own, func(partner int) *maskCell { return mask.cells[[2]int{partner, column}] })
	columnSteps := mask.steps(mask.columns, mask.besideColumns, column, row, own, func(partner int) *maskCell { return mask.cells[[2]int{row, partner}] })
	for _, mustMove := range []bool{true, false} {
		var best [][2]int
		found, least := false, int64(0)
		for _, across := range rowSteps {
			for _, along := range columnSteps {
				if across.partner >= 0 && along.partner >= 0 && mask.cells[[2]int{across.partner, along.partner}] == nil {
					// No rows there: the pivot shows that by its empty cell.
					continue
				}
				if mustMove && !mask.moves(across, along) {
					continue
				}
				hides, cost := mask.hides(across, along)
				if !found || cost < least {
					found, least, best = true, cost, hides
				}
				if cost == 0 {
					return
				}
			}
		}
		if found {
			for _, at := range best {
				mask.cells[at].state = alsoHidden
			}
			return
		}
	}
}

func eachMoved(across, along maskStep, visit func(at [2]int, gains bool) bool) bool {
	for _, side := range []struct {
		rows  []int
		gains bool
	}{{across.gains, true}, {across.loses, false}} {
		for _, row := range side.rows {
			for _, column := range along.gains {
				if !visit([2]int{row, column}, side.gains) {
					return false
				}
			}
			for _, column := range along.loses {
				if !visit([2]int{row, column}, !side.gains) {
					return false
				}
			}
		}
	}
	return true
}

// moves says whether one row more, or one fewer, in the small cell fits what
// every mark says of its count: "<5" is one to four rows, "hidden" five or more.
func (mask *SmallGroupMask) moves(across, along maskStep) bool {
	if mask.below == 2 {
		// "<2" says the count itself; the values stay unknown.
		return true
	}
	for _, by := range []int64{1, -1} {
		if eachMoved(across, along, func(at [2]int, gains bool) bool {
			cell, change := mask.cells[at], by
			if !gains {
				change = -by
			}
			rows := cell.supports[0]
			if mask.distinct {
				rows = cell.supports[1]
			}
			switch moved := rows + change; {
			case rows < mask.below:
				return moved >= 1 && moved < mask.below
			case cell.state == smallGroup:
				return moved >= 1
			default:
				return moved >= mask.below
			}
		}) {
			return true
		}
	}
	return false
}

// hides are the cells a move would hide that are not hidden yet, and how many
// rows they are worked out from in all.
func (mask *SmallGroupMask) hides(across, along maskStep) ([][2]int, int64) {
	var cells [][2]int
	cost := int64(0)
	eachMoved(across, along, func(at [2]int, _ bool) bool {
		if cell := mask.cells[at]; cell.state == shownGroup {
			cells = append(cells, at)
			cost += max(1, cell.supports[0])
		}
		return true
	})
	return cells, cost
}

// noteExtremes finds, for each total over a hidden cell, whether its largest
// or smallest value is one of a cell shown: if not, it is a hidden cell's, and
// a row's and a column's together would say whose.
func (mask *SmallGroupMask) noteExtremes(extremes [][]SmallGroupExtreme) {
	for index, leaf := range mask.leaves {
		hidden := mask.cells[leaf].state != shownGroup
		for _, above := range mask.rows.path(leaf[0]) {
			for _, over := range mask.columns.path(leaf[1]) {
				cell := mask.cells[[2]int{above, over}]
				cell.covers = cell.covers || hidden
				if len(extremes[index]) == 0 {
					continue
				}
				if cell.shownMost == nil {
					cell.shownMost = make([]SmallGroupExtreme, len(extremes[index]))
					cell.hiddenMost = make([]SmallGroupExtreme, len(extremes[index]))
				}
				most := cell.shownMost
				if hidden {
					most = cell.hiddenMost
				}
				for at, extreme := range extremes[index] {
					if extreme.Known && (!most[at].Known || extreme.Value > most[at].Value) {
						most[at] = extreme
					}
				}
			}
		}
	}
}

func (mask *SmallGroupMask) at(rows, columns []any) *maskCell {
	row, found := mask.rows.find(rows)
	column, also := mask.columns.find(columns)
	if !found || !also {
		return nil
	}
	return mask.cells[[2]int{row, column}]
}

// Hidden is the mark of a cell or total, by its row and its column labels, or
// "" when it is shown. One the mask does not know, which came after it was
// worked out, is hidden.
func (mask *SmallGroupMask) Hidden(rows, columns []any) HiddenCell {
	cell := mask.at(rows, columns)
	switch {
	case cell == nil:
		return HiddenAlso
	case cell.state == smallGroup:
		return HiddenBelow(int(mask.below))
	case cell.state == alsoHidden:
		return HiddenAlso
	}
	return ""
}

// GivesAway says a shown total's value is, or may be, that of one hidden cell:
// its extreme number `extreme`, or, when that is negative, one that does not
// add up over its parts (a balance on the last date).
func (mask *SmallGroupMask) GivesAway(rows, columns []any, extreme int) bool {
	cell := mask.at(rows, columns)
	if cell == nil || !cell.covers {
		return cell == nil
	}
	if extreme < 0 || extreme >= len(cell.hiddenMost) {
		return true
	}
	hidden, shown := cell.hiddenMost[extreme], cell.shownMost[extreme]
	return hidden.Known && (!shown.Known || hidden.Value > shown.Value)
}

// Below is the fewest rows a group shown has.
func (mask *SmallGroupMask) Below() int { return int(mask.below) }

// Rule names what is hidden: "groups of fewer than 5 rows", or of different
// values of a column.
func (hidden *PivotHidden) Rule() string {
	if hidden.Of != "" {
		return fmt.Sprintf("groups of fewer than %d different values of %s", hidden.Below, hidden.Of)
	}
	return fmt.Sprintf("groups of fewer than %d rows", hidden.Below)
}

// Add counts one value written or shown, if it is hidden.
func (hidden *PivotHidden) Add(value any) {
	switch mark, ok := value.(HiddenCell); {
	case !ok:
	case mark == HiddenAlso:
		hidden.Also++
	default:
		hidden.Small++
	}
}

// Text says what was hidden: "groups of fewer than 5 rows: 3 values show <5,
// and 2 more show \"hidden\", as a total less the others would give one away".
func (hidden *PivotHidden) Text() string {
	text := hidden.Rule()
	if hidden.Small+hidden.Also == 0 {
		return text + ": there were none"
	}
	show := func(count int, what, mark string) string {
		if count == 1 {
			return "1 " + what + " shows " + mark
		}
		if what == "value" {
			what = "values"
		}
		return strconv.Itoa(count) + " " + what + " show " + mark
	}
	text += ": " + show(hidden.Small, "value", string(HiddenBelow(hidden.Below)))
	if hidden.Also > 0 {
		text += ", and " + show(hidden.Also, "more", "\""+string(HiddenAlso)+"\"") + ", as the others and a total would give a small group away"
	}
	return text
}

// HiddenCounter is an export stream that knows how many of the values written
// are hidden, once read to its end; nil when the pivot hides none.
type HiddenCounter interface {
	HiddenValues() *PivotHidden
}

// HiddenValues is how many of a laid-out pivot's values are hidden.
func (stream *SliceExportStream) HiddenValues() *PivotHidden { return stream.Hidden }
