package model

import (
	"context"
	"errors"
	"fmt"
	"strings"
)

// FindRequest is Enter in the find bar once the loaded rows hold no further
// match: the next row, after (down) or before (up) the given row, with a cell
// that contains the text, in the order the session's pages use.
type FindRequest struct {
	Text      string   `json:"text"`
	Columns   []string `json:"columns"`   // the columns on screen
	Row       int64    `json:"row"`       // the search starts after or before this row; 0 or rows+1 for an end
	Direction string   `json:"direction"` // "up" or "down"
}

// FindResult is the matching row, counted from 1. Found is false when no row
// matched; Exact is false when the search stopped at FindScanLimit rows, so
// another press goes on from Row.
type FindResult struct {
	Row     int64  `json:"row"`
	Found   bool   `json:"found"`
	Exact   bool   `json:"exact"`
	Rows    int64  `json:"rows"`
	QueryID string `json:"queryId,omitempty"`
}

// FindScanLimit is how many rows one press reads at most.
const FindScanLimit = 100_000

const maximumFindText = 200
const maximumFindColumns = 200

// FindFinder finds the next matching row of a session's result.
type FindFinder interface {
	FindNext(context.Context, QuerySpec, FindRequest) (FindResult, error)
}

// Validate checks the request, naming what is wrong.
func (request *FindRequest) Validate() error {
	request.Text = strings.TrimSpace(request.Text)
	if request.Text == "" {
		return errors.New("type something to find")
	}
	if len(request.Text) > maximumFindText {
		return fmt.Errorf("find text can be at most %d characters", maximumFindText)
	}
	if len(request.Columns) == 0 || len(request.Columns) > maximumFindColumns {
		return fmt.Errorf("find needs between 1 and %d columns", maximumFindColumns)
	}
	if request.Row < 0 || request.Row > 1_000_000_000_001 {
		return errors.New("row must be between 0 and 1,000,000,000,001")
	}
	if request.Direction != "up" && request.Direction != "down" {
		return fmt.Errorf("direction must be up or down, not %q", request.Direction)
	}
	return nil
}

// FindWindow is the rows one press reads: offset is the first row's position
// from 0. The row the search starts from is not included.
func FindWindow(request FindRequest, rows int64) (offset int64, length int) {
	if request.Direction == "down" {
		start := min(max(request.Row, 0), rows)
		return start, int(min(rows-start, FindScanLimit))
	}
	end := min(max(request.Row-1, 0), rows) // the last row to read, counted from 1
	start := max(1, end-FindScanLimit+1)
	if end < 1 {
		return 0, 0
	}
	return start - 1, int(end - start + 1)
}

// FindInWindow picks the first match going down, or the last going up, among
// a window's matches; matched(i) says whether the window's i-th row matches.
func FindInWindow(request FindRequest, rows, offset int64, length int, matched func(int) bool) FindResult {
	if request.Direction == "down" {
		for index := 0; index < length; index++ {
			if matched(index) {
				return FindResult{Row: offset + int64(index) + 1, Found: true, Exact: true, Rows: rows}
			}
		}
		end := offset + int64(length)
		return FindResult{Row: end, Exact: end >= rows, Rows: rows}
	}
	for index := length - 1; index >= 0; index-- {
		if matched(index) {
			return FindResult{Row: offset + int64(index) + 1, Found: true, Exact: true, Rows: rows}
		}
	}
	return FindResult{Row: offset + 1, Exact: offset == 0, Rows: rows}
}

// FindFormula is a calculated-column formula that is true where any of the
// named columns contains the text, ignoring case. Columns whose name cannot be
// written as a reference are left out; ok is false when none is left.
func FindFormula(text string, columns []string) (string, bool) {
	literal := `"` + strings.ReplaceAll(text, `"`, `""`) + `"`
	terms := make([]string, 0, len(columns))
	for _, column := range columns {
		if column == "" || strings.ContainsAny(column, "[]") {
			continue
		}
		terms = append(terms, fmt.Sprintf("CONTAINS([%s], %s)", column, literal))
	}
	if len(terms) == 0 {
		return "", false
	}
	// OR takes at most 20 arguments, so longer lists are nested.
	for len(terms) > 1 {
		grouped := make([]string, 0, (len(terms)+19)/20)
		for start := 0; start < len(terms); start += 20 {
			end := min(start+20, len(terms))
			if end-start == 1 {
				grouped = append(grouped, terms[start])
			} else {
				grouped = append(grouped, "OR("+strings.Join(terms[start:end], ", ")+")")
			}
		}
		terms = grouped
	}
	return "=" + terms[0], true
}
