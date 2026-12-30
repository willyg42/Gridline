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
	// Values asks for several values at once, as a column of lookups filled
	// down needs, in place of Value: all of them text, or all numbers. The
	// result's Each answers them in this order.
	Values []any `json:"values,omitempty"`
	// Position asks too where the row is, counted from 1 in the order of the
	// pages, as MATCH and XMATCH do; with Last, the last matching row.
	Position bool `json:"position,omitempty"`
	Last     bool `json:"last,omitempty"`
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
	// Position is the found row's place, when the request asked for it.
	Position int64 `json:"position,omitempty"`
	// Each answers the request's Values, one each.
	Each []LookupResult `json:"each,omitempty"`
}

// LookupFinder looks a value up across a session's result.
type LookupFinder interface {
	Lookup(context.Context, QuerySpec, LookupRequest) (LookupResult, error)
}

const maximumLookupText = 1000
const maximumLookupReturns = 20

// MaximumLookupValues is how many values one request looks up together.
const MaximumLookupValues = 500

// Validate checks the request, naming what is wrong. A number arrives from
// JSON as a float64; anything other than text or a number is refused.
func (request *LookupRequest) Validate() error {
	request.Column = strings.TrimSpace(request.Column)
	if request.Column == "" {
		return errors.New("choose the column to look in")
	}
	if err := request.validateValues(); err != nil {
		return err
	}
	if request.Position && len(request.Values) > 0 {
		return errors.New("a row's place is asked for one value at a time")
	}
	if request.Last && !request.Position {
		return errors.New("only a row's place is asked from the last")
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

func (request *LookupRequest) validateValues() error {
	values := request.Values
	if len(values) == 0 {
		values = []any{request.Value}
	} else if request.Value != nil {
		return errors.New("look up one value, or a list of them")
	}
	if len(values) > MaximumLookupValues {
		return fmt.Errorf("a lookup takes at most %d values at once", MaximumLookupValues)
	}
	numbers := 0
	for _, value := range values {
		switch typed := value.(type) {
		case string:
			if len(typed) > maximumLookupText {
				return fmt.Errorf("a lookup value can be at most %d characters", maximumLookupText)
			}
		case float64:
			numbers++
		default:
			return errors.New("look up text or a number")
		}
	}
	if numbers > 0 && numbers < len(values) {
		return errors.New("look up text and numbers separately")
	}
	return nil
}

// One is the request for one of its Values.
func (request LookupRequest) One(value any) LookupRequest {
	request.Value, request.Values = value, nil
	return request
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
