package model

import (
	"fmt"
	"math/rand"
	"testing"
)

// Swapping rows and columns is one click on the same data, so it must hide the
// same cells: otherwise each layout fills in the other's.
func TestSwappingRowsAndColumnsHidesTheSameCells(t *testing.T) {
	random := rand.New(rand.NewSource(39))
	for trial := range 400 {
		rows, columns := 2+random.Intn(3), 2+random.Intn(3)
		var cells, swapped []SmallGroupCell
		for row := range rows {
			for column := range columns {
				count := int64(random.Intn(12))
				if count == 0 {
					continue
				}
				r, c := []any{fmt.Sprint("r", row)}, []any{fmt.Sprint("c", column)}
				cells = append(cells, SmallGroupCell{Rows: r, Columns: c, Supports: []int64{count}})
				swapped = append(swapped, SmallGroupCell{Rows: c, Columns: r, Supports: []int64{count}})
			}
		}
		if len(cells) == 0 {
			continue
		}
		mask, other := NewSmallGroupMask(5, []string{"all"}, cells), NewSmallGroupMask(5, []string{"all"}, swapped)
		for _, cell := range cells {
			// Every cell and total above it.
			for _, at := range [][2][]any{{cell.Rows, cell.Columns}, {cell.Rows, nil}, {nil, cell.Columns}, {nil, nil}} {
				if got, want := other.Hidden(at[1], at[0]) != "", mask.Hidden(at[0], at[1]) != ""; got != want {
					t.Fatalf("trial %d, %v: hidden swapped %v, as laid out %v", trial, at, got, want)
				}
			}
		}
	}
}
