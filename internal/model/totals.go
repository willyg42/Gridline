package model

import (
	"context"
	"errors"
	"fmt"
	"strings"
)

// TotalsRequest asks for the selection summary of whole columns: when a
// column heading is selected, its count, sum, average, minimum and maximum
// over every row of the session's result, not only the loaded rows.
type TotalsRequest struct {
	Columns []string `json:"columns"`
	// When keeps only the rows whose columns meet every criterion, as COUNTIF
	// and COUNTIFS do. Rows is then the number of rows that meet them all.
	When []TotalsCondition `json:"when,omitempty"`
	// Rows limits the totals to a stretch of the result, counted from 1 in the
	// session's order, as a selection made with Ctrl+Shift and an arrow covers.
	Rows *RowRange `json:"rows,omitempty"`
	// Percentiles asks for the values these shares (0 to 1) of the column's
	// numbers are at or below, as MEDIAN (0.5), QUARTILE and PERCENTILE do. They
	// are of one column: several columns' percentiles do not add up.
	Percentiles []float64 `json:"percentiles,omitempty"`
}

// RowRange is the rows From through To of a session's result, counted from 1.
type RowRange struct {
	From int64 `json:"from"`
	To   int64 `json:"to"`
}

// MaximumTotalsConditions is how many criteria one totals request may combine.
const MaximumTotalsConditions = 20

// TotalsCondition is a column and a criterion written the spreadsheet way.
type TotalsCondition struct {
	Column    string `json:"column"`
	Criterion string `json:"criterion"`
}

// Totals is the summary over the columns together, as the browser shows it
// for a selection: Count is the filled cells, and the number figures cover
// the cells of number columns. Sum, Average, Minimum and Maximum are nil when
// no number column holds a number.
type Totals struct {
	Rows    int64    `json:"rows"`
	Count   int64    `json:"count"`
	Numbers int64    `json:"numbers"`
	Sum     *float64 `json:"sum"`
	Average *float64 `json:"average"`
	Minimum *float64 `json:"minimum"`
	Maximum *float64 `json:"maximum"`
	// Percentiles answer the request's, in its order, nil where the column
	// holds no number. PercentilesApproximate says they are estimates.
	Percentiles            []*float64 `json:"percentiles,omitempty"`
	PercentilesApproximate bool       `json:"percentilesApproximate,omitempty"`
	QueryID                string     `json:"queryId,omitempty"`
	// Unavailable is true when this view cannot be totalled beyond the loaded
	// rows. The browser asks on every column selection, so this is an answer,
	// not an error. Reason says why in words for the person, and what would
	// make it possible, where that is known.
	Unavailable bool   `json:"unavailable,omitempty"`
	Reason      string `json:"reason,omitempty"`
}

// Reasons read on from "No exact total: ", so they start in lower case.

// UnfixedOrderReason is why a stretch of an unsorted table with no known key
// is not totalled: the rows Snowflake would add up need not be those shown.
const UnfixedOrderReason = "the rows have no fixed order until you sort, search or filter"

const (
	maximumTotalsColumns     = 50
	maximumTotalsPercentiles = 10
)

// TotalsProvider sums whole columns of a session's result.
type TotalsProvider interface {
	Totals(context.Context, QuerySpec, TotalsRequest) (Totals, error)
}

// Validate checks the request, naming what is wrong.
func (request *TotalsRequest) Validate() error {
	if len(request.Columns) == 0 {
		return errors.New("choose a column")
	}
	if len(request.Columns) > maximumTotalsColumns {
		return fmt.Errorf("totals cover at most %d columns at once", maximumTotalsColumns)
	}
	for index, column := range request.Columns {
		request.Columns[index] = strings.TrimSpace(column)
		if request.Columns[index] == "" {
			return errors.New("choose a column")
		}
	}
	if request.Rows != nil && (request.Rows.From < 1 || request.Rows.To < request.Rows.From || request.Rows.To > 1_000_000_000_000) {
		return errors.New("choose rows from 1 onward, the first before the last")
	}
	if len(request.Percentiles) > 0 && len(request.Columns) != 1 {
		return errors.New("a median or percentile is worked out over one column at a time")
	}
	if len(request.Percentiles) > maximumTotalsPercentiles {
		return fmt.Errorf("totals take at most %d percentiles", maximumTotalsPercentiles)
	}
	for _, share := range request.Percentiles {
		if !(share >= 0 && share <= 1) {
			return errors.New("a percentile is a share from 0 to 1")
		}
	}
	if len(request.When) > MaximumTotalsConditions {
		return fmt.Errorf("totals take at most %d conditions", MaximumTotalsConditions)
	}
	for index := range request.When {
		when := &request.When[index]
		when.Column = strings.TrimSpace(when.Column)
		if when.Column == "" {
			return errors.New("choose the column a condition applies to")
		}
		if _, err := ParseCriterion(when.Criterion); err != nil {
			return err
		}
	}
	return nil
}

// ColumnTotals is one column's part of a Totals.
type ColumnTotals struct {
	Count, Numbers        int64
	Sum, Minimum, Maximum *float64
}

// CombineTotals adds columns' totals together into one summary.
func CombineTotals(rows int64, columns []ColumnTotals) Totals {
	totals := Totals{Rows: rows}
	for _, column := range columns {
		totals.Count += column.Count
		totals.Numbers += column.Numbers
		if column.Sum != nil {
			sum := *column.Sum
			if totals.Sum != nil {
				sum += *totals.Sum
			}
			totals.Sum = &sum
		}
		if column.Minimum != nil && (totals.Minimum == nil || *column.Minimum < *totals.Minimum) {
			value := *column.Minimum
			totals.Minimum = &value
		}
		if column.Maximum != nil && (totals.Maximum == nil || *column.Maximum > *totals.Maximum) {
			value := *column.Maximum
			totals.Maximum = &value
		}
	}
	if totals.Sum != nil && totals.Numbers > 0 {
		average := *totals.Sum / float64(totals.Numbers)
		totals.Average = &average
	}
	return totals
}

// NumberColumnType is whether a column of this type is summed.
func NumberColumnType(columnType string) bool {
	return columnType == "number" || columnType == "currency" || columnType == "percent"
}
