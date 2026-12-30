package model

import (
	"cmp"
	"fmt"
	"math"
	"slices"
	"strings"
)

// Showing as much as is safe. The reader knows every shown cell and total, that
// they add up, that a cell marked "hidden" has at least one row, and that a
// count under a condition is none or more. A set of small cells whose rows
// together are fewer than the limit, and every small total, must be able to
// hold another value and still agree with all of that. Starting from a pivot
// hidden altogether, its totals and then its cells are shown one at a time,
// each only if that still holds: what stays hidden cannot be shown without
// giving a small group away.

const (
	// exactLeaves and exactTargets bound the work: a larger pivot keeps what
	// protect hid.
	exactLeaves  = 160
	exactTargets = 6000
	nearNothing  = 1e-7
)

// smallTarget is a sum of innermost cells that must stay unknown. tight marks
// the cells already at their least, which can only be more than they are.
type smallTarget struct {
	members []int
	tight   []bool
	witness []float64
}

type shownNode struct {
	at      [2]int
	depth   int
	members []int
	name    string
}

// showMost replaces what protect hid with a pattern that shows more, when the
// pivot is small enough to solve.
func (mask *SmallGroupMask) showMost() {
	leaves := len(mask.leaves)
	if leaves == 0 || leaves > exactLeaves || !slices.ContainsFunc(mask.leaves, func(leaf [2]int) bool { return mask.cells[leaf].state == smallGroup }) {
		return
	}
	nodes := mask.shownNodes()
	targets, within := mask.smallTargets(nodes)
	if !within {
		return
	}
	// open is every way the cells can change and leave what is shown alike:
	// hidden altogether, each cell by itself.
	open := make([][]float64, leaves)
	for index := range open {
		open[index] = make([]float64, leaves)
		open[index][index] = 1
	}
	for _, target := range targets {
		witness := make([]float64, leaves)
		for _, member := range target.members {
			witness[member] = 1
		}
		target.witness = witness
	}
	shown := map[[2]int]bool{}
	for _, node := range nodes {
		if mask.cells[node.at].state == smallGroup {
			continue
		}
		left, changed := showing(open, node.members)
		if !changed {
			// Already known from the others.
			shown[node.at] = true
			continue
		}
		witnesses := make([][]float64, len(targets))
		var found [][]float64
		safe := true
		for index, target := range targets {
			if math.Abs(sumOf(target.witness, node.members)) < nearNothing {
				continue
			}
			if at := slices.IndexFunc(found, func(way []float64) bool {
				return math.Abs(sumOf(way, target.members)) > nearNothing && allows(way, target.tight, 1)
			}); at >= 0 {
				witnesses[index] = found[at]
				continue
			}
			way := anotherValue(left, target)
			if way == nil {
				safe = false
				break
			}
			witnesses[index] = way
			found = append(found, way)
		}
		if !safe {
			continue
		}
		open = left
		shown[node.at] = true
		for index, way := range witnesses {
			if way != nil {
				targets[index].witness = way
			}
		}
	}
	for at, cell := range mask.cells {
		switch {
		case cell.state == smallGroup:
		case shown[at]:
			cell.state = shownGroup
		default:
			cell.state = alsoHidden
		}
	}
}

// shownNodes are every cell and total, in the order they are tried: the grand
// total, then the outer totals, the cells last, and the larger first.
func (mask *SmallGroupMask) shownNodes() []shownNode {
	rowNames, columnNames := mask.rows.names(), mask.columns.names()
	found := map[[2]int]*shownNode{}
	var nodes []*shownNode
	for index, leaf := range mask.leaves {
		for _, above := range mask.rows.path(leaf[0]) {
			for _, over := range mask.columns.path(leaf[1]) {
				at := [2]int{above, over}
				node := found[at]
				if node == nil {
					// The two labels in a fixed order, so that swapping rows and
					// columns tries, and so shows, the same cells: two patterns
					// of one table would give each other's hidden cells away.
					row, column := rowNames[above], columnNames[over]
					node = &shownNode{at: at, depth: mask.rows.nodes[above].depth + mask.columns.nodes[over].depth, name: min(row, column) + "\x1e" + max(row, column) + "\x1e" + row}
					found[at] = node
					nodes = append(nodes, node)
				}
				node.members = append(node.members, index)
			}
		}
	}
	out := make([]shownNode, len(nodes))
	for index, node := range nodes {
		out[index] = *node
	}
	slices.SortFunc(out, func(left, right shownNode) int {
		return cmp.Or(cmp.Compare(left.depth, right.depth), cmp.Compare(mask.cells[right.at].supports[0], mask.cells[left.at].supports[0]), strings.Compare(left.name, right.name))
	})
	return out
}

// names are each node's labels, so that every read of a pivot tries them in the
// same order, whatever order the warehouse gave them in.
func (axis *maskAxis) names() []string {
	names := make([]string, len(axis.nodes))
	for key, node := range axis.known {
		names[node] = key
	}
	return names
}

// smallTargets are the sums to keep unknown, for every count a value is of; ok
// is false when there are too many to check.
func (mask *SmallGroupMask) smallTargets(nodes []shownNode) (targets []*smallTarget, ok bool) {
	seen := map[string]bool{}
	supports := len(mask.cells[mask.leaves[0]].supports)
	if mask.distinct {
		// The different values of a column do not add up: the rows do.
		supports = 2
	}
	add := func(members []int, tight []bool) bool {
		key := fmt.Sprint(members, tight)
		if !seen[key] {
			seen[key] = true
			targets = append(targets, &smallTarget{members: slices.Clone(members), tight: tight})
		}
		return len(targets) <= exactTargets
	}
	for support := range supports {
		if mask.distinct && support == 0 {
			continue
		}
		counted, least := support, int64(0)
		if mask.distinct {
			counted = 0
		}
		if counted == 0 {
			least = 1
		}
		tight := make([]bool, len(mask.leaves))
		var small []int
		for index, leaf := range mask.leaves {
			cell := mask.cells[leaf]
			// Disjoint people add up as rows do: a cell of one person is at
			// its least too.
			tight[index] = cell.supports[counted] <= least || (mask.distinct && cell.supports[1] <= 1)
			if rows := cell.supports[support]; rows < mask.below && (rows > 0 || (mask.distinct && cell.supports[0] > 0)) {
				small = append(small, index)
			}
		}
		steps := 0
		var join func(from int, rows int64, members []int) bool
		join = func(from int, rows int64, members []int) bool {
			for at := from; at < len(small); at++ {
				if steps++; steps > exactTargets*20 {
					return false
				}
				more := rows + max(1, mask.cells[mask.leaves[small[at]]].supports[support])
				if more >= mask.below {
					continue
				}
				joined := append(members[:len(members):len(members)], small[at])
				if !add(joined, tight) || !join(at+1, more, joined) {
					return false
				}
			}
			return true
		}
		if !join(0, 0, nil) {
			return nil, false
		}
		for _, node := range nodes {
			cell := mask.cells[node.at]
			if cell.state == smallGroup && !add(node.members, tight) {
				return nil, false
			}
		}
	}
	return targets, true
}

func sumOf(way []float64, members []int) float64 {
	sum := 0.0
	for _, member := range members {
		sum += way[member]
	}
	return sum
}

// allows says a change, taken in this direction, lowers no cell at its least.
func allows(way []float64, tight []bool, direction float64) bool {
	for index, change := range way {
		if tight[index] && change*direction < -nearNothing {
			return false
		}
	}
	return true
}

// showing is the changes left once the sum of these cells is shown too, and
// whether that took any away.
func showing(open [][]float64, members []int) ([][]float64, bool) {
	by := make([]float64, len(open))
	pivot := -1
	for index, way := range open {
		by[index] = sumOf(way, members)
		if math.Abs(by[index]) > nearNothing && (pivot < 0 || math.Abs(by[index]) > math.Abs(by[pivot])) {
			pivot = index
		}
	}
	if pivot < 0 {
		return open, false
	}
	left := make([][]float64, 0, len(open)-1)
	for index, way := range open {
		if index == pivot {
			continue
		}
		if factor := by[index] / by[pivot]; factor != 0 {
			changed := slices.Clone(way)
			for at, value := range open[pivot] {
				if changed[at] -= factor * value; math.Abs(changed[at]) < nearNothing {
					changed[at] = 0
				}
			}
			way = changed
		}
		left = append(left, way)
	}
	return left, true
}

// anotherValue is a change, among those open, that alters the target's sum and
// lowers no cell at its least, signed so that it may be taken; nil when the
// sum is fixed.
func anotherValue(open [][]float64, target *smallTarget) []float64 {
	moves := make([]float64, len(open))
	any := false
	for index, way := range open {
		moves[index] = sumOf(way, target.members)
		if math.Abs(moves[index]) <= nearNothing {
			continue
		}
		any = true
		for _, direction := range []float64{1, -1} {
			if allows(way, target.tight, direction) {
				return scaled(way, direction)
			}
		}
	}
	if !any {
		return nil
	}
	for _, direction := range []float64{1, -1} {
		if way := solvedChange(open, moves, target.tight, direction); way != nil {
			return way
		}
	}
	return nil
}

func scaled(way []float64, by float64) []float64 {
	out := make([]float64, len(way))
	for index, value := range way {
		out[index] = value * by
	}
	return out
}

// solvedChange looks for a mix of the open changes that moves the target in one
// direction and lowers no cell at its least: a small linear programme, started
// at no change at all, by Bland's rule so that it ends.
func solvedChange(open [][]float64, moves []float64, tight []bool, direction float64) []float64 {
	var bound []int
	for at, least := range tight {
		if least && slices.ContainsFunc(open, func(way []float64) bool { return way[at] != 0 }) {
			bound = append(bound, at)
		}
	}
	ways, lines := len(open), len(bound)+1
	// Each open change is taken forwards or backwards, then a slack a line.
	width := 2*ways + lines + 1
	table := make([][]float64, lines+1)
	for index := range table {
		table[index] = make([]float64, width)
	}
	basis := make([]int, lines)
	for line := range lines {
		basis[line] = 2*ways + line
		table[line][basis[line]] = 1
	}
	for index, way := range open {
		for line, at := range bound {
			table[line][index], table[line][ways+index] = -way[at], way[at]
		}
		toward := moves[index] * direction
		table[lines-1][index], table[lines-1][ways+index] = toward, -toward
		table[lines][index], table[lines][ways+index] = -toward, toward
	}
	table[lines-1][width-1] = 1
	for range 50 * width {
		enter := slices.IndexFunc(table[lines][:width-1], func(value float64) bool { return value < -nearNothing })
		if enter < 0 {
			break
		}
		leave, least := -1, 0.0
		for line := range lines {
			if table[line][enter] <= nearNothing {
				continue
			}
			ratio := table[line][width-1] / table[line][enter]
			if leave < 0 || ratio < least-nearNothing || (ratio <= least+nearNothing && basis[line] < basis[leave]) {
				leave, least = line, ratio
			}
		}
		if leave < 0 {
			break
		}
		divisor := table[leave][enter]
		for at := range table[leave] {
			table[leave][at] /= divisor
		}
		for line := range table {
			if factor := table[line][enter]; line != leave && factor != 0 {
				for at := range table[line] {
					table[line][at] -= factor * table[leave][at]
				}
			}
		}
		basis[leave] = enter
	}
	if table[lines][width-1] <= nearNothing {
		return nil
	}
	change := make([]float64, len(tight))
	for line, variable := range basis {
		if variable >= 2*ways {
			continue
		}
		amount := table[line][width-1]
		if variable >= ways {
			amount = -amount
		}
		for at, value := range open[variable%ways] {
			change[at] += amount * value
		}
	}
	if !allows(change, tight, 1) {
		return nil
	}
	return change
}
