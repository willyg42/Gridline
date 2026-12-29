package model

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
)

// LookupRequest asks for the first row of a session's result whose column
// equals a value, as XLOOKUP and VLOOKUP over whole columns do, and for that
// row's values in the Return columns. Text matches ignoring case; a number
// matches a cell with the same number.
type LookupRequest struct {
	Column  string   `json:"column"`
	Value   any      `json:"value"`
	Returns []string `json:"returns"`
}

// LookupResult is the matching row's values, in the order of Returns. Found
// is false when no row matched. Unavailable is true when this view cannot be
// searched beyond the loaded rows, which is never the same as no match; Reason
// says why, where that is known.
type LookupResult struct {
	Found       bool   `json:"found"`
	Values      []any  `json:"values,omitempty"`
	Unavailable bool   `json:"unavailable,omitempty"`
	Reason      string `json:"reason,omitempty"`
	QueryID     string `json:"queryId,omitempty"`
}

// LookupFinder looks a value up across a session's result.
type LookupFinder interface {
	Lookup(context.Context, QuerySpec, LookupRequest) (LookupResult, error)
}

const maximumLookupText = 1000
const maximumLookupReturns = 20

// Validate checks the request, naming what is wrong. A number arrives from
// JSON as a float64; anything other than text or a number is refused.
func (request *LookupRequest) Validate() error {
	request.Column = strings.TrimSpace(request.Column)
	if request.Column == "" {
		return errors.New("choose the column to look in")
	}
	switch value := request.Value.(type) {
	case string:
		if len(value) > maximumLookupText {
			return fmt.Errorf("a lookup value can be at most %d characters", maximumLookupText)
		}
	case float64:
	default:
		return errors.New("look up text or a number")
	}
	if len(request.Returns) == 0 {
		return errors.New("choose the column to return")
	}
	if len(request.Returns) > maximumLookupReturns {
		return fmt.Errorf("a lookup returns at most %d columns", maximumLookupReturns)
	}
	for index, column := range request.Returns {
		request.Returns[index] = strings.TrimSpace(column)
		if request.Returns[index] == "" {
			return errors.New("choose the column to return")
		}
	}
	return nil
}

// LookupMatches reports whether a cell equals the looked-up value, as the
// warehouse compares them: a number against the cell read as a number, text
// against the cell's text ignoring case.
func LookupMatches(cell, value any) bool {
	text := ""
	if cell != nil {
		text = strings.TrimSpace(fmt.Sprint(cell))
	}
	if number, ok := value.(float64); ok {
		parsed, err := strconv.ParseFloat(text, 64)
		return err == nil && text != "" && parsed == number
	}
	return strings.EqualFold(text, strings.TrimSpace(value.(string)))
}
