package server

import (
	"context"
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// A value shown as a share is divided by a total: the grand total, its row's
// or its column's, or that of the group one level above its row or column
// ("% of parent row total"). A parent's total is the one its line shows: the
// group's own, or, where a Top N or value filter leaves rows out inside the
// group and its subtotal adds up the rows shown, that sum of them.

// shareTotals are the totals a pivot's shares divide by, each found by row
// and column labels.
type shareTotals struct {
	columnFields int
	// byColumns and byRow are a laid-out pivot's levels: by the first so many
	// row fields, under each column and in total.
	byColumns, byRow map[int]map[cellsKey][]any
	// groups are the whole subtotals of the outer row fields, at any depth,
	// under each column and ("") in total; columnGroups are each row's totals
	// over the columns of a group, by all but the innermost column field.
	groups, columnGroups map[cellsKey][]any
	// additive says which value columns add up, and tuples are the columns: an
	// Other row's total over a group of columns is found by adding up.
	additive []bool
	tuples   [][]any
}

// by is what the value at `at` of a cell is divided by. `tuple` is the cell's
// column, nil for the total column and in a pivot without column fields, and
// `own` its values: a total is all of itself.
func (totals shareTotals) by(kind string, at int, labels, tuple []any, own []any) any {
	depth, column := len(labels), ""
	if tuple != nil {
		column = labelKey(tuple)
	}
	// The grand total row's cell of the same column.
	across := func() []any {
		if tuple == nil && totals.columnFields > 0 {
			return totals.byRow[0][cellsKey{"", ""}]
		}
		return totals.byColumns[0][cellsKey{"", column}]
	}
	switch kind {
	case "percentOfGrand":
		if totals.columnFields > 0 {
			return cellAt(totals.byRow[0][cellsKey{"", ""}], at)
		}
		return cellAt(across(), at)
	case "percentOfColumn":
		return cellAt(across(), at)
	case "percentOfRow":
		if tuple != nil {
			return cellAt(totals.byRow[depth][cellsKey{labelKey(labels), ""}], at)
		}
	case "percentOfParentRow":
		switch {
		case depth == 1:
			return cellAt(across(), at)
		case depth > 1:
			return cellAt(totals.groups[cellsKey{labelKey(labels[:depth-1]), column}], at)
		}
	case "percentOfParentColumn":
		switch {
		case len(tuple) == 1:
			return cellAt(totals.byRow[depth][cellsKey{labelKey(labels), ""}], at)
		case len(tuple) > 1:
			return totals.overColumns(at, labels, tuple[:len(tuple)-1])
		}
	}
	return cellAt(own, at)
}

// overColumns is a row's total over the columns of a group (a year's months).
func (totals shareTotals) overColumns(at int, labels, group []any) any {
	row := labelKey(labels)
	if cells, found := totals.columnGroups[cellsKey{row, labelKey(group)}]; found {
		return cellAt(cells, at)
	}
	if at >= len(totals.additive) || !totals.additive[at] {
		return nil
	}
	sum, found := 0.0, false
	for _, tuple := range totals.tuples {
		if labelKey(tuple[:len(group)]) != labelKey(group) {
			continue
		}
		cell := cellAt(totals.byColumns[len(labels)][cellsKey{row, labelKey(tuple)}], at)
		if model.IsHidden(cell) {
			return model.HiddenMark
		}
		if value, ok := numericValue(cell); ok {
			sum, found = sum+value, true
		}
	}
	if !found {
		return nil
	}
	return sum
}

// shareOf is a cell's value as the share its kind asks for, nil when there is
// none, and hidden when either number is.
func (totals shareTotals) shareOf(kind string, at int, labels, tuple, own []any) any {
	return quotientOf(cellAt(own, at), totals.by(kind, at, labels, tuple, own))
}

func quotientOf(value, by any) any {
	if mark, hidden := hiddenOf(value, by); hidden {
		return mark
	}
	number, ok := numericValue(value)
	whole, byOK := numericValue(by)
	if !ok || !byOK || whole == 0 {
		return nil
	}
	return number / whole
}

// shareColumns are the shares among the values written: where each is, past
// the F/U columns before it, and its kind.
func shareColumns(values []model.PivotExportValue) []shareColumn {
	var shares []shareColumn
	at := 0
	for _, value := range values {
		if model.ShareKinds[value.Kind] {
			shares = append(shares, shareColumn{at, value.Kind})
		}
		at++
		if value.Flag != nil && value.Kind != "" {
			at++
		}
	}
	return shares
}

// valuesAt is each written column's value, or -1 for an F/U column.
func valuesAt(values []model.PivotExportValue, width int) []int {
	out := make([]int, 0, width)
	for index, value := range values {
		out = append(out, index)
		if value.Flag != nil && value.Kind != "" {
			out = append(out, -1)
		}
	}
	for len(out) < width {
		out = append(out, -1)
	}
	return out[:width]
}

// shareCells works out each value shown as a share of a total, in place, as
// the pivot shows it, for `rows` (the labels of every row written, the grand
// total's none). The totals are read before any cell changes.
func shareCells(shares []shareColumn, totals shareTotals, rows [][]any) {
	type quotient struct {
		cells []any
		at    int
		shown any
	}
	var found []quotient
	divide := func(labels, tuple, cells []any) {
		for _, share := range shares {
			if share.at >= len(cells) {
				continue
			}
			found = append(found, quotient{cells, share.at, totals.shareOf(share.kind, share.at, labels, tuple, cells)})
		}
	}
	for _, labels := range rows {
		key, depth := labelKey(labels), len(labels)
		if totals.columnFields == 0 {
			divide(labels, nil, totals.byColumns[depth][cellsKey{key, ""}])
			continue
		}
		for _, tuple := range totals.tuples {
			divide(labels, tuple, totals.byColumns[depth][cellsKey{key, labelKey(tuple)}])
		}
		divide(labels, nil, totals.byRow[depth][cellsKey{key, ""}])
	}
	for _, each := range found {
		if _, isTotal := each.cells[each.at].(totalCell); isTotal {
			each.cells[each.at] = totalCell{each.shown}
			continue
		}
		each.cells[each.at] = each.shown
	}
}

// otherParentShares are the Other line's shares of a parent, by their places
// in the line, worked out from `amounts`, the line before any value is shown as
// a share. Beside the outermost rows, Other's parent is the grand total; its
// share of a group of columns is of its own total over them.
func otherParentShares(shares []shareColumn, totals shareTotals, amounts []any, first, width int) map[int]any {
	out := map[int]any{}
	cellsAt := func(place int) []any {
		start := first + place*width
		if start+width > len(amounts) {
			return nil
		}
		return amounts[start : start+width]
	}
	row := []any{"\x00other"}
	key := labelKey(row)
	theirs := shareTotals{columnFields: totals.columnFields, tuples: totals.tuples, additive: totals.additive,
		byColumns: map[int]map[cellsKey][]any{0: totals.byColumns[0], 1: {}}, byRow: map[int]map[cellsKey][]any{0: totals.byRow[0], 1: {}}}
	for place, tuple := range totals.tuples {
		theirs.byColumns[1][cellsKey{key, labelKey(tuple)}] = cellsAt(place)
	}
	for _, share := range shares {
		if !model.ParentKinds[share.kind] {
			continue
		}
		set := func(place int, tuple []any) {
			cells := cellsAt(place)
			if cells == nil {
				return
			}
			var shown any
			if share.kind == "percentOfParentColumn" && tuple != nil {
				shown = quotientOf(cellAt(cells, share.at), theirs.overColumns(share.at, row, tuple[:len(tuple)-1]))
			} else {
				shown = theirs.shareOf(share.kind, share.at, row, tuple, cells)
			}
			out[first+place*width+share.at] = shown
		}
		if totals.columnFields == 0 {
			set(0, nil)
			continue
		}
		for place, tuple := range totals.tuples {
			set(place, tuple)
		}
		set(len(totals.tuples), nil)
	}
	return out
}

// asAmounts are the values with each share of a parent as its amount.
func asAmounts(values []model.PivotExportValue) []model.PivotExportValue {
	out := slices.Clone(values)
	for index := range out {
		if model.ParentKinds[out[index].Kind] {
			out[index].Kind = ""
		}
	}
	return out
}

// kindsOf are the ways the values written are shown.
func kindsOf(values []model.PivotExportValue) []string {
	var kinds []string
	for _, value := range values {
		if value.Kind != "" {
			kinds = append(kinds, value.Kind)
		}
	}
	return kinds
}

// readParents reads the totals a pivot's shares of a parent divide by that
// its own levels do not have, or says one is too large to read. `read` gives a
// level read already, and `depths` are the row fields its lines are by. `added` is how
// a compared table's totals add up the lines.
func (app application) readParents(ctx context.Context, provider any, ticket model.ExportTicket, added *comparedTotals, read func(levelKey) *pivotLines, depths []int) (*shareTotals, bool, error) {
	kinds := kindsOf(ticket.PivotOptions.Values)
	rowCount, columnCount := len(ticket.Pivot.Rows), len(ticket.Pivot.Columns)
	parents := &shareTotals{columnFields: columnCount, groups: map[cellsKey][]any{}, columnGroups: map[cellsKey][]any{}}
	add := func(into map[cellsKey][]any, lines *pivotLines, rows, columns int) {
		for _, line := range lines.lines {
			into[cellsKey{labelKey(line[:rows]), labelKey(line[rows : rows+columns])}] = line[rows+columns:]
		}
	}
	if slices.Contains(kinds, "percentOfParentRow") {
		// A group's total is that of every row of it, except where its
		// subtotal adds up the rows a Top N or value filter keeps.
		whole := ticket
		spec := *ticket.Pivot
		spec.RowRule = nil
		whole.Pivot = &spec
		layout := ticket.PivotOptions.Layout
		for depth := 1; depth < rowCount; depth++ {
			for _, columns := range slices.Compact([]bool{columnCount > 0, false}) {
				if !columns && columnCount > 0 && layout.HideGrandTotalColumn && layout.Order == nil {
					continue
				}
				lines := read(levelKey{depth, columns})
				if lines == nil {
					of := whole
					if depth <= rowsShownDepth(*ticket.Pivot) {
						of = ticket
					}
					level := levelTicket(of, depth, columns)
					var ok bool
					var err error
					if lines, _, _, ok, err = app.readLevel(ctx, provider, level, whole, added.forWhole(depth, columns)); err != nil || !ok {
						return nil, false, err
					}
				}
				across := 0
				if columns {
					across = columnCount
				}
				add(parents.groups, lines, depth, across)
			}
		}
	}
	if columnCount > 1 && slices.Contains(kinds, "percentOfParentColumn") {
		for _, depth := range depths {
			level := levelTicket(ticket, depth, true)
			level.TotalsLevel = true
			spec := *level.Pivot
			spec.Columns = spec.Columns[:columnCount-1]
			level.Pivot = &spec
			if level.PivotOptions.Compare != nil {
				compare := *level.PivotOptions.Compare
				compare.Columns = compare.Columns[:columnCount-1]
				level.PivotOptions.Compare = &compare
			}
			lines, _, _, ok, err := app.readLevel(ctx, provider, level, ticket, added.forParts(len(spec.Rows), columnCount-1))
			if err != nil || !ok {
				return nil, false, err
			}
			add(parents.columnGroups, lines, depth, columnCount-1)
		}
	}
	return parents, true, nil
}

// additiveColumns says which of the columns written are sums or counts.
func additiveColumns(ticket model.ExportTicket, width int) []bool {
	out := make([]bool, width)
	for at, index := range valuesAt(ticket.PivotOptions.Values, width) {
		if index >= 0 {
			out[at] = otherAddsUp(ticket, model.PivotExportValue{Measure: ticket.PivotOptions.Values[index].Measure})
		}
	}
	return out
}

// parentsText explains, in a file's record, what a share of a parent is of.
func parentsText(values []model.PivotExportValue) string {
	kinds := kindsOf(values)
	var parts []string
	if slices.Contains(kinds, "percentOfParentRow") {
		parts = append(parts, "a parent row total is the subtotal of the group one level above as its line shows it: of every row of the group, or, where a Top N or value filter leaves rows out inside it, of the rows shown; an outermost row is of the grand total")
	}
	if slices.Contains(kinds, "percentOfParentColumn") {
		parts = append(parts, "a parent column total is the row's total over the columns of the group one level above; an outermost column is of the row's total")
	}
	return strings.Join(parts, "; ")
}
