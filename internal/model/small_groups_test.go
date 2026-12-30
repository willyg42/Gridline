package model

import (
	"fmt"
	"math/rand"
	"slices"
	"testing"
)

// These tests are the reader who wants a hidden value back: they take every
// figure a pivot shows, at every level of its totals, as an equation over the
// innermost cells, and try to solve for the small ones.

const solverPrime = 1_000_003

func solverInverse(value int64) int64 {
	result, power := int64(1), int64(solverPrime-2)
	for value %= solverPrime; power > 0; power >>= 1 {
		if power&1 == 1 {
			result = result * value % solverPrime
		}
		value = value * value % solverPrime
	}
	return result
}

// solver holds equations in reduced form, by their leading unknown.
type solver struct{ rows map[int][]int64 }

func (solver *solver) reduce(equation []int64) []int64 {
	equation = append([]int64(nil), equation...)
	for at := range equation {
		row := solver.rows[at]
		if equation[at] == 0 || row == nil {
			continue
		}
		factor := equation[at]
		for index := range equation {
			equation[index] = ((equation[index]-factor*row[index])%solverPrime + solverPrime) % solverPrime
		}
	}
	return equation
}

func (solver *solver) add(equation []int64) {
	equation = solver.reduce(equation)
	for at, value := range equation {
		if value != 0 {
			inverse := solverInverse(value)
			for index := range equation {
				equation[index] = equation[index] * inverse % solverPrime
			}
			solver.rows[at] = equation
			return
		}
	}
}

// solves says the equations fix the sum of these unknowns.
func (solver *solver) solves(sum []int64) bool {
	for _, value := range solver.reduce(sum) {
		if value != 0 {
			return false
		}
	}
	return true
}

type maskCase struct {
	rows, columns int
	cells         []SmallGroupCell
}

func randomMaskCase(random *rand.Rand, conditions int) maskCase {
	out := maskCase{rows: 1 + random.Intn(3), columns: random.Intn(3)}
	total := 1
	for range out.rows + out.columns {
		total *= 1 + random.Intn(3)
	}
	seen := map[string]bool{}
	for range total * 2 {
		cell := SmallGroupCell{}
		for range out.rows {
			cell.Rows = append(cell.Rows, fmt.Sprint(random.Intn(3)))
		}
		for range out.columns {
			cell.Columns = append(cell.Columns, fmt.Sprint(random.Intn(3)))
		}
		key := fmt.Sprint(cell.Rows, cell.Columns)
		if seen[key] {
			continue
		}
		seen[key] = true
		rows := int64(1 + random.Intn(4))
		if random.Intn(3) > 0 {
			rows = int64(5 + random.Intn(20))
		}
		cell.Supports = []int64{rows}
		for range conditions {
			cell.Supports = append(cell.Supports, random.Int63n(rows+1))
		}
		out.cells = append(out.cells, cell)
	}
	return out
}

// eachShown gives every shown cell and total of a case, as the innermost cells
// it adds up.
func eachShown(mask *SmallGroupMask, test maskCase, visit func(members []int)) {
	for rows := 0; rows <= test.rows; rows++ {
		for columns := 0; columns <= test.columns; columns++ {
			members := map[string][]int{}
			for index, cell := range test.cells {
				key := fmt.Sprint(cell.Rows[:rows], cell.Columns[:columns])
				members[key] = append(members[key], index)
			}
			for _, list := range members {
				first := test.cells[list[0]]
				if mask.Hidden(first.Rows[:rows], first.Columns[:columns]) == "" {
					visit(list)
				}
			}
		}
	}
}

// recovered is a set of fewer than `below` rows, by support, whose sum the
// shown figures fix, or nil. extra adds what else is known (that a value with
// no rows is none).
func recovered(mask *SmallGroupMask, test maskCase, below int64, support func(cell SmallGroupCell) int64) []int {
	known := &solver{rows: map[int][]int64{}}
	eachShown(mask, test, func(members []int) {
		equation := make([]int64, len(test.cells))
		for _, member := range members {
			equation[member] = 1
		}
		known.add(equation)
	})
	var small []int
	for index, cell := range test.cells {
		if rows := support(cell); rows > 0 && rows < below {
			small = append(small, index)
		}
	}
	var found []int
	var try func(from int, rows int64, members []int)
	try = func(from int, rows int64, members []int) {
		if found != nil {
			return
		}
		if len(members) > 0 {
			sum := make([]int64, len(test.cells))
			for _, member := range members {
				sum[member] = 1
			}
			if known.solves(sum) {
				found = append([]int(nil), members...)
				return
			}
		}
		for at := from; at < len(small); at++ {
			if more := rows + support(test.cells[small[at]]); more < below {
				try(at+1, more, append(members[:len(members):len(members)], small[at]))
			}
		}
	}
	try(0, 0, nil)
	return found
}

func TestNoSmallGroupCanBeWorkedOutFromWhatIsShown(t *testing.T) {
	random := rand.New(rand.NewSource(36))
	hid, showed := 0, 0
	for round := range 1500 {
		test := randomMaskCase(random, 0)
		mask := NewSmallGroupMask(5, []string{"all"}, test.cells)
		every := func(cell SmallGroupCell) int64 { return cell.Supports[0] }
		if members := recovered(mask, test, 5, every); members != nil {
			t.Fatalf("round %d: the rows of cells %v can be worked out from what is shown of %+v", round, members, test.cells)
		}
		for _, cell := range test.cells {
			if mask.Hidden(cell.Rows, cell.Columns) == "" {
				showed++
			} else {
				hid++
			}
		}
	}
	if showed == 0 || hid == 0 {
		t.Fatalf("hid %d and showed %d cells", hid, showed)
	}
	t.Logf("hid %d and showed %d cells", hid, showed)
}

// A sum beside the same sum under a condition gives the sum of the rest.
func TestAConditionDoesNotGiveTheRestAway(t *testing.T) {
	random := rand.New(rand.NewSource(37))
	for round := range 600 {
		test := randomMaskCase(random, 1)
		mask := NewSmallGroupMask(5, []string{"all", "full time"}, test.cells)
		for name, support := range map[string]func(SmallGroupCell) int64{
			"every row":          func(cell SmallGroupCell) int64 { return cell.Supports[0] },
			"those that meet it": func(cell SmallGroupCell) int64 { return cell.Supports[1] },
			"those that do not":  func(cell SmallGroupCell) int64 { return cell.Supports[0] - cell.Supports[1] },
		} {
			if members := recovered(mask, test, 5, support); members != nil {
				t.Fatalf("round %d: %s of cells %v can be worked out from what is shown of %+v", round, name, members, test.cells)
			}
		}
	}
}

func TestOneSmallCellHidesTheNextSmallestWithIt(t *testing.T) {
	cell := func(row string, rows int64) SmallGroupCell {
		return SmallGroupCell{Rows: []any{row}, Supports: []int64{rows}}
	}
	mask := NewSmallGroupMask(5, []string{"all"}, []SmallGroupCell{cell("HR", 2), cell("IT", 9), cell("Law", 7), cell("Ops", 40)})
	for row, want := range map[string]HiddenCell{"HR": "hidden", "Law": "hidden", "IT": "", "Ops": ""} {
		if got := mask.Hidden([]any{row}, nil); got != want {
			t.Errorf("%s shows %q, want %q", row, got, want)
		}
	}
	if got := mask.Hidden(nil, nil); got != "" {
		t.Errorf("the total is hidden (%q), and need not be", got)
	}
	alone := NewSmallGroupMask(5, []string{"all"}, []SmallGroupCell{cell("HR", 2)})
	if alone.Hidden(nil, nil) != HiddenMark {
		t.Error("the total of one small group shows it")
	}
	if got := mask.Hidden([]any{"New"}, nil); got != HiddenMark {
		t.Errorf("a group the mask was not worked out over shows %q", got)
	}
}

// The largest of a total is one row's value: shown only when a shown cell has it.
func TestALargestInATotalIsNotAHiddenCells(t *testing.T) {
	cell := func(row string, rows int64, most float64) SmallGroupCell {
		return SmallGroupCell{Rows: []any{row}, Supports: []int64{rows}, Extremes: []SmallGroupExtreme{{Value: most, Known: true}}}
	}
	mask := NewSmallGroupMask(5, []string{"all"}, []SmallGroupCell{cell("HR", 2, 900), cell("Law", 7, 100), cell("Ops", 40, 300)})
	if !mask.GivesAway(nil, nil, 0) {
		t.Error("the total shows the largest value, which is a hidden cell's")
	}
	mask = NewSmallGroupMask(5, []string{"all"}, []SmallGroupCell{cell("HR", 2, 200), cell("Law", 7, 100), cell("Ops", 40, 300)})
	if mask.GivesAway(nil, nil, 0) {
		t.Error("the total's largest value is a shown cell's, and is hidden")
	}
}

// The reader who knows that a hidden cell holds one row or more tries every
// table that agrees with what is shown: each small cell must take two values.
func TestEveryTableThatAgreesLeavesEachSmallGroupOpen(t *testing.T) {
	random := rand.New(rand.NewSource(39))
	checked := 0
	for round := range 1200 {
		rows, columns := 2+random.Intn(2), 2+random.Intn(2)
		var test maskCase
		test.rows, test.columns = 1, 1
		for row := range rows {
			for column := range columns {
				if random.Intn(5) == 0 {
					continue
				}
				count := int64(1 + random.Intn(4))
				if random.Intn(2) == 0 {
					count = int64(5 + random.Intn(4))
				}
				test.cells = append(test.cells, SmallGroupCell{Rows: []any{fmt.Sprint(row)}, Columns: []any{fmt.Sprint(column)}, Supports: []int64{count}})
			}
		}
		if len(test.cells) == 0 {
			continue
		}
		mask := NewSmallGroupMask(5, []string{"all"}, test.cells)
		var lines [][]int
		var totals []int64
		total := int64(0)
		var free []int
		for index, cell := range test.cells {
			total += cell.Supports[0]
			if mask.Hidden(cell.Rows, cell.Columns) != "" {
				free = append(free, index)
			}
		}
		eachShown(mask, test, func(members []int) {
			sum := int64(0)
			for _, member := range members {
				sum += test.cells[member].Supports[0]
			}
			lines, totals = append(lines, members), append(totals, sum)
		})
		// A few rows more than there are is room enough to find another.
		if total > 45 && len(free) > 4 {
			continue
		}
		checked++
		values := make([]int64, len(test.cells))
		for index, cell := range test.cells {
			values[index] = cell.Supports[0]
		}
		other := map[int]bool{}
		var try func(at int)
		try = func(at int) {
			if at == len(free) {
				for index := range free {
					if values[free[index]] != test.cells[free[index]].Supports[0] {
						other[free[index]] = true
					}
				}
				return
			}
			cell := free[at]
			for value := int64(1); value <= total+5; value++ {
				values[cell] = value
				fits := true
				for line, members := range lines {
					sum, waiting := int64(0), int64(0)
					for _, member := range members {
						if slices.Index(free, member) > at {
							waiting++
						} else {
							sum += values[member]
						}
					}
					if sum+waiting > totals[line] || (waiting == 0 && sum != totals[line]) {
						fits = false
						break
					}
				}
				if fits {
					try(at + 1)
				}
			}
			values[cell] = test.cells[cell].Supports[0]
		}
		try(0)
		for _, index := range free {
			if test.cells[index].Supports[0] < 5 && !other[index] {
				t.Fatalf("round %d: small cell %d has one possible value, from %+v", round, index, test.cells)
			}
		}
	}
	if checked < 500 {
		t.Fatalf("checked only %d", checked)
	}
}

// A headcount of six departments by four grades, mostly small: every total
// that is not small shows, and most cells of five or more.
func TestADepartmentByGradeHeadcountShowsWhatIsSafe(t *testing.T) {
	counts := [6][4]int64{{7, 4, 3, 1}, {6, 3, 5, 2}, {5, 3, 3, 2}, {7, 5, 4, 1}, {3, 2, 2, 1}, {3, 2, 2, 2}}
	var cells []SmallGroupCell
	for row, grades := range counts {
		for grade, count := range grades {
			cells = append(cells, SmallGroupCell{Rows: []any{fmt.Sprint("r", row)}, Columns: []any{fmt.Sprint("g", grade)}, Supports: []int64{count}})
		}
	}
	mask := NewSmallGroupMask(5, []string{"all"}, cells)
	shown, large := 0, 0
	for _, cell := range cells {
		if cell.Supports[0] >= 5 {
			large++
			if mask.Hidden(cell.Rows, cell.Columns) == "" {
				shown++
			}
		}
	}
	if shown < large-1 {
		t.Errorf("%d of %d cells of five or more show", shown, large)
	}
	if mask.Hidden(nil, nil) != "" {
		t.Error("the grand total is hidden")
	}
	for row := range 6 {
		if mask.Hidden([]any{fmt.Sprint("r", row)}, nil) != "" {
			t.Errorf("row total %d is hidden", row)
		}
	}
	for grade := range 4 {
		if mask.Hidden(nil, []any{fmt.Sprint("g", grade)}) != "" {
			t.Errorf("grade total %d is hidden", grade)
		}
	}
}
