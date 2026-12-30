package server

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"math"
	"math/big"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// An Excel file of a pivot is laid out as the pivot is shown: its row fields
// down the side (each in a column of its own, the outer labels repeated so the
// sheet filters), its column fields across, a subtotal over (or under) each outer group,
// a grand total row and a total column, the totals in bold. Each subtotal is
// the warehouse's own summary of that group, so an average or a distinct count
// is right, and a value shown as a % of a target is the group's % of its
// target. Text files keep one line per cell, for other programs.
//
// The pivot is read once per level of totals: its cells, then the same pivot
// by fewer fields. Every level is bounded as the pivot on screen is; a pivot
// past that bound is written one line per cell instead, and the file's
// record says so.

// maximumLaidOutCells bounds the cells of a laid-out pivot.
const maximumLaidOutCells = model.MaximumLaidOutCells

// laidOutAs says a file of this format is the pivot laid out as it is shown,
// not one line per cell: an Excel file, or a text file of a pivot that shows
// values as a share of their group's total.
func laidOutAs(format string, ticket model.ExportTicket) bool {
	switch format {
	case "xlsx":
		return true
	case "csv", "tsv":
		return slices.ContainsFunc(ticket.PivotOptions.Values, func(value model.PivotExportValue) bool { return model.ParentKinds[value.Kind] })
	}
	return false
}

// totalCell marks a value of a subtotal or total line, written in bold.
type totalCell struct{ value any }

// pivotLines are one level of a pivot read in full: for each line, its row
// and column labels and its values.
type pivotLines struct {
	columns []model.ExportColumn
	lines   [][]any
	// others is how many rows the warehouse's Top N or value filter left
	// out, when it counted them; nil otherwise.
	others *int64
	// tied is how many of those a Top N left out only by label order.
	tied *int64
	// groupOthers is the same for each group, when the pivot has an Other row
	// in each.
	groupOthers []model.PivotGroupOther
	// leftOut is what a compared table has and these lines do not (leftOutOf).
	leftOut string
}

// openExportStream opens what a ticket exports, in the shape its format
// writes: a laid-out pivot for an Excel file, lines otherwise.
func (app application) openExportStream(ctx context.Context, provider any, ticket model.ExportTicket, format string) (model.ExportStream, [][2]string, error) {
	if ticket.Pivot == nil {
		return app.openTicketStream(ctx, provider, ticket)
	}
	if ticket.Pivot.HideSmall != nil {
		ctx = protectingOnce(ctx)
	}
	// Days of the week and months of the year are named in one line per cell.
	fields := append(append([]string(nil), ticket.Pivot.Rows...), ticket.Pivot.Columns...)
	if format != "xlsx" && laidOutAs(format, ticket) {
		// Shares of each group's total say nothing without the totals, so the
		// text file is written as the pivot is shown.
		laidTicket, notes, err := app.foldWholePeriods(ctx, provider, ticket, true)
		if err != nil {
			return nil, nil, err
		}
		laidTicket.FlagFields = append(append([]string(nil), ticket.Pivot.Rows...), ticket.Pivot.Columns...)
		laid, more, err := app.layOutPivot(ctx, provider, laidTicket)
		if err != nil {
			return nil, nil, err
		}
		if laid != nil {
			return laid, append(notes, more...), nil
		}
	}
	if format != "xlsx" {
		// One line per cell divides each share by the totals it reads first,
		// as the laid-out pivot does; with too many totals to read it leaves
		// the shares out, never writing their amounts.
		if slices.ContainsFunc(ticket.PivotOptions.Values, func(value model.PivotExportValue) bool { return model.ShareKinds[value.Kind] }) {
			stream, notes, ok, err := app.openShareLines(ctx, provider, ticket)
			if err != nil {
				return nil, nil, err
			}
			if ok {
				return withCalendarNames(stream, fields), notes, nil
			}
		}
		var left bool
		ticket.PivotOptions.Values, left = leftOutShares(ticket.PivotOptions.Values)
		stream, notes, err := app.openTicketStream(ctx, provider, ticket)
		if err != nil {
			return nil, nil, err
		}
		if left {
			notes = append(notes, [2]string{"Values", "A value shown as a share of a total is left out: an Excel file has the shares"})
		}
		return withCalendarNames(stream, fields), notes, nil
	}
	ticket.FlagFields = append(append([]string(nil), ticket.Pivot.Rows...), ticket.Pivot.Columns...)
	ticket, notes, err := app.foldWholePeriods(ctx, provider, ticket, true)
	if err != nil {
		return nil, nil, err
	}
	laid, more, err := app.layOutPivot(ctx, provider, ticket)
	if err != nil {
		return nil, nil, err
	}
	if laid != nil {
		return laid, append(append(notes, more...), chartNotes(ticket, laid)...), nil
	}
	// One line per cell has no columns before it to compare with.
	var plain, left bool
	ticket.PivotOptions.Values, plain = plainPreviousColumns(ticket.PivotOptions.Values)
	ticket.PivotOptions.Values, left = leftOutShares(ticket.PivotOptions.Values)
	stream, more, err := app.openPivotLines(ctx, provider, ticket, nil)
	if err != nil {
		return nil, nil, err
	}
	notes = append(notes, [2]string{"Layout", fmt.Sprintf("One line per cell: the pivot has more than %d cells to lay out", maximumLaidOutCells)})
	if plain {
		notes = append(notes, [2]string{"Values", "A value shown against the previous column or row is written as its values: one line per cell has no column or row before it"})
	}
	if left {
		notes = append(notes, [2]string{"Values", "A value shown as a share of a total is left out: one line per cell has no totals to divide by"})
	}
	if ticket.PivotOptions.Chart != nil {
		notes = append(notes, [2]string{"Chart", "Left out: a chart is drawn beside a pivot laid out as it is shown"})
	}
	return withCalendarNames(stream, fields), append(notes, more...), nil
}

// shareLines is a pivot written one line per cell with each value shown as a
// share of a total divided by that total, as the laid-out pivot divides
// (shareCells).
type shareLines struct {
	model.ExportStream
	// first is where the values start, after the row and column labels.
	first, rowCount int
	shares          []shareColumn
	totals          shareTotals
	// hidden counts the values of small groups written as marks.
	hidden *model.PivotHidden
}

// HiddenValues is how many of the values written are hidden.
func (lines *shareLines) HiddenValues() *model.PivotHidden { return lines.hidden }

// shareColumn is one share's place among a line's values, and its kind.
type shareColumn struct {
	at   int
	kind string
}

// openShareLines opens a pivot one line per cell with its shares worked
// out, or says it cannot: a level of totals too large to read.
func (app application) openShareLines(ctx context.Context, provider any, ticket model.ExportTicket) (model.ExportStream, [][2]string, bool, error) {
	// The totals cover the whole periods the lines do.
	ticket, folded, err := app.foldWholePeriods(ctx, provider, ticket, false)
	if err != nil {
		return nil, nil, false, err
	}
	rowCount, columnCount := len(ticket.Pivot.Rows), len(ticket.Pivot.Columns)
	lines := &shareLines{first: rowCount + columnCount, rowCount: rowCount}
	if small := ticket.Pivot.HideSmall; small != nil {
		lines.hidden = &model.PivotHidden{Below: small.Below}
	}
	ofCompared := false
	for at, value := range ticket.PivotOptions.Values {
		// One line per cell has no F/U columns (flagsOf has no fields).
		if model.ShareKinds[value.Kind] {
			ofCompared = ofCompared || value.Measure >= len(ticket.Pivot.Measures)
			lines.shares = append(lines.shares, shareColumn{at, value.Kind})
		}
	}
	wants := func(kinds ...string) bool {
		return slices.ContainsFunc(lines.shares, func(share shareColumn) bool { return slices.Contains(kinds, share.kind) })
	}
	// A share of the compared table's total is of the one the lines add up to.
	var added *comparedTotals
	if compare := ticket.PivotOptions.Compare; ofCompared && compare != nil && (comparedOwnRows(*ticket.Pivot, *compare) || sharesMonths(*ticket.Pivot, *compare)) {
		plain := ticket
		plain.PivotOptions.Values = nil
		leaf, _, _, ok, err := app.readLevel(ctx, provider, levelTicket(plain, rowCount, columnCount > 0), plain, nil)
		if err != nil || !ok {
			return nil, nil, false, err
		}
		if added, err = app.comparedTotalsOf(ctx, provider, plain, leaf); err != nil {
			return nil, nil, false, err
		}
	}
	parents, ok, err := app.readParents(ctx, provider, ticket, added, func(levelKey) *pivotLines { return nil }, []int{rowCount})
	if err != nil || !ok {
		return nil, nil, false, err
	}
	lines.totals = *parents
	lines.totals.byColumns, lines.totals.byRow = map[int]map[cellsKey][]any{}, map[int]map[cellsKey][]any{}
	totals := func(rows int, columns bool) (map[cellsKey][]any, bool, error) {
		level, _, _, ok, err := app.readLevel(ctx, provider, levelTicket(ticket, rows, columns), ticket, added.forLevel(rows, columns))
		if err != nil || !ok {
			return nil, false, err
		}
		across := 0
		if columns {
			across = columnCount
		}
		byLabels := make(map[cellsKey][]any, len(level.lines))
		for _, line := range level.lines {
			if len(line) >= rows+across {
				byLabels[cellsKey{labelKey(line[:rows]), labelKey(line[rows : rows+across])}] = line[rows+across:]
			}
		}
		return byLabels, true, nil
	}
	grand, ok, err := totals(0, false)
	if err != nil || !ok {
		return nil, nil, false, err
	}
	lines.totals.byRow[0], lines.totals.byColumns[0] = grand, grand
	if columnCount > 0 && rowCount > 0 && (wants("percentOfRow") || (columnCount == 1 && wants("percentOfParentColumn"))) {
		if lines.totals.byRow[rowCount], ok, err = totals(rowCount, false); err != nil || !ok {
			return nil, nil, false, err
		}
	}
	if columnCount > 0 && wants("percentOfColumn", "percentOfParentRow") {
		if lines.totals.byColumns[0], ok, err = totals(0, true); err != nil || !ok {
			return nil, nil, false, err
		}
	}
	stream, notes, err := app.openTicketStream(ctx, provider, ticket)
	if err != nil {
		return nil, nil, false, err
	}
	lines.ExportStream = stream
	return lines, append(folded, notes...), true, nil
}

// RuleCount passes on what a Top N or value filter did.
func (lines *shareLines) RuleCount() (model.RuleCount, bool) { return ruleCountOf(lines.ExportStream) }

func (lines *shareLines) Next() ([]any, bool, error) {
	row, ok, err := lines.ExportStream.Next()
	if !ok || err != nil {
		return row, ok, err
	}
	values := row[min(lines.first, len(row)):]
	// Each share divides the amounts read, before any of them changes.
	amounts := slices.Clone(values)
	var tuple []any
	if lines.first > lines.rowCount {
		tuple = row[lines.rowCount:lines.first]
	}
	for _, share := range lines.shares {
		if share.at >= len(values) {
			continue
		}
		values[share.at] = lines.totals.shareOf(share.kind, share.at, row[:lines.rowCount], tuple, amounts)
	}
	if lines.hidden != nil {
		for _, value := range values {
			lines.hidden.Add(value)
		}
	}
	return row, true, nil
}

// plainPreviousColumns writes values shown against the previous column as
// the values themselves, their headers saying so, and says whether any were.
func plainPreviousColumns(values []model.PivotExportValue) ([]model.PivotExportValue, bool) {
	out := slices.Clone(values)
	plain := false
	for index := range out {
		if !model.IsPreviousKind(out[index].Kind) {
			continue
		}
		plain = true
		name := out[index].Name
		if cut := strings.LastIndex(name, " ("); cut > 0 {
			name = name[:cut]
		}
		before := "column"
		if _, row := model.PreviousRowKinds[out[index].Kind]; row {
			before = "row"
		}
		out[index].Name = truncateRunes(name+" (values, not compared with the previous "+before+")", 80)
		out[index].Kind, out[index].CompareTo, out[index].Flag, out[index].Code = "", 0, nil, ""
	}
	return out, plain
}

// leafCount is how many rows of `depth` labels the tree holds.
func leafCount(group *rowGroup, depth int) int {
	count := 0
	for _, child := range group.children {
		if len(child.labels) == depth {
			count++
			continue
		}
		count += leafCount(child, depth)
	}
	return count
}

// otherName names the Other row as the pivot does, with the rows it holds
// when they are known: "Other (9,290 items)".
func otherName(items int) string {
	switch {
	case items < 0:
		return "Other"
	case items == 1:
		return "Other (1 item)"
	}
	return "Other (" + groupDigits(int64(items)) + " items)"
}

// keepRows leaves out the rows a Top N or value filter does not keep, by
// each row's total as written: whole rows across the pivot, or with a field
// that field's items within each item above it. A group left with no rows
// goes too. It gives how many rows are left out only by label order, their
// value being that of the last one kept.
func keepRows(root *rowGroup, keep model.PivotExportOrder, rowFields []string, value func(*rowGroup) (float64, bool)) int64 {
	tied := int64(0)
	depth := len(rowFields)
	if at := slices.Index(rowFields, keep.Field); keep.Field != "" && at >= 0 {
		depth = at + 1
	}
	ranked := func(members []*rowGroup) map[*rowGroup]bool {
		type scored struct {
			group *rowGroup
			value float64
		}
		var passing []scored
		for _, member := range members {
			if number, ok := value(member); ok && keep.Passes(number) {
				passing = append(passing, scored{member, number})
			}
		}
		sort.SliceStable(passing, func(i, j int) bool {
			if keep.Direction == "asc" {
				return passing[i].value < passing[j].value
			}
			return passing[i].value > passing[j].value
		})
		if keep.Limit > 0 && len(passing) > keep.Limit {
			for _, past := range passing[keep.Limit:] {
				if past.value == passing[keep.Limit-1].value {
					tied++
				}
			}
			passing = passing[:keep.Limit]
		}
		out := map[*rowGroup]bool{}
		for _, member := range passing {
			out[member.group] = true
		}
		return out
	}
	var at func(group *rowGroup, visit func(*rowGroup))
	at = func(group *rowGroup, visit func(*rowGroup)) {
		if len(group.labels) == depth-1 {
			visit(group)
			return
		}
		for _, child := range group.children {
			at(child, visit)
		}
	}
	allowed := map[*rowGroup]bool{}
	if keep.Field == "" {
		// Whole rows rank across the pivot.
		var members []*rowGroup
		at(root, func(parent *rowGroup) { members = append(members, parent.children...) })
		allowed = ranked(members)
	} else {
		at(root, func(parent *rowGroup) {
			for member := range ranked(parent.children) {
				allowed[member] = true
			}
		})
	}
	var prune func(group *rowGroup) bool
	prune = func(group *rowGroup) bool {
		if len(group.labels) == depth {
			return allowed[group]
		}
		children := group.children[:0]
		for _, child := range group.children {
			if prune(child) {
				children = append(children, child)
			}
		}
		group.children = children
		return len(children) > 0
	}
	prune(root)
	return tied
}

// cellsKey finds a laid-out pivot's cells by their row and column labels.
type cellsKey struct{ rows, columns string }

// valueCell is where a line has the value at `index` of those written, and how
// it is shown: a value marked F or U has its mark in the cell after it.
func valueCell(values []model.PivotExportValue, index int) (at int, kind string) {
	if index < 0 || index >= len(values) {
		return index, ""
	}
	for _, value := range values[:index] {
		at++
		if value.Flag != nil && value.Kind != "" {
			at++
		}
	}
	return at, values[index].Kind
}

// cellNumber is the number in one of a line's cells, a total's included.
func cellNumber(cells []any, at int) (float64, bool) { return numericValue(cellAt(cells, at)) }

// cellAt is the value in one of a line's cells, a total's included.
func cellAt(cells []any, at int) any {
	if at >= len(cells) {
		return nil
	}
	if total, ok := cells[at].(totalCell); ok {
		return total.value
	}
	return cells[at]
}

// leftOutShares writes each value shown as a share of a total blank, its
// header saying so, and says whether any were: never the amounts it was
// shown in place of.
func leftOutShares(values []model.PivotExportValue) ([]model.PivotExportValue, bool) {
	out := slices.Clone(values)
	left := false
	for index := range out {
		if !model.ShareKinds[out[index].Kind] {
			continue
		}
		left = true
		name := out[index].Name
		if cut := strings.LastIndex(name, " ("); cut > 0 {
			name = name[:cut]
		}
		out[index].Name = truncateRunes(name+" (left out: shares are written in an Excel file)", 80)
		out[index].Kind, out[index].Flag, out[index].Code = model.LeftOutKind, nil, ""
	}
	return out, left
}

// levelTicket is the ticket of the pivot by its first `rows` row fields and,
// when `columns`, all its column fields: the same on a compared table, whose
// fields are the pivot's, in the same order.
func levelTicket(ticket model.ExportTicket, rows int, columns bool) model.ExportTicket {
	// A subtotal of groups a Top N leaves rows out of adds up the rows it
	// keeps, as on screen: those rows are read, then added up.
	addUp := 0
	if rows > 0 && rows <= rowsShownDepth(*ticket.Pivot) {
		addUp, rows = rows, len(ticket.Pivot.Rows)
	}
	trim := func(spec model.PivotSpec) model.PivotSpec {
		spec.Rows = append([]string(nil), spec.Rows[:min(rows, len(spec.Rows))]...)
		if !columns {
			spec.Columns = nil
		}
		// A ranking rule picks rows of the full pivot; its totals are of what it kept.
		if rows < len(ticket.Pivot.Rows) {
			spec.RowRule = nil
		}
		return spec
	}
	level := ticket
	level.AddUpRows = addUp
	spec := trim(*ticket.Pivot)
	level.Pivot = &spec
	if ticket.PivotOptions.Compare != nil {
		compare := trim(*ticket.PivotOptions.Compare)
		level.PivotOptions.Compare = &compare
	}
	level.RowLimit = maximumLaidOutCells + 1
	level.TotalsLevel = rows < len(ticket.Pivot.Rows) || (!columns && len(ticket.Pivot.Columns) > 0)
	return level
}

// readLevel reads one level of the pivot in full, or reports it too large.
// The level with no fields at all, the grand total, is read as the pivot's
// own grand total, since a pivot needs a field.
func (app application) readLevel(ctx context.Context, provider any, ticket model.ExportTicket, grand model.ExportTicket, totals *levelTotals) (*pivotLines, [][2]string, string, bool, error) {
	if len(ticket.Pivot.Rows)+len(ticket.Pivot.Columns) == 0 {
		lines, err := app.readGrandLine(ctx, provider, grand, totals)
		return lines, nil, "", err == nil, err
	}
	stream, notes, err := app.openPivotLines(ctx, provider, ticket, totals)
	if err != nil {
		return nil, nil, "", false, err
	}
	defer stream.Close()
	read := &pivotLines{columns: stream.Columns()}
	for {
		row, ok, err := stream.Next()
		if err != nil {
			return nil, nil, "", false, err
		}
		if !ok {
			break
		}
		if len(read.lines) >= maximumLaidOutCells {
			return nil, nil, "", false, nil
		}
		read.lines = append(read.lines, append([]any(nil), row...))
	}
	if stream.Truncated() {
		return nil, nil, "", false, nil
	}
	if counter, ok := stream.(model.OtherCounter); ok {
		if count, counted := counter.OtherGroups(); counted && count >= 0 {
			read.others = &count
		}
	}
	if counter, ok := stream.(model.TieCounter); ok {
		if count, counted := counter.TiedPastLimit(); counted {
			read.tied = &count
		}
	}
	if counter, ok := stream.(model.GroupOtherCounter); ok {
		read.groupOthers = counter.OthersByGroup()
	}
	read.leftOut = leftOutOf(stream)
	return read, notes, stream.QueryID(), true, nil
}

// levelKey names one level of a laid-out pivot: its first `rows` row fields,
// across the column fields or not (their totals).
type levelKey struct {
	rows    int
	columns bool
}

// wantedLevels is the levels a laid-out pivot reads, its rows first: the
// lines it writes, and the totals it ranks them by.
//
// `others` is the depth of the groups that have an Other line of their own (0
// for none): their totals, and those of the rows they keep, are read whatever
// is written. `kinds` are the ways the values are shown: the totals a share
// divides by are read too, though a hidden total line is not written.
func wantedLevels(rowCount int, hasColumns bool, layout model.PivotExportLayout, others int, kinds ...string) []levelKey {
	wanted := []levelKey{{rowCount, hasColumns}}
	// Rows sorted by a value are ranked within their groups, and the groups
	// by their own totals, as on screen: those totals are read even when the
	// subtotal lines are not written. As one list the groups are not ranked.
	rankGroups := layout.Order != nil && !(layout.Flat && layout.HideSubtotals)
	// Ranked by their totals across the columns, rows need the total column
	// even when it is not written.
	totals := hasColumns && (!layout.HideGrandTotalColumn || (layout.Order != nil && len(layout.Order.Column) == 0))
	if !layout.HideSubtotals || rankGroups {
		for depth := 1; depth < rowCount; depth++ {
			wanted = append(wanted, levelKey{depth, hasColumns})
			if totals {
				wanted = append(wanted, levelKey{depth, false})
			}
		}
	}
	if totals {
		wanted = append(wanted, levelKey{rowCount, false})
	}
	if others > 0 {
		for depth := others; depth <= others+1; depth++ {
			for _, level := range []levelKey{{depth, hasColumns}, {depth, false}} {
				if !slices.Contains(wanted, level) {
					wanted = append(wanted, level)
				}
			}
		}
	}
	if !layout.HideGrandTotalRow && rowCount > 0 {
		wanted = append(wanted, levelKey{0, hasColumns})
		if hasColumns && !layout.HideGrandTotalColumn {
			wanted = append(wanted, levelKey{0, false})
		}
	}
	need := func(level levelKey) {
		if !slices.Contains(wanted, level) {
			wanted = append(wanted, level)
		}
	}
	for _, kind := range kinds {
		switch kind {
		case "percentOfGrand":
			need(levelKey{0, false})
		case "percentOfColumn", "percentOfParentRow":
			need(levelKey{0, hasColumns})
			if totals {
				need(levelKey{0, false})
			}
		case "percentOfRow", "percentOfParentColumn":
			if !hasColumns {
				continue
			}
			for _, level := range slices.Clone(wanted) {
				if level.columns {
					need(levelKey{level.rows, false})
				}
			}
		}
	}
	return wanted
}

// layOutPivot builds the laid-out sheet, or gives nil when the pivot is too
// large to lay out.
func (app application) layOutPivot(ctx context.Context, provider any, ticket model.ExportTicket) (model.ExportStream, [][2]string, error) {
	rowFields, columnFields := ticket.Pivot.Rows, ticket.Pivot.Columns
	layout := ticket.PivotOptions.Layout
	hasColumns := len(columnFields) > 0
	levels := map[levelKey]*pivotLines{}
	var notes [][2]string
	var queryID string
	var totals *comparedTotals
	read := func(rows int, columns bool) (bool, error) {
		ticketOf := levelTicket(ticket, rows, columns)
		lines, more, id, ok, err := app.readLevel(ctx, provider, ticketOf, ticket, totals.forLevel(len(ticketOf.Pivot.Rows), columns))
		if err != nil || !ok {
			return ok, err
		}
		levels[levelKey{rows, columns}] = lines
		if rows == len(rowFields) && columns == hasColumns {
			notes, queryID = more, id
		}
		return true, nil
	}
	wanted := wantedLevels(len(rowFields), hasColumns, layout, ticket.Pivot.OtherLevel(), kindsOf(ticket.PivotOptions.Values)...)
	for index, level := range wanted {
		if ok, err := read(level.rows, level.columns); err != nil || !ok {
			return nil, nil, err
		}
		if index == 0 {
			// The lines read first; a compared table's totals may add them up.
			var err error
			if totals, err = app.comparedTotalsOf(ctx, provider, ticket, levels[level]); err != nil {
				return nil, nil, err
			}
		}
	}
	leaf := levels[wanted[0]]
	values := len(leaf.columns) - len(rowFields) - len(columnFields)
	if values < 0 {
		return nil, nil, fmt.Errorf("a pivot export line is shorter than its fields")
	}
	var depths []int
	for _, level := range wanted {
		if level.columns {
			depths = append(depths, level.rows)
		}
	}
	parents, ok, err := app.readParents(ctx, provider, ticket, totals, func(level levelKey) *pivotLines { return levels[level] }, depths)
	if err != nil || !ok {
		return nil, nil, err
	}
	laid := buildLayout(ticket, levels[wanted[0]], func(rows int, columns bool) *pivotLines { return levels[levelKey{rows, columns}] }, values, parents)
	laid.QueryText = queryID
	laid.LeftOutOfCompare = leaf.leftOut
	return laid, notes, nil
}

// chartNotes says in the Provenance sheet what chart the file draws, or why
// the chart shown with the pivot is left out.
func chartNotes(ticket model.ExportTicket, stream model.ExportStream) [][2]string {
	chart := ticket.PivotOptions.Chart
	if chart == nil {
		return nil
	}
	laid, ok := stream.(*model.SliceExportStream)
	if ok && laid.Chart == nil && len(ticket.Pivot.Rows) == 1 && slices.Contains([]string{"pie", "donut"}, chart.Type) && chartsPreviousColumn(ticket) {
		return [][2]string{{"Chart", "Left out: a " + strings.ToLower(chart.Name()) + " chart draws each row's total, and a change from the previous column has none"}}
	}
	if !ok || laid.Chart == nil {
		return [][2]string{{"Chart", "Left out: a chart is drawn beside a pivot with one row field, or a line chart beside one with two row fields and no column fields"}}
	}
	var names, lines []string
	for _, series := range laid.Chart.Series {
		if series.Line {
			lines = append(lines, series.Name)
		} else {
			names = append(names, series.Name)
		}
	}
	where := "beside"
	if len(laid.Header) > chartBelowColumns {
		where = "below"
	}
	category := laid.Header[laid.Chart.Category].Header
	text := fmt.Sprintf("%s chart of %s by %s", chart.Name(), laid.Header[laid.Chart.Series[0].Column].Header, category)
	if laid.Chart.Grouped {
		if len(names) > 1 {
			text = fmt.Sprintf("%s chart of %s by %s, a line of each for each %s (up to %d lines)", chart.Name(), strings.Join(names, " and "), category, laid.Header[0].Header, maximumChartSeries)
		} else {
			text += fmt.Sprintf(", a line for each %s (up to %d)", laid.Header[0].Header, maximumChartSeries)
		}
	} else if laid.Chart.Switched {
		// Rows and columns switched: the column labels along the axis.
		value := strings.TrimPrefix(laid.Header[laid.Chart.Series[0].Column].Header, names[0]+" · ")
		across := joinedNames(names)
		if len(names) > 3 {
			across = names[0] + " to " + names[len(names)-1]
		}
		text = fmt.Sprintf("%s chart of %s across %s, a series for each %s (up to %d)", chart.Name(), value, across, category, maximumChartSeries)
	} else if len(names) > 1 {
		text = fmt.Sprintf("%s chart by %s, a series for each of %s", chart.Name(), category, strings.Join(names, ", "))
	}
	if len(lines) > 0 {
		drawn := " as lines"
		if len(lines) == 1 {
			drawn = " as a line"
		}
		if chart.Type == "line" {
			text += ", also plotting " + strings.Join(lines, ", ")
		} else {
			text += ", with " + strings.Join(lines, ", ") + drawn
		}
		if laid.Chart.Secondary {
			text += " on a second axis at the right"
		}
	}
	if laid.Chart.Target != nil {
		text += ", and a dashed target line at " + targetText(*laid.Chart.Target, laid.Header[laid.Chart.Series[0].Column])
	}
	switch {
	case laid.Chart.Switched:
		text += ", " + where + " the pivot, rows and columns switched as on screen; its values are copied into the chart, so it does not follow edits to the sheet"
	case laid.Chart.Sorted:
		text += ", " + where + " the pivot, largest first as on screen; its values are copied into the chart, so it does not follow edits to the sheet"
	case groupedCopied(laid):
		text += ", " + where + " the pivot, its months in date order; its values are copied into the chart, as the sheet's rows run in the pivot's ranked order, so it does not follow edits to the sheet"
	default:
		text += ", " + where + " the pivot, drawn from its cells"
	}
	if laid.Chart.Trendline {
		text += "; a trendline is drawn through each series"
		if len(laid.Chart.Partial) > 0 {
			text += ", the partial periods left out of it, so it is copied into the chart and does not follow edits to the sheet"
		}
	}
	notes := [][2]string{{"Chart", text}}
	var left []string
	if chart.Target != nil && laid.Chart.Target == nil {
		left = append(left, "the target line, which a "+strings.ToLower(chart.Name())+" chart in a file cannot draw")
	}
	if len(chart.Lines) > 0 && len(lines) == 0 && !laid.Chart.Grouped {
		left = append(left, "the values drawn as lines, which are not written")
	}
	if missing := groupedLeftOut(laid); len(missing) > 0 {
		left = append(left, "the lines of "+joinedNames(missing)+", past the "+strconv.Itoa(maximumChartSeries)+" lines a chart draws")
	}
	if len(left) > 0 {
		notes = append(notes, [2]string{"Chart", "Left out: " + strings.Join(left, "; ")})
	}
	return notes
}

// headline pairs each numeric value column with its grand total; signed
// marks the columns that are differences (a rise reads "+").
func headline(columns []model.ExportColumn, totals []any, signed []bool) []model.ExportHeadline {
	var out []model.ExportHeadline
	for index, total := range totals {
		if index >= len(columns) {
			break
		}
		if value, ok := headlineNumber(total); ok {
			out = append(out, model.ExportHeadline{Column: columns[index], Value: value, Signed: index < len(signed) && signed[index], At: index})
		} else if mark, hidden := hiddenOf(total); hidden {
			out = append(out, model.ExportHeadline{Column: columns[index], At: index, Hidden: string(mark)})
		}
	}
	return out
}

// wholeMoneyFrom is the amount from which cents are noise (largeMoneyFrom in
// web/app/pivot-grid.js).
const wholeMoneyFrom = 1_000_000

// withWholeMoney are a pivot's value columns, those of money left on Automatic
// without cents when every amount in them is a million or more, as the pivot
// shows them. The cells keep the exact amounts. A difference between two
// values reads as the value itself does.
func withWholeMoney(leaf *pivotLines, first int, values []model.PivotExportValue) []model.ExportColumn {
	columns := slices.Clone(leaf.columns[first:])
	large := func(at int) bool {
		found := false
		for _, line := range leaf.lines {
			if number, ok := numericValue(line[first+at]); ok && number != 0 {
				if math.Abs(number) < wholeMoneyFrom {
					return false
				}
				found = true
			}
		}
		return found
	}
	automatic := func(at int) bool {
		return at < len(columns) && columns[at].Type == "currency" && columns[at].Format == ""
	}
	if len(values) == 0 {
		for at := range columns {
			if automatic(at) && large(at) {
				columns[at].Format = wholeMoneyCode
			}
		}
		return columns
	}
	whole := map[int]bool{}
	place := make([]int, len(values))
	next := 0
	for index, value := range values {
		place[index] = next
		next++
		if value.Flag != nil && value.Kind != "" {
			next++
		}
		if (value.Kind == "" || model.IsPreviousKind(value.Kind)) && automatic(place[index]) && large(place[index]) {
			whole[value.Measure] = true
		}
	}
	for index, value := range values {
		if whole[value.Measure] && automatic(place[index]) {
			columns[place[index]].Format = wholeMoneyCode
		}
	}
	return columns
}

const wholeMoneyCode = `"$"#,##0`

// largestShares are a total's values, each share of it that is always 100%
// (those of `kind`, and those of the parent `alike`, when each part's parent
// is this total) given as its largest part instead: `parts` are the total's
// cells by their names. A share with no parts is left out, as is one of a
// parent that is some other total.
func largestShares(items func(cells []any) []model.ExportHeadline, cells []any, values []model.PivotExportValue, kind, alike string, only bool, parts func(yield func(name string, cells []any))) []model.ExportHeadline {
	cells = slices.Clone(cells)
	largest := map[int]string{}
	at := 0
	for _, value := range values {
		if (value.Kind == kind || value.Kind == alike) && at < len(cells) {
			most := math.Inf(-1)
			cells[at] = nil
			if value.Kind == alike && !only {
				at++
				continue
			}
			parts(func(name string, part []any) {
				if at < len(part) {
					if model.IsHidden(part[at]) {
						// Which part is the largest is not known then.
						most, cells[at] = math.Inf(1), nil
						delete(largest, at)
					}
					if share, ok := headlineNumber(part[at]); ok && share > most {
						most, cells[at], largest[at] = share, share, name
					}
				}
			})
		}
		at++
		if value.Flag != nil && value.Kind != "" {
			at++
		}
	}
	var out []model.ExportHeadline
	for index := range cells {
		// One value at a time, so each keeps its place among the columns.
		one := make([]any, len(cells))
		one[index] = cells[index]
		for _, item := range items(one) {
			item.Largest = largest[index]
			out = append(out, item)
		}
	}
	return out
}

// withoutShares is a grand total's cells with each share's left out: the
// grand total of a share is always 100%, which says nothing in a message.
func withoutShares(cells []any, values []model.PivotExportValue) []any {
	out := slices.Clone(cells)
	at := 0
	for _, value := range values {
		if model.ShareKinds[value.Kind] && at < len(out) {
			out[at] = nil
		}
		at++
		if value.Flag != nil && value.Kind != "" {
			at++
		}
	}
	return out
}

// differenceColumns says which written value columns are a difference from
// another value (not a share of it), in the order written: a value, then its
// F/U column when it has one.
func differenceColumns(values []model.PivotExportValue) []bool {
	var out []bool
	for _, value := range values {
		kind := model.BaseKind(value.Kind)
		out = append(out, kind == "diffFromValue" || kind == "percentDiffFromValue")
		if value.Flag != nil && value.Kind != "" {
			out = append(out, false)
		}
	}
	return out
}

func headlineNumber(value any) (float64, bool) {
	switch number := value.(type) {
	case float64:
		return number, !math.IsNaN(number) && !math.IsInf(number, 0)
	case float32:
		return float64(number), true
	case int64:
		return float64(number), true
	case int:
		return float64(number), true
	case json.Number:
		parsed, err := number.Float64()
		return parsed, err == nil
	case string:
		parsed, err := strconv.ParseFloat(number, 64)
		return parsed, err == nil
	}
	return 0, false
}

// targetText is a chart's target as its value column reads: a percentage,
// or the number.
func targetText(target float64, column model.ExportColumn) string {
	if strings.Contains(column.Format, "%") || column.Type == "percent" {
		return strconv.FormatFloat(target*100, 'f', -1, 64) + "%"
	}
	text := compactNumber(target)
	if column.Type == "currency" {
		if strings.HasPrefix(text, "-") {
			return "-$" + text[1:]
		}
		return "$" + text
	}
	return text
}

// compactNumber is a number in thousands to trillions as an axis reads it
// (6T, 2.5M, 950), to one decimal place.
func compactNumber(value float64) string {
	magnitude := math.Abs(value)
	for _, unit := range []struct {
		size   float64
		suffix string
	}{{1e12, "T"}, {1e9, "B"}, {1e6, "M"}, {1e3, "K"}} {
		if magnitude >= unit.size {
			return strconv.FormatFloat(math.Round(value/unit.size*10)/10, 'f', -1, 64) + unit.suffix
		}
	}
	return strconv.FormatFloat(value, 'f', -1, 64)
}

// maximumChartSeries is how many series a chart in a file draws, as on screen.
const maximumChartSeries = 8

// layoutChart plans the chart a workbook draws beside the laid-out pivot:
// the row labels against the plotted value's columns, one series for each
// column label (a pie or donut plots the row totals). `slots` gives each
// header column's value column, and whether it is a total, or -1. A column left
// out of the file (blankChanges) has none.
func layoutChart(ticket model.ExportTicket, header []model.ExportColumn, slots []chartSlot) *model.ExportChart {
	chart := ticket.PivotOptions.Chart
	if chart == nil {
		return nil
	}
	if len(ticket.Pivot.Rows) == 2 {
		return groupedChart(ticket, header, slots)
	}
	if len(ticket.Pivot.Rows) != 1 {
		return nil
	}
	// A value's column among the leaf's value columns: each F/U column of a
	// value before it comes in between.
	columnOf := func(value int) int {
		column := value
		for index := 0; index < value && index < len(ticket.PivotOptions.Values); index++ {
			if written := ticket.PivotOptions.Values[index]; written.Flag != nil && written.Kind != "" {
				column++
			}
		}
		return column
	}
	wanted := columnOf(chart.Value)
	plan := &model.ExportChart{Type: chart.Type, Title: chart.Title, Category: 0, Sorted: chart.Sorted && chart.Type != "line", Area: chart.Type == "line" && chart.Area, XTitle: chart.XTitle, YTitle: chart.YTitle, Labels: chart.Labels, CategoryField: ticket.Pivot.Rows[0], ChartLook: chart.ChartLook}
	if chart.Target != nil && chartDrawsTarget(chart.Type) {
		target := *chart.Target
		plan.Target = &target
	}
	pie := chart.Type == "pie" || chart.Type == "donut"
	if chartsPreviousColumn(ticket) {
		// No row has a total to rank it by, or to draw a slice of.
		if pie {
			return nil
		}
		plan.Sorted = false
	}
	var total *model.ExportChartSeries
	for index, slot := range slots {
		if slot.value != wanted {
			continue
		}
		// Named for its column label alone, unless other values are plotted
		// too, when it is "Midwest · Sum of Net sales", as on screen.
		name := header[index].Header
		if header[index].Above != "" && len(chart.Lines) == 0 {
			name = header[index].Above
		}
		series := model.ExportChartSeries{Name: name, Column: index}
		if slot.total {
			total = &model.ExportChartSeries{Name: strings.TrimPrefix(header[index].Header, header[index].Above+" · "), Column: index}
			continue
		}
		plan.Series = append(plan.Series, series)
	}
	if plan.Sorted && total != nil {
		// Ranked by each row's total, as the chart on screen ranks them.
		column := total.Column
		plan.OrderBy = &column
	}
	if pie {
		// One slice per row: the row totals, or the only column there is.
		if total != nil {
			plan.Series = []model.ExportChartSeries{*total}
		} else if len(plan.Series) > 1 {
			plan.Series = plan.Series[:1]
		}
	}
	// Values drawn as lines over the bars, each of its columns a line.
	var lines []model.ExportChartSeries
	for _, value := range chart.Lines {
		column := columnOf(value)
		for index, slot := range slots {
			if slot.value == column && !slot.total {
				lines = append(lines, model.ExportChartSeries{Name: header[index].Header, Column: index, Line: true})
			}
		}
	}
	// Each column label kept has its bar and a line of each value drawn as
	// one, so the bars and lines cover the same columns.
	room := maximumChartSeries - min(len(lines), maximumChartSeries/2)
	if len(lines) > 0 && len(ticket.Pivot.Columns) > 0 {
		room = max(1, maximumChartSeries/(1+len(chart.Lines)))
	}
	// Switched, the columns run along the axis, as many as a chart has
	// categories, and each row is a series of its own.
	if chart.Switched && !pie && len(lines) == 0 && len(ticket.Pivot.Columns) > 0 {
		plan.Switched = true
		plan.Sorted = false
		plan.OrderBy = nil
		room = maximumChartCategories
	}
	if len(plan.Series) > room {
		// Periods as columns keep the latest, as the chart on screen does.
		if columns := ticket.Pivot.Columns; len(columns) > 0 && model.IsPeriodField(columns[len(columns)-1]) {
			plan.Series = plan.Series[len(plan.Series)-room:]
		} else {
			plan.Series = plan.Series[:room]
		}
	}
	if len(plan.Series) == 0 {
		return nil
	}
	if len(ticket.Pivot.Columns) > 0 {
		kept := map[string]bool{}
		for _, series := range plan.Series {
			kept[header[series.Column].Above] = true
		}
		var shown []model.ExportChartSeries
		for _, line := range lines {
			if kept[header[line.Column].Above] {
				shown = append(shown, line)
			}
		}
		lines = shown
	}
	// A switched chart has no lines, and may hold more columns than series.
	lines = lines[:min(len(lines), max(0, maximumChartSeries-len(plan.Series)))]
	placeSeries(header, plan.Series, lines)
	plan.Series = append(plan.Series, lines...)
	// The lines on an axis of their own, as on screen: not for a stacked or
	// horizontal bar chart, which draw them on the one axis.
	plan.Secondary = chart.Secondary && len(lines) > 0 && (chart.Type == "bar" || (chart.Type == "line" && !chart.Area))
	return plan
}

// comparesPeriods says a bar chart sets an earlier period beside a later one
// of the same value, which is written with the change between each pair
// (periodChanges in web/app/chart-view.js).
func comparesPeriods(ticket model.ExportTicket, chart *model.ExportChart, fields []string, acrossOf func(int) []any) bool {
	if chart.Type != "bar" && chart.Type != "horizontal_bar" || chart.Grouped || chart.Switched || len(chart.Series) != 2 || len(fields) != 1 {
		return false
	}
	if _, bucket := model.SplitDimension(fields[0]); !slices.Contains([]string{"day", "week", "month", "quarter", "year"}, bucket) {
		return false
	}
	options := ticket.PivotOptions
	if value := options.Chart.Value; value >= 0 && value < len(options.Values) && options.Values[value].Kind != "" {
		return false
	}
	before, after := chart.Series[0], chart.Series[1]
	if before.Line || after.Line {
		return false
	}
	from, to := acrossOf(before.Column), acrossOf(after.Column)
	return len(from) == 1 && len(to) == 1 && from[0] != nil && to[0] != nil && csvValue(from[0]) < csvValue(to[0])
}

// chartPeriods names the periods across the columns that a chart covers, for
// its default title, as on screen (chartPeriods in web/app/chart-view.js).
func chartPeriods(fields []string, tuples [][]any) string {
	if len(fields) != 1 {
		return ""
	}
	if _, bucket := model.SplitDimension(fields[0]); !slices.Contains([]string{"week", "month", "quarter", "year"}, bucket) {
		return ""
	}
	var names []string
	for _, tuple := range tuples {
		if len(tuple) != 1 || tuple[0] == nil {
			continue
		}
		if name := periodLabel(tuple[0], fields[0]); !slices.Contains(names, name) {
			names = append(names, name)
		}
	}
	if len(names) > 2 {
		return names[0] + " – " + names[len(names)-1]
	}
	return strings.Join(names, " and ")
}

// chartsPreviousColumn says the chart's value is a change from the previous
// column, which has no row totals.
func chartsPreviousColumn(ticket model.ExportTicket) bool {
	chart, values := ticket.PivotOptions.Chart, ticket.PivotOptions.Values
	if chart == nil || len(ticket.Pivot.Columns) == 0 || chart.Value < 0 || chart.Value >= len(values) {
		return false
	}
	_, change := model.PreviousColumnKinds[values[chart.Value].Kind]
	return change
}

// blankChanges are the columns of a laid-out pivot, by their place in its
// header, that a value shown against the previous column would leave blank in
// every row: its own, and its F or U, in the first column and in the total,
// which have no column before them. The file leaves them out, as the grid does
// (measuresUnder in web/pivot-model.js): not where the column would have
// nothing left, nor in the only column, so that each value is somewhere.
func blankChanges(values []model.PivotExportValue, rowCount, width, columns int, total bool) map[int]bool {
	var changes []int
	at := 0
	for _, value := range values {
		_, change := model.PreviousColumnKinds[value.Kind]
		if change {
			changes = append(changes, at)
		}
		at++
		if value.Flag != nil && value.Kind != "" {
			if change {
				changes = append(changes, at)
			}
			at++
		}
	}
	blank := map[int]bool{}
	if at != width || len(changes) == width {
		return blank
	}
	for _, change := range changes {
		if columns > 1 {
			blank[rowCount+change] = true
		}
		if total {
			blank[rowCount+columns*width+change] = true
		}
	}
	return blank
}

// leaveOutColumns takes columns out of a laid-out pivot: from its header and
// its lines, and from the places that name the columns after them.
func leaveOutColumns(laid *model.SliceExportStream, blank map[int]bool) {
	if len(blank) == 0 {
		return
	}
	place := make([]int, len(laid.Header))
	next := 0
	for at := range place {
		place[at] = next
		if !blank[at] {
			next++
		}
	}
	header := make([]model.ExportColumn, 0, next)
	for at, column := range laid.Header {
		if !blank[at] {
			header = append(header, column)
		}
	}
	laid.Header = header
	for index, row := range laid.Rows {
		kept := make([]any, 0, next)
		for at, cell := range row {
			if !blank[at] {
				kept = append(kept, cell)
			}
		}
		laid.Rows[index] = kept
	}
	cells := func(marked map[[2]int]bool) map[[2]int]bool {
		if marked == nil {
			return nil
		}
		moved := make(map[[2]int]bool, len(marked))
		for cell, value := range marked {
			if !blank[cell[1]] {
				moved[[2]int{cell[0], place[cell[1]]}] = value
			}
		}
		return moved
	}
	laid.PartialCells = cells(laid.PartialCells)
	for value, columns := range laid.ValueColumns {
		var kept []int
		for _, at := range columns {
			if !blank[at] {
				kept = append(kept, place[at])
			}
		}
		laid.ValueColumns[value] = kept
	}
	for _, row := range laid.Kept {
		for index := range row.Items {
			row.Items[index].At = place[row.Items[index].At]
		}
	}
	if chart := laid.Chart; chart != nil {
		// Its series are none of the columns left out (layoutChart).
		for index := range chart.Series {
			chart.Series[index].Column = place[chart.Series[index].Column]
		}
		if chart.OrderBy != nil {
			column := place[*chart.OrderBy]
			chart.OrderBy = &column
		}
		chart.Partial = cells(chart.Partial)
	}
}

// placeSeries gives a chart's series their places on screen, where each column
// label's bar is followed by its lines. A first column whose change is left
// out has a line fewer.
func placeSeries(header []model.ExportColumn, series, lines []model.ExportChartSeries) {
	place := 0
	for at := range series {
		series[at].Place = place
		place++
		for line := range lines {
			if header[lines[line].Column].Above == header[series[at].Column].Above {
				lines[line].Place = place
				place++
			}
		}
	}
}

// groupedChart is the line chart of a pivot of two row fields and no column
// fields, such as Region then Month: as on screen, a line for each region
// across the months, of the chart's value. Other charts of such a pivot
// plot each region and month as a bar of its own, which a file does not draw.
func groupedChart(ticket model.ExportTicket, header []model.ExportColumn, slots []chartSlot) *model.ExportChart {
	chart := ticket.PivotOptions.Chart
	if chart.Type != "line" || len(ticket.Pivot.Columns) > 0 {
		return nil
	}
	// The chart's value, then each value also plotted: a line of each for
	// every region, as on screen.
	columnOf := func(value int) int {
		column := value
		for index := 0; index < value && index < len(ticket.PivotOptions.Values); index++ {
			if written := ticket.PivotOptions.Values[index]; written.Flag != nil && written.Kind != "" {
				column++
			}
		}
		return column
	}
	plan := &model.ExportChart{Type: chart.Type, Title: chart.Title, Category: 1, Grouped: true, XTitle: chart.XTitle, YTitle: chart.YTitle, Labels: chart.Labels, GroupField: ticket.Pivot.Rows[0], CategoryField: ticket.Pivot.Rows[1], ChartLook: chart.ChartLook}
	for _, value := range append([]int{chart.Value}, chart.Lines...) {
		wanted := columnOf(value)
		for index, slot := range slots {
			if slot.value == wanted && !slot.total {
				plan.Series = append(plan.Series, model.ExportChartSeries{Name: header[index].Header, Column: index})
			}
		}
	}
	if len(plan.Series) == 0 {
		return nil
	}
	plan.Series = plan.Series[:min(len(plan.Series), maximumChartSeries)]
	if chart.Target != nil && chartDrawsTarget(chart.Type) {
		target := *chart.Target
		plan.Target = &target
	}
	return plan
}

// chartDrawsTarget says a file's chart of this type can draw a target line:
// a line across the value axis of an upright bar, stacked bar or line chart.
func chartDrawsTarget(chartType string) bool {
	return chartType == "bar" || chartType == "stacked_bar" || chartType == "line"
}

// chartBelowColumns is the widest pivot a file's chart is drawn beside; a
// wider one has its chart below it, where it is seen on opening.
const chartBelowColumns = 12

// chartSlot is which value column a laid-out column holds, and whether it is
// a total across the columns.
type chartSlot struct {
	value int
	total bool
}

// readGrandLine is the pivot's grand total as one line of its value columns,
// with a compared table's grand total beside it, shown as the pivot shows it.
func (app application) readGrandLine(ctx context.Context, provider any, ticket model.ExportTicket, totals *levelTotals) (*pivotLines, error) {
	grandOf := func(spec model.PivotSpec) ([]model.ExportColumn, []any, error) {
		spec.Limit = 1
		result, err := app.pivot(ctx, spec)
		if err != nil {
			return nil, nil, err
		}
		grand := result.GrandTotal
		columns := make([]model.ExportColumn, len(grand.Columns))
		values := make([]any, len(grand.Columns))
		for index, column := range grand.Columns {
			columns[index] = model.ExportColumn{Header: column.Label, Type: column.Type}
			if len(grand.Rows) > 0 {
				values[index] = grand.Rows[0][column.Key]
			}
		}
		return columns, values, nil
	}
	columns, values, err := grandOf(*ticket.Pivot)
	if err != nil {
		return nil, err
	}
	var stream model.ExportStream = &model.SliceExportStream{Header: columns, Rows: [][]any{values}}
	stream = withMeasureHeaders(stream, ticket.MeasureNames, len(ticket.Pivot.Measures))
	if compare := ticket.PivotOptions.Compare; compare != nil {
		asked := *compare
		if totals != nil {
			asked.Filters = append(slices.Clone(asked.Filters), totals.filters...)
		}
		comparedColumns, comparedValues, err := grandOf(asked)
		if err != nil {
			return nil, err
		}
		cells := &comparedCells{columns: comparedColumns, byFields: map[string]int{fieldsKey(nil): 0}, lines: [][]any{comparedValues}, used: []bool{false}}
		if err := app.shareCoveredMonths(ctx, provider, cells, asked, nil, nil); err != nil {
			return nil, err
		}
		if totals != nil {
			cells = totals.addUp(cells)
		}
		if stream, err = withComparedCells(stream, cells, len(ticket.Pivot.Measures), 0, true); err != nil {
			return nil, err
		}
	}
	stream = withValueColumns(stream, ticket.PivotOptions.Values, ticket.PivotOptions.Summaries(*ticket.Pivot), flagsOf(ticket, nil))
	row, ok, err := stream.Next()
	if err != nil || !ok {
		return &pivotLines{columns: stream.Columns()}, err
	}
	return &pivotLines{columns: stream.Columns(), lines: [][]any{append([]any(nil), row...)}}, nil
}

// labelKey identifies a tuple of labels.
func labelKey(labels []any) string {
	var builder strings.Builder
	for _, label := range labels {
		fmt.Fprintf(&builder, "%v\u001f", label)
	}
	return builder.String()
}

// sameLabels is whether a column's labels, as read for the file, are those the
// pivot read in the browser: the same JSON, or the same day for a date.
func sameLabels(labels []any, sent []any) bool {
	if len(labels) != len(sent) {
		return false
	}
	for index := range labels {
		if !sameLabel(labels[index], sent[index]) {
			return false
		}
	}
	return true
}

func sameLabel(label, sent any) bool {
	left, leftErr := json.Marshal(label)
	right, rightErr := json.Marshal(sent)
	if leftErr == nil && rightErr == nil && string(left) == string(right) {
		return true
	}
	leftDay, leftOK := labelDay(label)
	rightDay, rightOK := labelDay(sent)
	return leftOK && rightOK && leftDay == rightDay
}

// labelDay is a date label's day, "2025-12-01", from a time or its text.
func labelDay(label any) (string, bool) {
	switch value := label.(type) {
	case time.Time:
		return value.Format(time.DateOnly), true
	case string:
		if moment, err := time.Parse(time.RFC3339Nano, value); err == nil {
			return moment.Format(time.DateOnly), true
		}
		if moment, err := time.Parse(time.DateOnly, value); err == nil {
			return moment.Format(time.DateOnly), true
		}
	}
	return "", false
}

// rowGroup is one row of the pivot's side: a group of the first fields, with
// the groups under it.
type rowGroup struct {
	labels   []any
	children []*rowGroup
	index    map[string]*rowGroup
}

// flatRowGroups is the tree of `root`'s innermost rows (at depth `depth`) as
// one list: in their order, stable-sorted by `less`, each under its own chain
// of groups with the same labels, so a walk writes each row once and no
// group twice in a row.
func flatRowGroups(root *rowGroup, depth int, less func(left, right *rowGroup) bool) *rowGroup {
	var leaves []*rowGroup
	var visit func(group *rowGroup)
	visit = func(group *rowGroup) {
		for _, child := range group.children {
			if len(child.labels) == depth {
				leaves = append(leaves, child)
				continue
			}
			visit(child)
		}
	}
	visit(root)
	sort.SliceStable(leaves, func(i, j int) bool { return less(leaves[i], leaves[j]) })
	flat := &rowGroup{}
	for _, leaf := range leaves {
		node := leaf
		for at := depth - 1; at >= 1; at-- {
			node = &rowGroup{labels: leaf.labels[:at], children: []*rowGroup{node}}
		}
		flat.children = append(flat.children, node)
	}
	return flat
}

func (group *rowGroup) child(labels []any) *rowGroup {
	key := labelKey(labels)
	if found, ok := group.index[key]; ok {
		return found
	}
	child := &rowGroup{labels: labels, index: map[string]*rowGroup{}}
	group.index[key] = child
	group.children = append(group.children, child)
	return child
}

// laidRows are the labels of every row laid out, the grand total's (none)
// first, with those of the groups' Other rows.
func laidRows(root *rowGroup, others map[string]groupOther) [][]any {
	rows := [][]any{root.labels}
	for _, child := range root.children {
		rows = append(rows, laidRows(child, nil)...)
	}
	for _, other := range others {
		rows = append(rows, otherLabels(other.labels))
	}
	return rows
}

// compareLabels orders labels as the pivot does: by value, a missing one last.
func compareLabels(left, right any) int {
	if left == nil || right == nil {
		switch {
		case left == nil && right == nil:
			return 0
		case left == nil:
			return 1
		default:
			return -1
		}
	}
	if a, ok := numericValue(left); ok {
		if b, ok := numericValue(right); ok {
			switch {
			case a < b:
				return -1
			case a > b:
				return 1
			}
			return 0
		}
	}
	return strings.Compare(strings.ToLower(csvValue(left)), strings.ToLower(csvValue(right)))
}

// otherLine is the Other line of a pivot whose Top N or value filter left
// rows out: each value's total less the rows written, under each column and
// in the total column. Only a value that adds up (a sum or a count, as it is
// or as a share of the grand or column total) can be found that way; the
// others are left blank, as on screen.
func otherLine(ticket model.ExportTicket, root *rowGroup, rowCount, width, values int, hasColumns, totalColumn bool, columnTuples [][]any, byColumns, byRow map[int]map[cellsKey][]any, items int) []any {
	var kept []string
	var walk func(group *rowGroup)
	walk = func(group *rowGroup) {
		for _, child := range group.children {
			if len(child.labels) == rowCount {
				kept = append(kept, labelKey(child.labels))
				continue
			}
			walk(child)
		}
	}
	walk(root)
	addsUp := make([]bool, values)
	for at, index := range valuesAt(ticket.PivotOptions.Values, values) {
		addsUp[at] = index >= 0 && otherAddsUp(ticket, ticket.PivotOptions.Values[index])
	}
	rest := func(total []any, part func(leaf string) []any, index int) any {
		if !addsUp[index] || index >= len(total) {
			return nil
		}
		if _, hidden := hiddenOf(total[index]); hidden {
			return model.HiddenMark
		}
		left, ok := exactNumber(total[index])
		if !ok {
			return nil
		}
		for _, leaf := range kept {
			if cells := part(leaf); index < len(cells) {
				if _, hidden := hiddenOf(cells[index]); hidden {
					return model.HiddenMark
				}
				if value, ok := exactNumber(cells[index]); ok {
					left.Sub(left, value)
				}
			}
		}
		number, _ := left.Float64()
		return number
	}
	row := make([]any, width)
	row[0] = otherName(items)
	at := rowCount
	if hasColumns {
		for _, tuple := range columnTuples {
			columns := labelKey(tuple)
			total := byColumns[0][cellsKey{"", columns}]
			for index := 0; index < values; index++ {
				row[at] = rest(total, func(leaf string) []any { return byColumns[rowCount][cellsKey{leaf, columns}] }, index)
				at++
			}
		}
		if totalColumn {
			total := byRow[0][cellsKey{"", ""}]
			for index := 0; index < values; index++ {
				row[at] = rest(total, func(leaf string) []any { return byRow[rowCount][cellsKey{leaf, ""}] }, index)
				at++
			}
		}
		return row
	}
	total := byColumns[0][cellsKey{"", ""}]
	for index := 0; index < values; index++ {
		row[at+index] = rest(total, func(leaf string) []any { return byColumns[rowCount][cellsKey{leaf, ""}] }, index)
	}
	return row
}

// otherLabels are the labels of a group's Other row: the group's own, then a
// mark no label is.
func otherLabels(group []any) []any {
	return append(slices.Clone(group), "\x00other")
}

// groupOther is a group's Other row: the group it closes and its name.
type groupOther struct {
	labels []any
	name   string
}

// groupOthers works out the Other row of each group whose Top N leaves members
// out: the group's own totals less those of the members kept, under each
// column and in the total column. They are put among the cells of the kept
// members' depth, as amounts, so that a share or a change from the previous
// column is worked out for them as for any row. A value that does not add up,
// or is shown another way, is left blank, as on screen.
func groupOthers(ticket model.ExportTicket, root *rowGroup, depth, values int, columnTuples [][]any, byColumns, byRow map[int]map[cellsKey][]any, counts []model.PivotGroupOther) map[string]groupOther {
	left := map[string]int64{}
	for _, count := range counts {
		left[labelKey(count.Group)] = count.Count
	}
	addsUp := make([]bool, values)
	at := 0
	for _, value := range ticket.PivotOptions.Values {
		if at < values {
			addsUp[at] = groupOtherAddsUp(ticket, value)
		}
		at++
		if value.Flag != nil && value.Kind != "" {
			at++
		}
	}
	if len(ticket.PivotOptions.Values) == 0 {
		for index := range addsUp {
			addsUp[index] = groupOtherAddsUp(ticket, model.PivotExportValue{Measure: index})
		}
	}
	columnKeys := []string{""}
	if len(ticket.Pivot.Columns) > 0 {
		columnKeys = nil
		for _, tuple := range columnTuples {
			columnKeys = append(columnKeys, labelKey(tuple))
		}
	}
	out := map[string]groupOther{}
	rest := func(cells map[int]map[cellsKey][]any, group *rowGroup, columns string) {
		total := cells[depth][cellsKey{labelKey(group.labels), columns}]
		if total == nil {
			return
		}
		row := make([]any, len(total))
		for index := range row {
			if index >= values || !addsUp[index] {
				continue
			}
			if _, hidden := hiddenOf(total[index]); hidden {
				row[index] = model.HiddenMark
				continue
			}
			sum, ok := exactNumber(total[index])
			if !ok {
				continue
			}
			hidden := false
			for _, member := range group.children {
				if part := cells[depth+1][cellsKey{labelKey(member.labels), columns}]; index < len(part) {
					if _, found := hiddenOf(part[index]); found {
						hidden = true
					}
					if value, ok := exactNumber(part[index]); ok {
						sum.Sub(sum, value)
					}
				}
			}
			row[index], _ = sum.Float64()
			if hidden {
				row[index] = model.HiddenMark
			}
		}
		cells[depth+1][cellsKey{labelKey(otherLabels(group.labels)), columns}] = row
	}
	var visit func(group *rowGroup)
	visit = func(group *rowGroup) {
		if len(group.labels) < depth {
			for _, child := range group.children {
				visit(child)
			}
			return
		}
		key := labelKey(group.labels)
		count, counted := left[key]
		if counted && count == 0 {
			return
		}
		name := otherName(-1)
		if counted {
			name = otherName(int(count))
		}
		out[key] = groupOther{labels: group.labels, name: name}
		for _, columns := range columnKeys {
			rest(byColumns, group, columns)
		}
		if len(ticket.Pivot.Columns) > 0 {
			rest(byRow, group, "")
		}
	}
	visit(root)
	return out
}

// groupOtherAddsUp says whether a value written is shown in a group's Other
// row: a sum or a count, as it is, as a share of a total, or as a change from
// the previous column.
func groupOtherAddsUp(ticket model.ExportTicket, value model.PivotExportValue) bool {
	if _, change := model.PreviousColumnKinds[value.Kind]; change || value.Kind == "percentOfRow" || model.ParentKinds[value.Kind] {
		value.Kind = ""
	}
	return otherAddsUp(ticket, value)
}

// otherAddsUp says whether a value written can be found for Other as the
// total less the rows: a sum or a count, as it is or as a share of the grand
// or a column total (each of which is the whole, 100%).
func otherAddsUp(ticket model.ExportTicket, value model.PivotExportValue) bool {
	if value.Kind != "" && value.Kind != "percentOfGrand" && value.Kind != "percentOfColumn" {
		return false
	}
	measures := ticket.Pivot.Measures
	index := value.Measure
	if index >= len(measures) && ticket.PivotOptions.Compare != nil {
		index -= len(measures)
		measures = ticket.PivotOptions.Compare.Measures
	}
	if index < 0 || index >= len(measures) {
		return false
	}
	function := strings.ToLower(measures[index].Function)
	return (function == "sum" && strings.TrimSpace(measures[index].TimeRule) == "") || function == "count"
}

// exactNumber reads a value as an exact decimal, so a difference of totals in
// the trillions keeps its cents.
func exactNumber(value any) (*big.Rat, bool) {
	if total, ok := value.(totalCell); ok {
		value = total.value
	}
	if value == nil {
		return nil, false
	}
	if number, ok := numericValue(value); ok {
		if text, isText := value.(string); isText {
			if exact, ok := new(big.Rat).SetString(strings.TrimSpace(text)); ok {
				return exact, true
			}
		}
		exact := new(big.Rat)
		if _, ok := exact.SetString(strconv.FormatFloat(number, 'f', -1, 64)); ok {
			return exact, true
		}
	}
	return nil, false
}

// keepsWarehouseRank is whether a file's rows are in the order the warehouse
// ranked them in: its Top N or value filter ranks the value they are sorted
// by, in total and that way round.
func keepsWarehouseRank(ticket model.ExportTicket) bool {
	rule, order := ticket.Pivot.RowRule, ticket.PivotOptions.Layout.Order
	if order == nil || !keepsSomeRows(*ticket.Pivot) || order.Keeps() || len(order.Column) > 0 || order.Written() != rule.Direction {
		return false
	}
	measure, kind := order.Value, ""
	if values := ticket.PivotOptions.Values; order.Value < len(values) {
		measure, kind = values[order.Value].Measure, values[order.Value].Kind
	}
	return kind == "" && measure == rule.MeasureIndex
}

// allRowsTotalLabel heads the grand total of a pivot whose Top N or value
// filter hides rows: the total still covers them.
const allRowsTotalLabel = "Total of all rows"

// buildLayout lays a pivot out from the levels read. `parents` has the totals
// of its shares of a parent that are no level of its own.
func buildLayout(ticket model.ExportTicket, leaf *pivotLines, level func(int, bool) *pivotLines, values int, parents ...*shareTotals) *model.SliceExportStream {
	rowFields, columnFields := ticket.Pivot.Rows, ticket.Pivot.Columns
	layout := ticket.PivotOptions.Layout
	rowCount, columnCount := len(rowFields), len(columnFields)
	hasColumns := columnCount > 0
	totalColumn := hasColumns && !layout.HideGrandTotalColumn
	ranked := ticket.Pivot.RowRule != nil

	// The side: every row of the cells, grouped by its outer fields.
	root := &rowGroup{index: map[string]*rowGroup{}}
	var columnTuples [][]any
	seenColumns := map[string]bool{}
	// An Other line in each group may have a value under a column none of the
	// rows kept has, which the groups' own totals name.
	othersIn := ticket.Pivot.OtherLevel()
	if hasColumns && othersIn > 0 {
		if groups := level(othersIn, true); groups != nil {
			for _, line := range groups.lines {
				tuple := line[othersIn : othersIn+columnCount]
				if key := labelKey(tuple); !seenColumns[key] {
					seenColumns[key] = true
					columnTuples = append(columnTuples, tuple)
				}
			}
		}
	}
	for _, line := range leaf.lines {
		group := root
		for depth := 1; depth <= rowCount; depth++ {
			group = group.child(line[:depth])
		}
		tuple := line[rowCount : rowCount+columnCount]
		if key := labelKey(tuple); hasColumns && !seenColumns[key] {
			seenColumns[key] = true
			columnTuples = append(columnTuples, tuple)
		}
	}
	columnOrders := make([][]string, columnCount)
	for at := range columnOrders {
		labels := make([]any, len(columnTuples))
		for index, tuple := range columnTuples {
			labels[index] = tuple[at]
		}
		columnOrders[at] = fieldOrder(ticket.Pivot, columnFields[at], labels)
	}
	rowOrders := make([][]string, rowCount)
	for at := range rowOrders {
		labels := make([]any, len(leaf.lines))
		for index, line := range leaf.lines {
			labels[index] = line[at]
		}
		rowOrders[at] = fieldOrder(ticket.Pivot, rowFields[at], labels)
	}
	sort.SliceStable(columnTuples, func(i, j int) bool {
		for index := range columnTuples[i] {
			if c := compareOrdered(columnOrders[index], columnTuples[i][index], columnTuples[j][index], false); c != 0 {
				return c < 0
			}
		}
		return false
	})

	// Values by line: the rows' labels, the columns' labels.
	index := func(lines *pivotLines, rows int, columns bool) map[cellsKey][]any {
		cells := map[cellsKey][]any{}
		if lines == nil {
			return cells
		}
		for _, line := range lines.lines {
			columnLabels := ""
			if columns {
				columnLabels = labelKey(line[rows : rows+columnCount])
			}
			start := rows
			if columns {
				start += columnCount
			}
			cells[cellsKey{labelKey(line[:rows]), columnLabels}] = line[start : start+values]
		}
		return cells
	}
	byColumns := map[int]map[cellsKey][]any{}
	byRow := map[int]map[cellsKey][]any{}
	orderBy := layout.Order
	orderAt, orderKind := 0, ""
	if orderBy != nil {
		orderAt, orderKind = valueCell(ticket.PivotOptions.Values, orderBy.Value)
		if orderAt >= values {
			orderBy = nil
		}
	}
	// A Top N or value filter leaves rows out, but the grand total covers
	// every row, so its line says so, as the grid's does.
	rule := ticket.Pivot.RowRule
	allRowsTotal := orderBy.Keeps() || (rule != nil && (rule.Limit > 0 || strings.TrimSpace(rule.Operator) != ""))
	// With an Other line the rows written and Other make up the total again.
	writeOther := layout.Other && allRowsTotal && rowCount > 0 && !layout.HideGrandTotalRow
	// So do an Other line in each group.
	if writeOther || othersIn > 0 {
		allRowsTotal = false
	}
	// Rows sorted by their totals need the totals, shown or not.
	shares := shareColumns(ticket.PivotOptions.Values)
	needTotals := totalColumn || (hasColumns && (orderBy != nil || len(shares) > 0))
	for depth := 0; depth <= rowCount; depth++ {
		byColumns[depth] = index(level(depth, hasColumns), depth, hasColumns)
		if needTotals || (hasColumns && othersIn > 0 && (depth == othersIn || depth == othersIn+1)) {
			byRow[depth] = index(level(depth, false), depth, false)
		}
	}

	shareOver := shareTotals{columnFields: columnCount, byColumns: byColumns, byRow: byRow, additive: additiveColumns(ticket, values), tuples: columnTuples}
	if len(parents) > 0 && parents[0] != nil {
		shareOver.groups, shareOver.columnGroups = parents[0].groups, parents[0].columnGroups
	}

	// The rows in order, as the pivot shows them: by their labels (A to Z
	// unless sorted Z to A), then, when the pivot is sorted by a value, each
	// group's rows by that value, blanks last either way. A ranked pivot that
	// says no more keeps the warehouse's rank.
	var sortColumn, beforeSortColumn []any
	if orderBy != nil && hasColumns && len(orderBy.Column) == columnCount {
		for index, tuple := range columnTuples {
			if sameLabels(tuple, orderBy.Column) {
				sortColumn = tuple
				if index > 0 {
					beforeSortColumn = columnTuples[index-1]
				}
				break
			}
		}
	}
	orderValue := func(group *rowGroup) (float64, bool) {
		depth := len(group.labels)
		key := cellsKey{labelKey(group.labels), ""}
		cells := byRow[depth][key]
		switch {
		case sortColumn != nil:
			key.columns = labelKey(sortColumn)
			cells = byColumns[depth][key]
		case !hasColumns:
			cells = byColumns[depth][key]
		}
		// The changes and the shares are worked out below, once the rows are in
		// order, so a sort by one works out its own here, as it will be shown.
		if model.ShareKinds[orderKind] {
			return numericValue(shareOver.shareOf(orderKind, orderAt, group.labels, sortColumn, cells))
		}
		value, ok := cellNumber(cells, orderAt)
		if orderBy.Keeps() || !hasColumns {
			return value, ok
		}
		if _, change := model.PreviousColumnKinds[orderKind]; change {
			if beforeSortColumn == nil {
				// The first column and the total have none.
				return 0, false
			}
			key.columns = labelKey(beforeSortColumn)
			base, baseOK := cellNumber(byColumns[depth][key], orderAt)
			return numericValue(model.ShownValue(orderKind, value, base, ok, baseOK))
		}
		return value, ok
	}
	// Ranked by the warehouse's own Top N or value filter, only the rows of the
	// field it ranks are in order of their values, as on screen: the months
	// under the Top 2 regions follow the calendar.
	rankedDepth := 0
	if keepsWarehouseRank(ticket) {
		rankedDepth = ruledDepth(rowFields, rule.Field) + 1
	}
	// Whole rows ranked across the pivot bring their groups in that order too.
	acrossGroups := rankedDepth == rowCount && rule != nil && rule.Field == ""
	var order func(group *rowGroup)
	order = func(group *rowGroup) {
		if rankedDepth > 0 && acrossGroups {
			for _, child := range group.children {
				order(child)
			}
		}
		if !ranked || orderBy != nil {
			sort.SliceStable(group.children, func(i, j int) bool {
				last := len(group.children[i].labels) - 1
				return compareOrdered(rowOrders[last], group.children[i].labels[last], group.children[j].labels[last], layout.LabelOrder == "desc") < 0
			})
		}
		if orderBy != nil && (rankedDepth == 0 || acrossGroups || len(group.labels) == rankedDepth-1) {
			valueOf := orderValue
			if acrossGroups && rankedDepth > 0 {
				// A group stands where its first row does.
				valueOf = func(group *rowGroup) (float64, bool) {
					for len(group.children) > 0 {
						group = group.children[0]
					}
					return orderValue(group)
				}
			}
			sort.SliceStable(group.children, func(i, j int) bool {
				left, leftOK := valueOf(group.children[i])
				right, rightOK := valueOf(group.children[j])
				if !leftOK || !rightOK {
					return leftOK && !rightOK
				}
				if orderBy.Written() == "asc" {
					return left < right
				}
				return left > right
			})
		}
		if rankedDepth > 0 && acrossGroups {
			return
		}
		for _, child := range group.children {
			order(child)
		}
	}
	order(root)
	// otherItems is how many rows a Top N or value filter leaves out, for
	// the Other row's name; -1 when none are left out this way.
	otherItems := -1
	// A rule the warehouse applied counted what it left out, as on screen.
	if leaf.others != nil && rule != nil {
		otherItems = int(*leaf.others)
	}
	// What the rule did, for the file's record.
	var ruled *model.RuleCount
	ruledAt := 0
	if orderBy.Keeps() {
		ruledAt = ruledDepth(rowFields, orderBy.Field) + 1
	} else if rowCount > 0 && rule != nil && (rule.Limit > 0 || strings.TrimSpace(rule.Operator) != "") {
		ruledAt = ruledDepth(rowFields, rule.Field) + 1
		ruled = &model.RuleCount{Left: leaf.others, Tied: leaf.tied}
		if len(leaf.groupOthers) > 0 {
			left := int64(0)
			for _, other := range leaf.groupOthers {
				left += other.Count
			}
			ruled.Left = &left
		}
	}
	// A rule that left nothing out leaves the grand total what it is.
	noneLeft := func() bool { return ruled != nil && ruled.Left != nil && *ruled.Left == 0 }
	allRowsTotal = allRowsTotal && !noneLeft()
	// Every row, before a Top N or value filter on a value as written hides some.
	siblings := siblingRows(root, rowCount)
	if orderBy.Keeps() && rowCount > 0 {
		before := leafCount(root, rowCount)
		items := leafCount(root, ruledAt)
		// A Top N or value filter on a value as written keeps only some rows,
		// and the cells of the rows it leaves out go too.
		tied := keepRows(root, *orderBy, rowFields, func(group *rowGroup) (float64, bool) {
			saved := sortColumn
			sortColumn = nil
			defer func() { sortColumn = saved }()
			return orderValue(group)
		})
		otherItems = before - leafCount(root, rowCount)
		left := int64(items - leafCount(root, ruledAt))
		ruled = &model.RuleCount{Left: &left, Tied: &tied}
		allRowsTotal = allRowsTotal && !noneLeft()
		stay := map[string]bool{}
		var walk func(group *rowGroup)
		walk = func(group *rowGroup) {
			if len(group.labels) == rowCount {
				stay[labelKey(group.labels)] = true
			}
			for _, child := range group.children {
				walk(child)
			}
		}
		walk(root)
		lines := make([][]any, 0, len(leaf.lines))
		for _, line := range leaf.lines {
			if stay[labelKey(line[:rowCount])] {
				lines = append(lines, line)
			}
		}
		leaf = &pivotLines{columns: leaf.columns, lines: lines}
	}

	if ruled != nil {
		ruled.Kept = int64(leafCount(root, ruledAt))
	}

	// As one list ("Sort as one list"), every innermost row under its own
	// copy of its groups, ranked together by the value, blanks last.
	written := root
	if layout.Flat && layout.HideSubtotals && rowCount > 1 {
		written = flatRowGroups(root, rowCount, func(left, right *rowGroup) bool {
			if orderBy == nil {
				return false
			}
			leftValue, leftOK := orderValue(left)
			rightValue, rightOK := orderValue(right)
			if !leftOK || !rightOK {
				return leftOK && !rightOK
			}
			if orderBy.Written() == "asc" {
				return leftValue < rightValue
			}
			return leftValue > rightValue
		})
	}

	others := map[string]groupOther{}
	if othersIn > 0 {
		others = groupOthers(ticket, root, othersIn, values, columnTuples, byColumns, byRow, leaf.groupOthers)
	}

	// The header: the row fields, then a column for each value under each
	// column, then the totals.
	valueColumns := withWholeMoney(leaf, rowCount+columnCount, ticket.PivotOptions.Values)
	partial := func(label any, field string) bool {
		day, ok := labelDay(label)
		return ok && ticket.Partial != nil && ticket.Partial.Partial(field, day)
	}
	var header []model.ExportColumn
	for index := 0; index < rowCount; index++ {
		column := labelColumn(leaf.columns[index], rowFields[index])
		if ticket.Partial != nil {
			column.Format = partialDateFormat(column, *ticket.Partial, rowFields[index])
		}
		header = append(header, column)
	}
	named := func(prefix string, value model.ExportColumn) model.ExportColumn {
		if values > 1 || prefix == "" {
			if prefix != "" {
				value.Header = prefix + " · " + value.Header
				value.Above = prefix
			}
		} else {
			value.Header = prefix
		}
		return value
	}
	// columnName is a column's heading: "Week of Oct 26, 2026 (partial)".
	columnName := func(tuple []any) string {
		parts := make([]string, len(tuple))
		for index, label := range tuple {
			parts[index] = periodLabel(label, columnFields[index])
			if partial(label, columnFields[index]) {
				parts[index] += " (partial)"
			}
		}
		return strings.Join(parts, " · ")
	}
	slots := make([]chartSlot, len(header))
	for index := range slots {
		slots[index] = chartSlot{value: -1}
	}
	if hasColumns {
		alone := sameSummary(ticket.PivotOptions.Values)
		for at, tuple := range columnTuples {
			for index, value := range valueColumns {
				if at > 0 {
					value.Header = previousHeading(value.Header, changeFrom(columnTuples[at-1], tuple, func(label any, at int) string { return periodLabel(label, columnFields[at]) }), alone)
				}
				header = append(header, named(columnName(tuple), value))
				slots = append(slots, chartSlot{value: index})
			}
		}
		if totalColumn {
			for index, value := range valueColumns {
				header = append(header, named("Total", value))
				slots = append(slots, chartSlot{value: index, total: true})
			}
		}
	} else {
		header = append(header, valueColumns...)
		for index := range valueColumns {
			slots = append(slots, chartSlot{value: index})
		}
	}

	// A value shown against the previous column (this month against last) is
	// worked out now, across each row's columns in order, in place, so the
	// rows, the headline and the lowest region all read it as the pivot
	// shows it: blank in the first column and in the total column, and
	// marked F or U unless either column is a partial period.
	if hasColumns {
		type previousValue struct {
			at, flag int
			kind     string
			mark     *model.PivotExportFlag
		}
		var previous []previousValue
		at := 0
		for _, value := range ticket.PivotOptions.Values {
			entry := previousValue{at: at, flag: -1, kind: value.Kind, mark: value.Flag}
			at++
			if value.Flag != nil && value.Kind != "" {
				entry.flag = at
				at++
			}
			if _, ok := model.PreviousColumnKinds[value.Kind]; ok && entry.at < values {
				previous = append(previous, entry)
			}
		}
		partialTuple := func(tuple []any) bool {
			for index, label := range tuple {
				if partial(label, columnFields[index]) {
					return true
				}
			}
			return false
		}
		for depth := 0; depth <= rowCount && len(previous) > 0; depth++ {
			rowKeys := map[string]bool{}
			for key := range byColumns[depth] {
				rowKeys[key.rows] = true
			}
			for rowKey := range rowKeys {
				for _, value := range previous {
					raw := make([]any, len(columnTuples))
					for t, tuple := range columnTuples {
						if cells := byColumns[depth][cellsKey{rowKey, labelKey(tuple)}]; cells != nil {
							raw[t] = cells[value.at]
						}
					}
					for t, tuple := range columnTuples {
						cells := byColumns[depth][cellsKey{rowKey, labelKey(tuple)}]
						if cells == nil {
							continue
						}
						var shown any
						mark := ""
						if t > 0 {
							number, numberOK := numericValue(raw[t])
							base, baseOK := numericValue(raw[t-1])
							shown = model.ShownValue(value.kind, number, base, numberOK, baseOK)
							if hidden, ok := hiddenOf(raw[t], raw[t-1]); ok {
								shown = hidden
							}
							if value.mark != nil && numberOK && baseOK && !partialTuple(tuple) && !partialTuple(columnTuples[t-1]) {
								mark = value.mark.Mark(value.kind, number, base)
							}
						}
						cells[value.at] = shown
						if value.flag >= 0 && value.flag < len(cells) {
							cells[value.flag] = mark
						}
					}
				}
			}
			for _, cells := range byRow[depth] {
				for _, value := range previous {
					if value.at < len(cells) {
						cells[value.at] = nil
					}
					if value.flag >= 0 && value.flag < len(cells) {
						cells[value.flag] = ""
					}
				}
			}
		}
	}
	// A Top N or value filter that ranks an outer field keeps each group whole.
	leftOut := orderBy.Keeps() && (orderBy.Field == "" || rowCount == 0 || orderBy.Field == rowFields[rowCount-1])
	if rule != nil && (rule.Limit > 0 || strings.TrimSpace(rule.Operator) != "") && (rule.Field == "" || rowCount == 0 || rule.Field == rowFields[rowCount-1]) {
		leftOut = true
	}
	previousRowCells(ticket.PivotOptions.Values, previousRowGroups(root, siblings, rowFields, leftOut), byColumns, byRow, rowCount, values, hasColumns, columnTuples, func(labels []any) bool {
		return rowCount > 0 && len(labels) >= rowCount && partial(labels[rowCount-1], rowFields[rowCount-1])
	})
	var otherShares map[int]any
	if len(shares) > 0 {
		if writeOther && otherItems != 0 {
			amounts := ticket
			amounts.PivotOptions.Values = asAmounts(ticket.PivotOptions.Values)
			line := otherLine(amounts, root, rowCount, rowCount+values*(max(1, len(columnTuples))+1), values, hasColumns, hasColumns, columnTuples, byColumns, byRow, otherItems)
			otherShares = otherParentShares(shares, shareOver, line, rowCount, values)
		}
		shareCells(shares, shareOver, laidRows(root, others))
	}

	// A subtotal says which rows it covers when a filter leaves some of its
	// group out, as the grid's does: the warehouse's rule adds up those kept, a
	// rule on a value as written leaves the group's own total.
	subtotalLabel := func(depth int) string {
		switch {
		case rule != nil && depth <= rowsShownDepth(*ticket.Pivot):
			return rowsShownLabel
		case orderBy.Keeps() && depth <= ruledDepth(rowFields, orderBy.Field):
			return allRowsTotalLabel
		}
		return "Total"
	}

	var rows [][]any
	// Where the Other line is written, for a chart that leaves it out.
	otherAt := -1
	var line func(labels []any, depth int, total bool)
	// Where the groups' Other lines are written, by their names.
	otherLines := map[int]groupOther{}
	otherLineOf := func(group *rowGroup) {
		other, found := others[labelKey(group.labels)]
		if !found {
			return
		}
		otherLines[len(rows)] = other
		line(otherLabels(other.labels), othersIn+1, false)
		rows[len(rows)-1][othersIn] = other.name
	}
	line = func(labels []any, depth int, total bool) {
		row := make([]any, len(header))
		mark := func(value any) any {
			if total && value != nil {
				return totalCell{value}
			}
			return value
		}
		for index := 0; index < rowCount && index < len(labels); index++ {
			value := labelValue(labels[index], rowFields[index])
			// A period held as text (Q4 2025) says it is partial in its text; one
			// held as a date says so in its column's format.
			if text, isText := value.(string); isText && header[index].Type == "text" && partial(labels[index], rowFields[index]) {
				value = text + " (partial)"
			}
			row[index] = mark(value)
		}
		switch {
		case depth == 0 && rowCount > 0 && allRowsTotal:
			row[0] = totalCell{allRowsTotalLabel}
		case depth == 0 && rowCount > 0:
			row[0] = totalCell{"Grand total"}
		case total && depth < rowCount:
			row[depth] = totalCell{subtotalLabel(depth)}
		}
		at := rowCount
		key := labelKey(labels[:depth])
		if hasColumns {
			for _, tuple := range columnTuples {
				cells := byColumns[depth][cellsKey{key, labelKey(tuple)}]
				for index := 0; index < values; index++ {
					if cells != nil {
						row[at] = mark(cells[index])
					}
					at++
				}
			}
			if totalColumn {
				cells := byRow[depth][cellsKey{key, ""}]
				for index := 0; index < values; index++ {
					if cells != nil {
						row[at] = totalCell{cells[index]}
						if cells[index] == nil {
							row[at] = nil
						}
					}
					at++
				}
			}
		} else {
			cells := byColumns[depth][cellsKey{key, ""}]
			for index := 0; index < values && cells != nil; index++ {
				row[at+index] = mark(cells[index])
			}
		}
		rows = append(rows, row)
	}
	// The innermost lines written, by where they are in rows: the data,
	// not the totals.
	var leaves []int
	var leafLabels [][]any
	var walk func(group *rowGroup, depth int)
	walk = func(group *rowGroup, depth int) {
		for _, child := range group.children {
			if depth+1 == rowCount {
				leaves = append(leaves, len(rows))
				leafLabels = append(leafLabels, child.labels)
				line(child.labels, rowCount, false)
				continue
			}
			subtotal := !layout.HideSubtotals
			// As the grid shows them: over their group unless asked for under it.
			if subtotal && layout.SubtotalsAt != "bottom" {
				line(child.labels, depth+1, true)
			}
			walk(child, depth+1)
			if subtotal && layout.SubtotalsAt == "bottom" {
				line(child.labels, depth+1, true)
			}
		}
		// After the members its Top N keeps, the rest of them; as one list the
		// groups' come together, after every row.
		if othersIn > 0 && depth == othersIn && written == root {
			otherLineOf(group)
		}
	}
	var kept []model.ExportKeptRow
	keptMore := 0
	var ofColumns *model.ExportKeptColumns
	var keptItems func(row []any) []model.ExportHeadline
	// flags says which values have their F or U in the column after them.
	flags := map[int]bool{}
	valueColumnsOf := make([][]int, 0, values)
	for at, index := 0, 0; at < values; at, index = at+1, index+1 {
		var places []int
		for tuple := range max(1, len(columnTuples)) {
			if hasColumns && len(columnTuples) == 0 {
				break
			}
			places = append(places, rowCount+tuple*values+at)
		}
		valueColumnsOf = append(valueColumnsOf, places)
		if index < len(ticket.PivotOptions.Values) {
			if value := ticket.PivotOptions.Values[index]; value.Flag != nil && value.Kind != "" && at+1 < values {
				flags[at] = true
				at++
			}
		}
	}
	if rowCount == 0 {
		line(nil, 0, false)
	} else {
		walk(written, 0)
		if othersIn > 0 && written != root {
			var visit func(group *rowGroup)
			visit = func(group *rowGroup) {
				if len(group.labels) == othersIn {
					otherLineOf(group)
					return
				}
				for _, child := range group.children {
					visit(child)
				}
			}
			visit(root)
		}
		// Each innermost line is a row the filter kept, which a message
		// lists, named by its labels (West · R1186). A small pivot's rows are
		// listed in any order, filtered or not. With column fields (weeks) its
		// values are those of the latest columns that fit, and of the total.
		if allRowsTotal || len(leaves) <= model.MaximumKeptRows {
			signed := differenceColumns(ticket.PivotOptions.Values)
			// Each value is listed with its place in the file and its F or U.
			listed := func(cells []any, at int) []model.ExportHeadline {
				plain := make([]any, len(cells))
				for index, cell := range cells {
					plain[index] = cell
					if total, ok := cell.(totalCell); ok {
						plain[index] = total.value
					}
				}
				items := headline(valueColumns, plain, signed)
				for index := range items {
					place := items[index].At
					items[index].At = at + place
					if flags[place] {
						items[index].Mark = csvValue(plain[place+1])
					}
				}
				return items
			}
			items := func(row []any) []model.ExportHeadline { return listed(row[rowCount:], rowCount) }
			if hasColumns && len(leaves) > 0 {
				// The F/U columns hold no number and are not listed.
				numbers := values
				for _, value := range ticket.PivotOptions.Values {
					if value.Flag != nil && value.Kind != "" {
						numbers--
					}
				}
				var from int
				from, ofColumns = keptColumns(columnFields[0], columnTuples, numbers, totalColumn)
				for at := from; at < from+ofColumns.Shown; at++ {
					ofColumns.Headings = append(ofColumns.Headings, columnName(columnTuples[at]))
				}
				if totalColumn {
					ofColumns.Headings = append(ofColumns.Headings, "Total")
				}
				items = func(row []any) []model.ExportHeadline {
					var out []model.ExportHeadline
					add := func(at int, under string) {
						first := rowCount + at*values
						for _, item := range listed(row[first:first+values], first) {
							item.Under = under
							out = append(out, item)
						}
					}
					for index, heading := range ofColumns.Headings {
						at := from + index
						if index == ofColumns.Shown {
							at = len(columnTuples)
						}
						add(at, heading)
					}
					return out
				}
			}
			groupLines := slices.Sorted(maps.Keys(otherLines))
			// The groups' Other lines are listed where they are written.
			keepOthers := func(before int) {
				for len(groupLines) > 0 && groupLines[0] < before {
					at := groupLines[0]
					groupLines = groupLines[1:]
					if keptMore > 0 {
						continue
					}
					var names []string
					for index, label := range otherLines[at].labels {
						names = append(names, periodLabel(label, rowFields[index]))
					}
					kept = append(kept, model.ExportKeptRow{Label: strings.Join(append(names, otherLines[at].name), " · "), Items: items(rows[at]), Row: at, Other: true})
				}
			}
			for leafAt, at := range leaves {
				keepOthers(at)
				if len(kept) >= model.MaximumKeptRows {
					keptMore++
					continue
				}
				row := rows[at]
				names := make([]string, rowCount)
				for index := range names {
					// Periods as the pivot names them: "Week of Oct 26, 2026 (partial)".
					label := leafLabels[leafAt][index]
					names[index] = periodLabel(label, rowFields[index])
					if partial(label, rowFields[index]) {
						names[index] += " (partial)"
					}
				}
				kept = append(kept, model.ExportKeptRow{Label: strings.Join(names, " · "), Items: items(row), Row: at})
			}
			keepOthers(len(rows))
			keptItems = items
		}
		// Nothing left out, nothing to add up: no "Other (0 items)".
		if writeOther && otherItems != 0 {
			otherAt = len(rows)
			rows = append(rows, otherLine(ticket, root, rowCount, len(header), values, hasColumns, totalColumn, columnTuples, byColumns, byRow, otherItems))
			for at, share := range otherShares {
				if at < len(rows[otherAt]) {
					rows[otherAt][at] = share
				}
			}
			// A message lists it under the rows kept, as the pivot shows it.
			if len(kept) > 0 && keptMore == 0 {
				kept = append(kept, model.ExportKeptRow{Label: otherName(otherItems), Items: keptItems(rows[otherAt]), Row: otherAt, Other: true})
			}
		}
		if !layout.HideGrandTotalRow {
			line(nil, 0, true)
		}
	}
	// The pivot's overall value of each value: its one cell without column
	// fields, else its grand total column's, when that was read.
	grand := byColumns[0][cellsKey{"", ""}]
	if hasColumns {
		grand = byRow[0][cellsKey{"", ""}]
	}
	// Totals read for a share alone are not the pivot's to show.
	if rowCount > 0 && (layout.HideGrandTotalRow || (hasColumns && layout.HideGrandTotalColumn)) {
		grand = nil
	}
	signed := differenceColumns(ticket.PivotOptions.Values)
	items := func(cells []any) []model.ExportHeadline { return headline(valueColumns, cells, signed) }
	// Each column's part of a row, and each row's part of a column, by name.
	columnParts := func(rows map[cellsKey][]any, row string) func(func(string, []any)) {
		return func(yield func(string, []any)) {
			if !hasColumns {
				return
			}
			for _, tuple := range columnTuples {
				names := make([]string, len(tuple))
				for index, label := range tuple {
					names[index] = periodLabel(label, columnFields[index])
				}
				yield(strings.Join(names, " · "), rows[cellsKey{row, labelKey(tuple)}])
			}
		}
	}
	rowParts := func(column string) func(func(string, []any)) {
		return func(yield func(string, []any)) {
			for _, labels := range leafLabels {
				names := make([]string, len(labels))
				for index, label := range labels {
					names[index] = periodLabel(label, rowFields[index])
				}
				yield(strings.Join(names, " · "), byColumns[rowCount][cellsKey{labelKey(labels), column}])
			}
		}
	}
	// The grand total's largest shares across the columns; its other shares say
	// nothing (withoutShares).
	totalItems := items(withoutShares(grand, ticket.PivotOptions.Values))
	if hasColumns {
		for _, item := range largestShares(items, grand, ticket.PivotOptions.Values, "percentOfRow", "percentOfParentColumn", columnCount == 1, columnParts(byColumns[0], "")) {
			if item.Largest != "" {
				totalItems = append(totalItems, item)
			}
		}
	}
	var blank map[int]bool
	if hasColumns {
		blank = blankChanges(ticket.PivotOptions.Values, rowCount, values, len(columnTuples), totalColumn)
		for at := range blank {
			slots[at] = chartSlot{value: -1}
		}
	}
	laid := &model.SliceExportStream{Header: header, Rows: rows, Chart: layoutChart(ticket, header, slots), Headline: totalItems, AllRowsTotal: allRowsTotal, AllRowsBy: ruleLeavesOut(ticket), Kept: kept, KeptMore: keptMore, KeptColumns: ofColumns, DataRows: int64(len(leaves)), DataEnd: ticket.DataEnd,
		OtherLines: len(otherLines), Rule: ruled, Labels: rowCount, Leaves: leaves, ValueColumns: valueColumnsOf}
	if otherAt >= 0 {
		laid.OtherLines++
	}
	if small := ticket.Pivot.HideSmall; small != nil {
		laid.Hidden = countHiddenIn(rows, small.Below)
	}
	if laid.Chart != nil && len(otherLines) > 0 {
		laid.Chart.SkipRows = map[int]bool{}
		for at := range otherLines {
			laid.Chart.SkipRows[at] = true
		}
	}
	acrossOf := func(column int) []any {
		if !hasColumns || (column-rowCount)/values >= len(columnTuples) {
			return nil
		}
		return columnTuples[(column-rowCount)/values]
	}
	if laid.Chart != nil && ticket.PivotOptions.Chart.TitlePeriods {
		covered := columnTuples
		if laid.Chart.Type != "pie" && laid.Chart.Type != "donut" {
			covered = nil
			for _, series := range laid.Chart.Series {
				covered = append(covered, acrossOf(series.Column))
			}
		}
		if periods := firstNonEmpty(chartPeriods(columnFields, covered), filteredPeriods(ticket, time.Now())); periods != "" && laid.Chart.Title != "" {
			laid.Chart.Title += ", " + periods
		}
	}
	laid.PartialCells, laid.PartialNotes = partialMonthCells(ticket, rows, leaves, leafLabels, acrossOf)
	for index := range laid.Kept {
		for item := range laid.Kept[index].Items {
			laid.Kept[index].Items[item].Partial = laid.PartialCells[[2]int{laid.Kept[index].Row, laid.Kept[index].Items[item].At}]
		}
	}
	if len(kept) > 0 && len(header) >= rowCount {
		names := make([]string, rowCount)
		for index := range names {
			names[index] = header[index].Header
		}
		laid.KeptBy = strings.Join(names, " · ")
	}
	if laid.Chart != nil && !laid.Chart.Grouped && otherAt >= 0 && ticket.PivotOptions.Chart != nil && ticket.PivotOptions.Chart.LeaveOutOther {
		laid.Chart.SkipRow = &otherAt
	}
	if laid.Chart != nil {
		if laid.Chart.Grouped {
			laid.Chart.CategoryOrder = rowOrders[1]
		}
		laid.Chart.Partial, laid.Chart.PartialNote = partialChartCells(ticket, laid.Chart, rows, leaves, leafLabels, acrossOf)
		laid.Chart.Changes = comparesPeriods(ticket, laid.Chart, columnFields, acrossOf)
		// A chart draws nothing for a hidden figure, which is not a zero.
		if ticket.Pivot.HideSmall != nil && chartHidesValues(laid.Chart, rows, leaves) {
			laid.Chart.PartialNote = strings.TrimPrefix(laid.Chart.PartialNote+" · Hidden groups are not drawn: they are not zero", " · ")
		}
	}
	// A list of one field (restaurants, regions) without periods: the message
	// names its highest and lowest rows, with their values, beside the total.
	if rowCount == 1 && !hasColumns && !(allRowsTotal && len(kept) > 0) && periodRow(rowFields) < 0 {
		laid.Lowest, laid.Highest = extremeLeaves(ticket, header[0].Header, valueColumns, signed, rows, leaves)
	}
	// periods names the run of a period field's labels, from first to last,
	// those only partly in, and the latest whole one whose totals are known.
	var latest any
	periods := func(labels []any, field string, totals func(label any) []model.ExportHeadline) {
		sort.SliceStable(labels, func(i, j int) bool { return compareLabels(labels[i], labels[j]) < 0 })
		if len(labels) == 0 {
			return
		}
		// A run of weeks is the days from the first one's Monday to the
		// last one's Sunday.
		// Days read as the rest of the message reads them: Nov 3, 2025.
		laid.Periods = spanLabel(labels[0], field, false)
		last := spanLabel(labels[len(labels)-1], field, true)
		if last != laid.Periods {
			laid.Periods += " – " + last
		}
		// A total of all rows covers the days the rows read, not only those
		// of the rows listed (a Top 25 of weeks).
		if laid.AllRowsTotal {
			if covers := coveredDays(ticket.Covered, field); covers != "" {
				laid.Periods = covers
			}
		}
		for _, label := range labels {
			if partial(label, field) {
				laid.Partial = append(laid.Partial, periodLabel(label, field))
				continue
			}
			if totals == nil {
				continue
			}
			if items := totals(label); len(items) > 0 {
				laid.Period, laid.PeriodHeadline = periodLabel(label, field), items
				latest = label
			}
		}
	}
	if columnCount == 1 && model.IsPeriodField(columnFields[0]) {
		// Periods across: each one's total is its grand total row cell.
		labels := make([]any, len(columnTuples))
		for at, tuple := range columnTuples {
			labels[at] = tuple[0]
		}
		periods(labels, columnFields[0], func(label any) []model.ExportHeadline {
			column := labelKey([]any{label})
			if rowCount > 0 && layout.HideGrandTotalRow {
				return nil
			}
			return largestShares(items, byColumns[0][cellsKey{"", column}], ticket.PivotOptions.Values, "percentOfColumn", "percentOfParentRow", rowCount == 1, rowParts(column))
		})
		if rowCount == 1 && latest != nil {
			laid.Lowest, laid.Highest = extremeRows(ticket, header[0].Header, valueColumns, signed, leaf.lines, latest)
		}
	} else if at := periodRow(rowFields); at >= 0 && !(columnCount > 0 && model.IsPeriodField(columnFields[0])) {
		// Periods down: each one's total is its row (or its subtotal row) when
		// it is the outer field; nested inside another field, a period has no
		// total of its own, so only its run and partial periods are named.
		var labels []any
		seen := map[string]bool{}
		for _, line := range leaf.lines {
			if key := labelKey(line[at : at+1]); !seen[key] {
				seen[key] = true
				labels = append(labels, line[at])
			}
		}
		var totals func(label any) []model.ExportHeadline
		if at == 0 {
			outer := byColumns[1]
			if hasColumns {
				outer = index(level(1, false), 1, false)
			}
			totals = func(label any) []model.ExportHeadline {
				row := labelKey([]any{label})
				return largestShares(items, outer[cellsKey{row, ""}], ticket.PivotOptions.Values, "percentOfRow", "percentOfParentColumn", columnCount <= 1, columnParts(byColumns[1], row))
			}
		}
		periods(labels, rowFields[at], totals)
	}
	if latest != nil && !keepsSomeRows(*ticket.Pivot) {
		field := ""
		if columnCount == 1 && model.IsPeriodField(columnFields[0]) {
			field = columnFields[0]
		} else {
			field = rowFields[0]
		}
		if newest := latestWholeLabel(ticket, field); newest != "" && newest > csvValue(latest) {
			laid.PeriodNewer = periodLabel(newest, field)
		}
	}
	leaveOutColumns(laid, blank)
	laid.PeriodGaps = periodGapsText(ticket, leaf.lines)
	return laid
}

// latestWholeLabel is the start of the latest period of a field that the data
// covers in full, "2026-09-01", which the pivot names too, or "".
func latestWholeLabel(ticket model.ExportTicket, field string) string {
	periods := ticket.Covered
	if ticket.Partial != nil {
		periods = ticket.Partial
	}
	if periods == nil {
		return ""
	}
	column, bucket := model.SplitDimension(field)
	for _, period := range periods.Kept {
		if !strings.EqualFold(period.Column, column) || period.Period != bucket || period.First > period.Last {
			continue
		}
		if start, _, ok := model.PeriodBounds(period.Last, bucket); ok {
			return start.Format("2006-01-02")
		}
	}
	return ""
}

// chartHidesValues is whether the chart reads a hidden figure.
func chartHidesValues(chart *model.ExportChart, rows [][]any, leaves []int) bool {
	for _, row := range leaves {
		for _, series := range chart.Series {
			value := rows[row][series.Column]
			if total, ok := value.(totalCell); ok {
				value = total.value
			}
			if model.IsHidden(value) {
				return true
			}
		}
	}
	return false
}

// partialChartCells are the chart's cells of a period the data covers only in
// part, which are drawn as on screen (dashed or paler) and its trendline
// leaves out: those of a partial period along the axis (the rows, or the
// columns when they are switched), and those of a month of the year beside its
// year (October of 2025). The note names the periods and the days covered.
func partialChartCells(ticket model.ExportTicket, chart *model.ExportChart, rows [][]any, leaves []int, leafLabels [][]any, columnLabels func(column int) []any) (map[[2]int]bool, string) {
	if ticket.Partial == nil {
		return nil, ""
	}
	among := func(labels []any, fields []string) string {
		for index, label := range labels {
			if day, ok := labelDay(label); ok && index < len(fields) && ticket.Partial.Partial(fields[index], day) {
				return partialPeriodNote(day, fields[index], *ticket.Partial)
			}
		}
		return ""
	}
	fields := append(slices.Clone(ticket.Pivot.Rows), ticket.Pivot.Columns...)
	crossed := crossesMonths(ticket.Pivot.Rows, ticket.Pivot.Columns)
	out := map[[2]int]bool{}
	var notes []string
	for at, row := range leaves {
		for _, series := range chart.Series {
			if rows[row][series.Column] == nil {
				continue
			}
			across := columnLabels(series.Column)
			note := ""
			switch {
			case crossed:
				note = partialMonth(append(slices.Clone(leafLabels[at]), across...), fields, *ticket.Partial)
			case chart.Switched:
				note = among(across, ticket.Pivot.Columns)
			default:
				note = among(leafLabels[at], ticket.Pivot.Rows)
			}
			if note != "" {
				out[[2]int{row, series.Column}] = true
				notes = appendNew(notes, []string{note})
			}
		}
	}
	if len(notes) == 0 {
		return out, ""
	}
	return out, "Partial (dashed): " + someOf(notes, 3)
}

// partialMonthCells are the cells of a pivot with a date's months of the year
// on one axis and its years on the other whose month the data covers only in
// part, and a note for each such month. No row or column of theirs is that
// month alone, so no heading marks them.
func partialMonthCells(ticket model.ExportTicket, rows [][]any, leaves []int, leafLabels [][]any, columnLabels func(column int) []any) (map[[2]int]bool, []string) {
	if ticket.Partial == nil || !crossesMonths(ticket.Pivot.Rows, ticket.Pivot.Columns) {
		return nil, nil
	}
	fields := append(slices.Clone(ticket.Pivot.Rows), ticket.Pivot.Columns...)
	out := map[[2]int]bool{}
	var notes []string
	for at, row := range leaves {
		for column := len(ticket.Pivot.Rows); column < len(rows[row]); column++ {
			across := columnLabels(column)
			if across == nil || rows[row][column] == nil {
				continue
			}
			if note := partialMonth(append(slices.Clone(leafLabels[at]), across...), fields, *ticket.Partial); note != "" {
				out[[2]int{row, column}] = true
				notes = appendNew(notes, []string{note})
			}
		}
	}
	return out, notes
}

// someOf lists up to `most` notes and counts the rest.
func someOf(notes []string, most int) string {
	if len(notes) <= most {
		return strings.Join(notes, "; ")
	}
	return fmt.Sprintf("%s; and %d more", strings.Join(notes[:most], "; "), len(notes)-most)
}

// partialPeriodNote names a partial period and the days of it the data
// covers: "Oct 2026: Oct 1 – Oct 27, 2026 only".
func partialPeriodNote(day, field string, periods model.WholePeriods) string {
	_, bucket := model.SplitDimension(field)
	name := periodLabel(day, field)
	period, known := periods.Of(field)
	first, last, ok := model.PeriodBounds(day, strings.ToLower(bucket))
	if !known || !ok {
		return name
	}
	covered, _ := coveredText(period, first, last)
	if covered == "" {
		return name
	}
	return name + ": " + covered + " only"
}

// coveredText is the days from first to last that a date's data covers, "Oct
// 28 – Oct 31, 2025", and whether that is only part of them; "" when none are.
func coveredText(period model.WholePeriod, first, last time.Time) (string, bool) {
	from, to := first.Format(time.DateOnly), last.Format(time.DateOnly)
	start, end := from, to
	if period.DataFirst > from {
		from = period.DataFirst
	}
	ends := period.DataLast
	if _, monthEnd, isDay := model.PeriodBounds(ends, "month"); period.Monthly && isDay {
		// Monthly figures: the last one stands for its whole month.
		ends = monthEnd.Format(time.DateOnly)
	}
	if ends != "" && ends < to {
		to = ends
	}
	if from > to {
		return "", false
	}
	partial := from != start || to != end
	left, leftErr := time.Parse(time.DateOnly, from[:min(10, len(from))])
	right, rightErr := time.Parse(time.DateOnly, to[:min(10, len(to))])
	switch {
	case leftErr != nil || rightErr != nil:
		return "", partial
	case left.Equal(right):
		return right.Format("Jan 2, 2006"), partial
	case left.Year() != right.Year():
		return left.Format("Jan 2, 2006") + " – " + right.Format("Jan 2, 2006"), partial
	}
	return left.Format("Jan 2") + " – " + right.Format("Jan 2, 2006"), partial
}

// crossesMonths says whether a pivot has a date's months of the year on one
// axis and its years (or quarters) on the other, so each cell is a month.
func crossesMonths(rows, columns []string) bool {
	crosses := func(one, other []string) bool {
		return slices.ContainsFunc(one, func(field string) bool {
			column, bucket := model.SplitDimension(field)
			return bucket == "monthofyear" && (slices.Contains(other, column+"@year") || slices.Contains(other, column+"@quarter"))
		})
	}
	return crosses(rows, columns) || crosses(columns, rows)
}

// partialMonth is the note of the month named by a month of the year and the
// year (or quarter) beside it, when the data covers it only in part: "October
// 2025: Oct 28 – Oct 31, 2025 only"; else "".
func partialMonth(labels []any, fields []string, periods model.WholePeriods) string {
	for at, field := range fields {
		column, bucket := model.SplitDimension(field)
		if bucket != "monthofyear" || at >= len(labels) {
			continue
		}
		month, err := strconv.Atoi(strings.TrimSpace(csvValue(labels[at])))
		if err != nil || month < 1 || month > 12 {
			continue
		}
		for other, beside := range fields {
			if (beside != column+"@year" && beside != column+"@quarter") || other >= len(labels) {
				continue
			}
			day, ok := labelDay(labels[other])
			period, known := periods.Of(beside)
			if !ok || !known {
				continue
			}
			first, last, ok := model.PeriodBounds(fmt.Sprintf("%s-%02d-01", day[:4], month), "month")
			if !ok {
				continue
			}
			covered, partial := coveredText(period, first, last)
			if !partial || covered == "" {
				return ""
			}
			return first.Format("January 2006") + ": " + covered + " only"
		}
	}
	return ""
}

// groupedBlocks are a grouped chart's groups (regions) in the sheet's order,
// each with its rows' labels, passing totals by as the chart does.
func groupedBlocks(laid *model.SliceExportStream) []xlsxChartRows {
	chart := laid.Chart
	if chart == nil || !chart.Grouped || len(chart.Series) == 0 {
		return nil
	}
	var blocks []xlsxChartRows
	for at, row := range laid.Rows {
		if len(row) <= chart.Category || row[0] == nil || chart.SkipRows[at] {
			continue
		}
		_, groupTotal := row[0].(totalCell)
		_, rowTotal := row[chart.Category].(totalCell)
		if groupTotal || rowTotal {
			continue
		}
		if name := fmt.Sprint(row[0]); len(blocks) == 0 || blocks[len(blocks)-1].name != name {
			blocks = append(blocks, xlsxChartRows{name: name})
		}
		last := &blocks[len(blocks)-1]
		last.labels = append(last.labels, row[chart.Category])
	}
	return blocks
}

// groupedLeftOut names the groups of a grouped chart past those it draws.
func groupedLeftOut(laid *model.SliceExportStream) []string {
	blocks := groupedBlocks(laid)
	if len(blocks) == 0 {
		return nil
	}
	var names []string
	for _, block := range blocks[min(len(blocks), max(1, maximumChartSeries/len(laid.Chart.Series))):] {
		names = append(names, block.name.(string))
	}
	return names
}

// groupedCopied says a grouped chart's groups run their months in different
// orders, so its values are copied into the chart over a date-ordered axis.
func groupedCopied(laid *model.SliceExportStream) bool {
	blocks := groupedBlocks(laid)
	if len(blocks) == 0 {
		return false
	}
	return groupedAxis(blocks[:min(len(blocks), max(1, maximumChartSeries/len(laid.Chart.Series)))], laid.Chart.CategoryOrder) != nil
}

// joinedNames lists names as a sentence does: "A", "A and B", "A, B and C".
func joinedNames(names []string) string {
	if len(names) < 2 {
		return strings.Join(names, "")
	}
	return strings.Join(names[:len(names)-1], ", ") + " and " + names[len(names)-1]
}

// rankedValue is the value a reader ranks a pivot's rows by, as its place
// among the values and its column among the value columns (an F/U column
// follows each flagged value): the value the rows are sorted by when that is
// a variance, else a share of another value (attainment), a % difference from
// one or a difference from one, else the value the rows are sorted or ranked
// by, else the first.
func rankedValue(ticket model.ExportTicket) (value, column int) {
	values := ticket.PivotOptions.Values
	columns := make([]int, len(values))
	next := 0
	for at, value := range values {
		columns[at] = next
		next++
		if value.Flag != nil && value.Kind != "" {
			next++
		}
	}
	ranked := -1
	if order := ticket.PivotOptions.Layout.Order; order != nil && order.Value < len(values) {
		ranked = order.Value
	}
	if rule := ticket.Pivot.RowRule; ranked < 0 && rule != nil {
		ranked = slices.IndexFunc(values, func(value model.PivotExportValue) bool { return value.Measure == rule.MeasureIndex })
	}
	variances := []string{"percentOfValue", "percentDiffFromValue", "diffFromValue"}
	if ranked >= 0 && slices.Contains(variances, values[ranked].Kind) {
		return ranked, columns[ranked]
	}
	for _, kind := range variances {
		if at := slices.IndexFunc(values, func(value model.PivotExportValue) bool { return value.Kind == kind }); at >= 0 {
			return at, columns[at]
		}
	}
	if ranked >= 0 {
		return ranked, columns[ranked]
	}
	return 0, 0
}

// keptColumns are the columns of a pivot whose rows a message lists: the
// latest ones that fit beside the total when they run across time, else the
// first. from is the first of them; values counts the values under each.
func keptColumns(field string, tuples [][]any, values int, total bool) (from int, kept *model.ExportKeptColumns) {
	kept = &model.ExportKeptColumns{Of: len(tuples), Name: "columns", Total: total}
	room := model.MaximumKeptValues
	if total {
		room -= values
	}
	kept.Shown = min(max(room/max(values, 1), 1), len(tuples))
	_, bucket := model.SplitDimension(field)
	switch bucket {
	case "day", "week", "month", "quarter", "year":
		kept.Name = bucket + "s"
	}
	if model.IsPeriodField(field) {
		kept.Latest = true
	} else if len(tuples) > 0 {
		_, kept.Latest = labelDay(tuples[len(tuples)-1][0])
	}
	if kept.Latest {
		from = len(tuples) - kept.Shown
	}
	return from, kept
}

// extremeRows are the rows of a one-field pivot (regions) with the lowest and
// the highest value in the latest period, of the value a reader ranks by
// (rankedValue). Nil with fewer than two rows to compare.
func extremeRows(ticket model.ExportTicket, field string, columns []model.ExportColumn, signed []bool, lines [][]any, period any) (*model.ExportLowest, *model.ExportLowest) {
	values := ticket.PivotOptions.Values
	pick, column := rankedValue(ticket)
	if column >= len(columns) {
		return nil, nil
	}
	row := func(line []any, number float64) *model.ExportLowest {
		found := &model.ExportLowest{Field: field, Label: csvValue(line[0]), Item: model.ExportHeadline{Column: columns[column], Value: number, Signed: column < len(signed) && signed[column]}}
		found.Item.Column.Header = shareName(found.Item.Column.Header)
		if pick < len(values) && values[pick].Flag != nil && values[pick].Kind != "" && 3+column < len(line) {
			if mark, ok := line[3+column].(string); ok {
				found.Mark = mark
			}
		}
		return found
	}
	var compared []*model.ExportLowest
	key := labelKey([]any{period})
	for _, line := range lines {
		if len(line) < 2+len(columns) || labelKey(line[1:2]) != key {
			continue
		}
		number, ok := headlineNumber(line[2+column])
		if !ok {
			continue
		}
		compared = append(compared, row(line, number))
	}
	return tiedExtremes(compared)
}

// shareName is a share's or a variance's heading for a sentence: "% of Sum of
// Target sales", not the long "Sum of Net sales (% of Sum of Target sales)"
// the pivot names it by. A name of its own (Attainment) has no such tail.
func shareName(header string) string {
	if strings.HasSuffix(header, ")") {
		for _, start := range []string{" (% of ", " (% difference from "} {
			if open := strings.LastIndex(header, start); open > 0 {
				return header[open+2 : len(header)-1]
			}
		}
	}
	return header
}

// extremeLeaves are a one-field pivot's rows with the lowest and highest
// value of those a reader ranks by (rankedValue), each with its other values,
// or none when fewer than two compare.
func extremeLeaves(ticket model.ExportTicket, field string, columns []model.ExportColumn, signed []bool, rows [][]any, leaves []int) (*model.ExportLowest, *model.ExportLowest) {
	var compared []*model.ExportLowest
	values := ticket.PivotOptions.Values
	pick, column := rankedValue(ticket)
	if column >= len(columns) {
		return nil, nil
	}
	flagged := pick < len(values) && values[pick].Flag != nil && values[pick].Kind != ""
	for _, at := range leaves {
		if at >= len(rows) || len(rows[at]) < 2+column {
			continue
		}
		cells := slices.Clone(rows[at][1:])
		item := headline(columns[column:column+1], cells[column:column+1], signed[min(column, len(signed)):])
		if len(item) == 0 || item[0].Hidden != "" {
			continue
		}
		item[0].Column.Header = shareName(item[0].Column.Header)
		cells[column] = nil
		found := &model.ExportLowest{Field: field, Label: csvValue(rows[at][0]), Item: item[0], Also: headline(columns, cells, signed)}
		if flagged && column+1 < len(cells) {
			found.Mark, _ = cells[column+1].(string)
		}
		compared = append(compared, found)
	}
	return tiedExtremes(compared)
}

// periodRow is the place of the one row field that is a period (a date field
// grouped as month, quarter and so on), or -1 when none or several are.
func periodRow(fields []string) int {
	found := -1
	for at, field := range fields {
		if model.IsPeriodField(field) {
			if found >= 0 {
				return -1
			}
			found = at
		}
	}
	return found
}

// labelColumn is the column of a row field's labels: a date field grouped by
// day, week, month or year holds dates shown as the pivot shows them; other
// groupings, such as quarters, hold their names.
func labelColumn(column model.ExportColumn, field string) model.ExportColumn {
	_, bucket := model.SplitDimension(field)
	switch bucket {
	case "day":
		return model.ExportColumn{Header: column.Header, Type: "date", Format: "yyyy-mm-dd"}
	case "week":
		// A date still, labelled as the pivot labels it: Week of Oct 19, 2026.
		return model.ExportColumn{Header: column.Header, Type: "date", Format: `"Week of "mmm d, yyyy`}
	case "month":
		return model.ExportColumn{Header: column.Header, Type: "date", Format: "mmm yyyy"}
	case "year":
		return model.ExportColumn{Header: column.Header, Type: "date", Format: "yyyy"}
	case "":
		return column
	}
	return model.ExportColumn{Header: column.Header, Type: "text"}
}

// partialDateFormat is a date label column's format that marks its partial
// periods, the dates before the first whole period or after the last:
// `[<45962]mmm yyyy" (partial)";[>46295]mmm yyyy" (partial)";mmm yyyy`. The
// labels stay dates, so they sort and filter as dates. A column with no
// whole periods of its own keeps its format.
func partialDateFormat(column model.ExportColumn, periods model.WholePeriods, field string) string {
	period, ok := periods.Of(field)
	if column.Type != "date" || column.Format == "" || !ok {
		return column.Format
	}
	first, firstErr := time.Parse(time.DateOnly, period.First)
	last, lastErr := time.Parse(time.DateOnly, period.Last)
	if firstErr != nil || lastErr != nil {
		return column.Format
	}
	serial := func(day time.Time) int {
		return int(day.Sub(time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC)).Hours() / 24)
	}
	marked := column.Format + `" (partial)"`
	return fmt.Sprintf("[<%d]%s;[>%d]%s;%s", serial(first), marked, serial(last), marked, column.Format)
}

// labelValue is a row label as its column holds it.
func labelValue(label any, field string) any {
	_, bucket := model.SplitDimension(field)
	if bucket == "" || bucket == "day" || bucket == "week" || bucket == "month" || bucket == "year" {
		return label
	}
	return periodLabel(label, field)
}

// periodLabel is a label as the pivot writes it: "May 2026", "Q2 2026",
// "2026", or as it is.
// coveredDays is the days a date field's rows cover, "2025-11-03 –
// 2026-10-25", or "" when they are not known.
func coveredDays(covered *model.WholePeriods, field string) string {
	if covered == nil {
		return ""
	}
	column, _ := model.SplitDimension(field)
	for _, period := range covered.Kept {
		if strings.EqualFold(period.Column, column) && period.First != "" && period.Last != "" {
			return readableDay(period.First) + " – " + readableDay(period.Last)
		}
	}
	return ""
}

// readableDay is a date as a message reads it, "Nov 3, 2025", or the text as
// it is when it is not a date.
func readableDay(text string) string {
	day, err := time.Parse("2006-01-02", text[:min(10, len(text))])
	if err != nil {
		return text
	}
	return day.Format("Jan 2, 2006")
}

// spanLabel is one end of the run of periods a grand total covers: a month,
// quarter or year as its label; a run of days or weeks as days (the last
// week's end is its Sunday), "Nov 3, 2025".
func spanLabel(label any, field string, end bool) string {
	_, bucket := model.SplitDimension(field)
	switch {
	case label == nil:
		return periodLabel(label, field)
	case strings.EqualFold(bucket, "week"):
		text := csvValue(label)
		monday, err := time.Parse("2006-01-02", text[:min(10, len(text))])
		if err != nil {
			return text
		}
		if end {
			monday = monday.AddDate(0, 0, 6)
		}
		return monday.Format("Jan 2, 2006")
	case strings.EqualFold(bucket, "day"):
		return readableDay(csvValue(label))
	}
	return periodLabel(label, field)
}

func periodLabel(label any, field string) string {
	if label == nil {
		return "(blank)"
	}
	_, bucket := model.SplitDimension(field)
	text := csvValue(label)
	if name, ok := model.CalendarName(text, bucket); ok {
		return name
	}
	if name, ok := model.BandLabel(text, bucket); ok {
		return name
	}
	day, err := time.Parse("2006-01-02", text[:min(10, len(text))])
	if err != nil {
		return text
	}
	switch bucket {
	case "month":
		return day.Format("Jan 2006")
	case "quarter":
		return fmt.Sprintf("Q%d %d", (int(day.Month())-1)/3+1, day.Year())
	case "year":
		return day.Format("2006")
	case "week":
		// As the pivot shows it: "Week of Oct 19, 2026".
		return "Week of " + day.Format("Jan 2, 2006")
	case "day":
		return day.Format("2006-01-02")
	}
	return text
}

// comparedRow is a row and the one before it, or nil for a group's first.
type comparedRow struct{ row, before *rowGroup }

// siblingRows are the innermost rows of each group, by their group.
func siblingRows(root *rowGroup, rowCount int) map[string][]*rowGroup {
	out := map[string][]*rowGroup{}
	var collect func(group *rowGroup, depth int)
	collect = func(group *rowGroup, depth int) {
		if depth+1 == rowCount {
			out[labelKey(group.labels)] = slices.Clone(group.children)
			return
		}
		for _, child := range group.children {
			collect(child, depth+1)
		}
	}
	if root != nil && rowCount > 0 {
		collect(root, 0)
	}
	return out
}

// previousRowGroups pairs each innermost row with the one before it in its
// group. Periods (weeks, months, dates) go by time, whatever order they are
// written in, among all the group's rows (`every`); other rows go with the
// one above. With `leftOut`, a filter in the warehouse may have left rows
// out: a period is then compared only with the one right before it. This is
// previousRows in web/pivot-model.js.
func previousRowGroups(root *rowGroup, every map[string][]*rowGroup, rowFields []string, leftOut bool) [][]comparedRow {
	if len(rowFields) == 0 {
		return nil
	}
	field := rowFields[len(rowFields)-1]
	var groups [][]comparedRow
	for key, shown := range siblingRows(root, len(rowFields)) {
		type placed struct {
			row         *rowGroup
			start, next float64
		}
		var inTime []placed
		periods := true
		var pairs []comparedRow
		for _, row := range every[key] {
			label := row.labels[len(row.labels)-1]
			if start, next, ok := periodPlace(label, field); ok {
				inTime = append(inTime, placed{row, start, next})
			} else if csvValue(label) != "" {
				periods = false
				break
			} else {
				pairs = append(pairs, comparedRow{row: row})
			}
		}
		if periods && len(inTime) > 0 {
			sort.SliceStable(inTime, func(i, j int) bool { return inTime[i].start < inTime[j].start })
			for index, item := range inTime {
				pair := comparedRow{row: item.row}
				if index > 0 && (!leftOut || inTime[index-1].next == item.start) {
					pair.before = inTime[index-1].row
				}
				pairs = append(pairs, pair)
			}
			groups = append(groups, pairs)
			continue
		}
		pairs = pairs[:0]
		for index, row := range shown {
			pair := comparedRow{row: row}
			if index > 0 {
				pair.before = shown[index-1]
			}
			pairs = append(pairs, pair)
		}
		groups = append(groups, pairs)
	}
	return groups
}

var fiscalPeriodLabel = regexp.MustCompile(`^FY(\d{4})(?: ([QP])(\d{1,2}))?$`)

// periodPlace is where a row's label lies in time and where the period after
// it starts, or ok false for one that is not a period or a date.
func periodPlace(label any, field string) (start, next float64, ok bool) {
	_, bucket := model.SplitDimension(field)
	if bucket == "weekday" || bucket == "monthofyear" {
		number, err := strconv.Atoi(strings.TrimSpace(csvValue(label)))
		return float64(number), float64(number + 1), err == nil
	}
	if parts := fiscalPeriodLabel.FindStringSubmatch(csvValue(label)); parts != nil && bucket != "" {
		year, _ := strconv.Atoi(parts[1])
		number, _ := strconv.Atoi(parts[3])
		switch parts[2] {
		case "Q":
			year = year*4 + number
		case "P":
			year = year*12 + number
		}
		return float64(year), float64(year + 1), true
	}
	if moment, isTime := label.(time.Time); isTime && bucket == "" {
		at := float64(moment.Unix()) / 86400
		return at, at + 1, true
	}
	day, isDay := labelDay(label)
	if !isDay {
		return 0, 0, false
	}
	moment, err := time.Parse(time.DateOnly, day)
	if err != nil {
		return 0, 0, false
	}
	at := float64(moment.Unix()) / 86400
	if _, last, whole := model.PeriodBounds(day, bucket); whole {
		return at, float64(last.Unix())/86400 + 1, true
	}
	return at, at + 1, true
}

// previousRowCells works out, in place, a value shown against the row
// before it (this week against last), as the pivot shows it: down the
// innermost row field within each group (previousRowGroups), blank in a
// group's first row, and in subtotals and the grand total, which have no
// row before them along that field. A row of a partial period is not marked
// F or U. It works on every column's cells and on the total column's.
func previousRowCells(values []model.PivotExportValue, groups [][]comparedRow, byColumns, byRow map[int]map[cellsKey][]any, rowCount, width int, hasColumns bool, columnTuples [][]any, partial func(labels []any) bool) {
	type previousValue struct {
		at, flag int
		kind     string
		mark     *model.PivotExportFlag
	}
	var previous []previousValue
	at := 0
	for _, value := range values {
		entry := previousValue{at: at, flag: -1, kind: value.Kind, mark: value.Flag}
		at++
		if value.Flag != nil && value.Kind != "" {
			entry.flag = at
			at++
		}
		if _, ok := model.PreviousRowKinds[value.Kind]; ok && entry.at < width {
			previous = append(previous, entry)
		}
	}
	if len(previous) == 0 || rowCount == 0 {
		return
	}
	columnKeys := []string{""}
	if hasColumns {
		columnKeys = columnKeys[:0]
		for _, tuple := range columnTuples {
			columnKeys = append(columnKeys, labelKey(tuple))
		}
	}
	compare := func(cells map[cellsKey][]any, siblings []comparedRow, column string) {
		raw := make(map[*rowGroup][]any, len(siblings))
		for _, sibling := range siblings {
			if line := cells[cellsKey{labelKey(sibling.row.labels[:rowCount]), column}]; line != nil {
				raw[sibling.row] = append([]any(nil), line...)
			}
		}
		for _, sibling := range siblings {
			line := cells[cellsKey{labelKey(sibling.row.labels[:rowCount]), column}]
			if line == nil {
				continue
			}
			for _, value := range previous {
				var shown any
				mark := ""
				if before := raw[sibling.before]; sibling.before != nil && before != nil {
					number, numberOK := numericValue(raw[sibling.row][value.at])
					base, baseOK := numericValue(before[value.at])
					shown = model.ShownValue(value.kind, number, base, numberOK, baseOK)
					if hidden, ok := hiddenOf(raw[sibling.row][value.at], before[value.at]); ok {
						shown = hidden
					}
					if value.mark != nil && numberOK && baseOK && !partial(sibling.row.labels) && !partial(sibling.before.labels) {
						mark = value.mark.Mark(value.kind, number, base)
					}
				}
				line[value.at] = shown
				if value.flag >= 0 && value.flag < len(line) {
					line[value.flag] = mark
				}
			}
		}
	}
	for _, siblings := range groups {
		for _, column := range columnKeys {
			compare(byColumns[rowCount], siblings, column)
		}
		if hasColumns {
			compare(byRow[rowCount], siblings, "")
		}
	}
	// Subtotals and the grand total have no row before them along the field.
	blank := func(cells map[cellsKey][]any) {
		for _, line := range cells {
			for _, value := range previous {
				if value.at < len(line) {
					line[value.at] = nil
				}
				if value.flag >= 0 && value.flag < len(line) {
					line[value.flag] = ""
				}
			}
		}
	}
	for depth := 0; depth < rowCount; depth++ {
		blank(byColumns[depth])
		blank(byRow[depth])
	}
}
