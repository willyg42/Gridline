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
	// Spread asks how far the numbers lie from their average too, for STDEV
	// and VAR.
	Spread bool `json:"spread,omitempty"`
	// Nth asks only for the column's Nth largest or smallest number, as LARGE
	// and SMALL do: exact, and of one column.
	Nth *NthNumber `json:"nth,omitempty"`
	// Distinct asks too how many different values the column holds, blanks left
	// out, exactly: of one column, as several columns' do not add up.
	Distinct bool `json:"distinct,omitempty"`
	// Times are number columns multiplied, row by row, into the one column in
	// Columns before it is totalled, as SUMPRODUCT of whole columns does.
	Times []string `json:"times,omitempty"`
	// Each asks for the same totals under several sets of conditions at once,
	// as a report of SUMIFS that differ only in their criteria needs. The
	// result's Each answers them in this order.
	Each [][]TotalsCondition `json:"each,omitempty"`
}

// NthNumber is the Count-th number of a column counted from its largest, or
// from its smallest. Equal numbers each count.
type NthNumber struct {
	Count   int64 `json:"count"`
	Largest bool  `json:"largest,omitempty"`
}

// RowRange is the rows From through To of a session's result, counted from 1.
type RowRange struct {
	From int64 `json:"from"`
	To   int64 `json:"to"`
}

// MaximumTotalsConditions is how many criteria one totals request may combine.
const MaximumTotalsConditions = 20

// MaximumTotalsEach is how many sets of conditions one totals request takes.
const MaximumTotalsEach = 100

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
	// Deviations is the sum of the numbers' squared distances from their
	// average, when Spread was asked for: divided by one less than Numbers it
	// is the sample variance, by Numbers the population's.
	Deviations *float64 `json:"deviations,omitempty"`
	// NthNumber answers the request's Nth, nil where the column holds fewer
	// numbers. The figures above are then not worked out.
	NthNumber *float64 `json:"nthNumber,omitempty"`
	// Distinct is how many different values the column holds, when asked for.
	Distinct *int64 `json:"distinct,omitempty"`
	// Each answers the request's Each, one each.
	Each    []Totals `json:"each,omitempty"`
	QueryID string   `json:"queryId,omitempty"`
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
	maximumTotalsTimes       = 4
	// MaximumNth is how far from the end LARGE and SMALL reach: finding a
	// number deep in a very long column would sort all of it.
	MaximumNth = 10_000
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
	if request.Nth != nil {
		if len(request.Columns) != 1 {
			return errors.New("the Nth largest or smallest number is found in one column at a time")
		}
		if request.Nth.Count < 1 || request.Nth.Count > MaximumNth {
			return fmt.Errorf("the largest and smallest numbers are found up to the 10,000th")
		}
		if request.Spread || request.Distinct || len(request.Percentiles) > 0 {
			return errors.New("ask for the Nth number by itself")
		}
	}
	if request.Distinct && len(request.Columns) != 1 {
		return errors.New("different values are counted in one column at a time")
	}
	if len(request.Times) > 0 {
		if len(request.Columns) != 1 || len(request.Times) > maximumTotalsTimes {
			return fmt.Errorf("one column is multiplied by at most %d others", maximumTotalsTimes)
		}
		if request.Nth != nil || request.Spread || request.Distinct || len(request.Percentiles) > 0 {
			return errors.New("columns multiplied together are only totalled")
		}
		for index, column := range append([]string{request.Columns[0]}, request.Times...) {
			column = strings.TrimSpace(column)
			if column == "" || strings.ContainsAny(column, "[]") {
				return errors.New("choose a column")
			}
			if index > 0 {
				request.Times[index-1] = column
			}
		}
	}
	if len(request.Each) > 0 {
		if len(request.When) > 0 || request.Rows != nil || request.Nth != nil || request.Spread || request.Distinct || len(request.Percentiles) > 0 {
			return errors.New("several totals at once differ only in their conditions")
		}
		if len(request.Each) > MaximumTotalsEach {
			return fmt.Errorf("at most %d totals are worked out at once", MaximumTotalsEach)
		}
		for _, when := range request.Each {
			if err := validateConditions(when); err != nil {
				return err
			}
		}
	}
	return validateConditions(request.When)
}

func validateConditions(conditions []TotalsCondition) error {
	if len(conditions) > MaximumTotalsConditions {
		return fmt.Errorf("totals take at most %d conditions", MaximumTotalsConditions)
	}
	for index := range conditions {
		when := &conditions[index]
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

// One is the request for one of its Each.
func (request TotalsRequest) One(when []TotalsCondition) TotalsRequest {
	request.When, request.Each = when, nil
	return request
}

// ColumnTotals is one column's part of a Totals.
type ColumnTotals struct {
	Count, Numbers        int64
	Sum, Minimum, Maximum *float64
	// Deviations is as Totals has it, nil unless it was asked for.
	Deviations *float64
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
		totals.Deviations = combinedDeviations(columns, average)
	}
	return totals
}

// combinedDeviations is the columns' squared distances from the average of all
// their numbers together: each column's own, and its average's distance from
// that one for each of its numbers. Nil when a column's are not known.
func combinedDeviations(columns []ColumnTotals, average float64) *float64 {
	total := 0.0
	for _, column := range columns {
		if column.Numbers == 0 {
			continue
		}
		if column.Deviations == nil || column.Sum == nil {
			return nil
		}
		away := *column.Sum/float64(column.Numbers) - average
		total += *column.Deviations + float64(column.Numbers)*away*away
	}
	return &total
}

// ProductColumnKey names the column Product adds.
const ProductColumnKey = "__calculated__product"

// Product is the request with Times worked out: the view gains a calculated
// column of the columns multiplied, which the totals are then of. It is built
// here, from column keys alone, and compiled as any calculated column is.
func (request TotalsRequest) Product(spec QuerySpec) (QuerySpec, TotalsRequest) {
	if len(request.Times) == 0 {
		return spec, request
	}
	factors := append([]string{request.Columns[0]}, request.Times...)
	spec.CalculatedColumns = append(append([]CalculatedColumnSpec(nil), spec.CalculatedColumns...), CalculatedColumnSpec{
		Key: ProductColumnKey, Name: ProductColumnKey, Expression: "=[" + strings.Join(factors, "]*[") + "]", Type: "number",
	})
	request.Columns, request.Times = []string{ProductColumnKey}, nil
	return spec, request
}

// NumberColumnType is whether a column of this type is summed.
func NumberColumnType(columnType string) bool {
	return columnType == "number" || columnType == "currency" || columnType == "percent"
}
