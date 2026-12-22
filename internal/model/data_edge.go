package model

import (
	"context"
	"errors"
	"fmt"
	"strings"
)

// DataEdgeRequest is Ctrl with Up or Down from a cell beyond the rows the
// browser holds: where the filled run in one column ends, in the order the
// session's pages use, as in other spreadsheets.
type DataEdgeRequest struct {
	Column    string `json:"column"`
	Row       int64  `json:"row"`       // the current row, counted from 1
	Direction string `json:"direction"` // "up" or "down"
}

// DataEdgeResult is the row to go to. Exact is false when the search stopped
// at its limit (DataEdgeScanLimit rows) without reaching an edge, so another
// press goes on from there.
type DataEdgeResult struct {
	Row     int64  `json:"row"`
	Exact   bool   `json:"exact"`
	Rows    int64  `json:"rows"` // rows in the result, as counted for the jump
	QueryID string `json:"queryId,omitempty"`
}

// DataEdgeScanLimit is how many rows one press reads at most, past a count.
const DataEdgeScanLimit = 100_000

// ErrDataEdgeUnsupported says this provider cannot look beyond the loaded rows
// for this view (for a jump or a find); the browser then keeps to what it holds.
var ErrDataEdgeUnsupported = errors.New("this view cannot look beyond the loaded rows")

type DataEdgeFinder interface {
	DataEdge(context.Context, QuerySpec, DataEdgeRequest) (DataEdgeResult, error)
}

// Validate checks the request, naming what is wrong.
func (request *DataEdgeRequest) Validate() error {
	request.Column = strings.TrimSpace(request.Column)
	if request.Column == "" {
		return errors.New("choose a column")
	}
	if request.Row < 1 || request.Row > 1_000_000_000_000 {
		return errors.New("row must be between 1 and 1,000,000,000,000")
	}
	if request.Direction != "up" && request.Direction != "down" {
		return fmt.Errorf("direction must be up or down, not %q", request.Direction)
	}
	return nil
}

// Step is +1 for down and -1 for up.
func (request DataEdgeRequest) Step() int {
	if request.Direction == "up" {
		return -1
	}
	return 1
}

// FindDataEdge is where the jump lands along positions 0 to length-1, from
// position from: from a filled cell whose neighbour is filled, the last filled
// cell before a blank; otherwise the next filled cell. When there is no such
// stop it runs to the end, and reachedEnd says so. The browser's dataEdge in
// web/app/grid-navigation.js follows the same rule.
func FindDataEdge(filled func(int) bool, length, from, step int) (index int, reachedEnd bool) {
	last := length - 1
	inside := func(at int) bool { return at >= 0 && at <= last }
	at := from
	if !inside(at + step) {
		return at, true
	}
	if filled(at) && filled(at+step) {
		for inside(at+step) && filled(at+step) {
			at += step
		}
		return at, !inside(at + step)
	}
	at += step
	for inside(at) && !filled(at) {
		at += step
	}
	if inside(at) {
		return at, false
	}
	return at - step, true
}

// FilledValue is whether a cell counts as filled: not null and not empty text.
func FilledValue(value any) bool {
	if value == nil {
		return false
	}
	if text, ok := value.(string); ok {
		return text != ""
	}
	return true
}

// DataEdgeFromCounts settles a jump from the row count and the blank count
// alone, which needs no ordering: a column with no blanks, or only blanks,
// runs to the first or last row. ok is false when the rows must be read.
func DataEdgeFromCounts(request DataEdgeRequest, rows, blanks int64) (DataEdgeResult, bool) {
	step := int64(request.Step())
	if rows == 0 {
		return DataEdgeResult{Row: 1, Exact: true}, true
	}
	if request.Row+step < 1 || request.Row+step > rows {
		return DataEdgeResult{Row: min(max(request.Row, 1), rows), Exact: true, Rows: rows}, true
	}
	if blanks == 0 || blanks == rows {
		end := rows
		if step < 0 {
			end = 1
		}
		return DataEdgeResult{Row: end, Exact: true, Rows: rows}, true
	}
	return DataEdgeResult{}, false
}

// DataEdgeWindow is the rows to read for a jump: offset is the first row's
// position from 0, and from is the current row's place within the window.
func DataEdgeWindow(request DataEdgeRequest, rows int64) (offset int64, length int, from int) {
	if request.Step() > 0 {
		end := min(rows, request.Row+DataEdgeScanLimit)
		return request.Row - 1, int(end - request.Row + 1), 0
	}
	start := max(1, request.Row-DataEdgeScanLimit)
	return start - 1, int(request.Row - start + 1), int(request.Row - start)
}

// DataEdgeInWindow finds the edge among a window's values and turns it into a
// row number. A run that reaches the window's edge is exact only when that
// edge is also the first or last row of the result.
func DataEdgeInWindow(request DataEdgeRequest, rows, offset int64, values []any, from int) DataEdgeResult {
	index, reachedEnd := FindDataEdge(func(at int) bool { return FilledValue(values[at]) }, len(values), from, request.Step())
	row := offset + int64(index) + 1
	exact := !reachedEnd || row == 1 || row == rows
	return DataEdgeResult{Row: row, Exact: exact, Rows: rows}
}
