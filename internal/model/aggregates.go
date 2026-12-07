package model

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
)

const MaximumAggregateRows = 500

// A pivot may raise its leaf cap above the grouping default, up to this many
// cells, and may have this many values. Row and column totals are bounded the
// same way, so a row that is shown always has its total.
const (
	maximumPivotLeafCells    = 5000
	maximumAggregateMeasures = 8
)

// PivotCap is the per-level bound a pivot query applies: never below the
// grouping default, and as high as the leaf cap the pivot asked for.
func PivotCap(limit int) int {
	if limit > MaximumAggregateRows {
		return limit
	}
	return MaximumAggregateRows
}

const maximumAggregateDimensions = 4

type AggregateMeasure struct {
	Column   string `json:"column,omitempty"`
	Function string `json:"function"`
	Format   string `json:"format,omitempty"`
	Decimals *int   `json:"decimals,omitempty"`
}

type PivotRowRule struct {
	MeasureIndex int     `json:"measureIndex"`
	Direction    string  `json:"direction"`
	Limit        int     `json:"limit,omitempty"`
	Operator     string  `json:"operator,omitempty"`
	Value        float64 `json:"value,omitempty"`
}

type AggregateSpec struct {
	Source            string                 `json:"source"`
	Search            string                 `json:"search"`
	Filters           []Filter               `json:"filters"`
	CalculatedColumns []CalculatedColumnSpec `json:"calculatedColumns,omitempty"`
	Dimensions        []string               `json:"dimensions"`
	Measures          []AggregateMeasure     `json:"measures"`
	Limit             int                    `json:"limit"`
}

type AggregateResult struct {
	Columns    []Column           `json:"columns"`
	Rows       []map[string]any   `json:"rows"`
	Source     DataSource         `json:"source"`
	QueryID    string             `json:"queryId"`
	SQL        string             `json:"sql,omitempty"`
	ElapsedMS  int64              `json:"elapsedMs"`
	Warehouse  string             `json:"warehouse"`
	Truncated  bool               `json:"truncated"`
	Dimensions []string           `json:"dimensions"`
	Measures   []AggregateMeasure `json:"measures"`
	Cached     bool               `json:"cached,omitempty"`
}

type PivotSpec struct {
	Source  string   `json:"source"`
	Search  string   `json:"search"`
	Filters []Filter `json:"filters"`
	// PivotFilters narrow the pivot without changing the worksheet's own
	// filters. They are folded into Filters (as groups of their own, combined
	// by AND) before anything else sees the spec.
	PivotFilters      []Filter               `json:"pivotFilters,omitempty"`
	CalculatedColumns []CalculatedColumnSpec `json:"calculatedColumns,omitempty"`
	Rows              []string               `json:"rows"`
	Columns           []string               `json:"columns"`
	Measures          []AggregateMeasure     `json:"measures"`
	RowRule           *PivotRowRule          `json:"rowRule,omitempty"`
	Limit             int                    `json:"limit"`
}

type PivotResult struct {
	Leaf         AggregateResult `json:"leaf"`
	RowTotals    AggregateResult `json:"rowTotals"`
	ColumnTotals AggregateResult `json:"columnTotals"`
	GrandTotal   AggregateResult `json:"grandTotal"`
	Rows         []string        `json:"rows"`
	Columns      []string        `json:"columns"`
}

type TableAggregator interface {
	Aggregate(context.Context, AggregateSpec) (AggregateResult, error)
}

type TablePivoter interface {
	Pivot(context.Context, PivotSpec) (PivotResult, error)
}

func ValidateAggregateSpec(spec *AggregateSpec) error {
	if len(spec.Search) > 500 {
		return errors.New("search cannot exceed 500 characters")
	}
	if spec.Limit == 0 {
		spec.Limit = MaximumAggregateRows
	}
	if spec.Limit < 1 || spec.Limit > maximumPivotLeafCells {
		return fmt.Errorf("aggregate limit must be between 1 and %d", maximumPivotLeafCells)
	}
	if len(spec.Dimensions) > maximumAggregateDimensions {
		return fmt.Errorf("aggregation supports at most %d dimensions", maximumAggregateDimensions)
	}
	if len(spec.Measures) < 1 || len(spec.Measures) > maximumAggregateMeasures {
		return fmt.Errorf("grouping requires between one and %d measures", maximumAggregateMeasures)
	}
	seenDimensions := make(map[string]bool, len(spec.Dimensions))
	for index, dimension := range spec.Dimensions {
		key := strings.TrimSpace(dimension)
		if key == "" || seenDimensions[strings.ToLower(key)] {
			return errors.New("group dimensions must be non-empty and unique")
		}
		seenDimensions[strings.ToLower(key)] = true
		spec.Dimensions[index] = key
	}
	seenMeasures := make(map[string]bool, len(spec.Measures))
	for index, measure := range spec.Measures {
		function := strings.ToLower(strings.TrimSpace(measure.Function))
		if function != "count" && function != "sum" && function != "average" && function != "min" && function != "max" {
			return fmt.Errorf("unsupported aggregate function %q", measure.Function)
		}
		column := strings.TrimSpace(measure.Column)
		if function != "count" && column == "" {
			return fmt.Errorf("%s measures require a column", function)
		}
		identity := function + "\x00" + strings.ToLower(column)
		if seenMeasures[identity] {
			return errors.New("aggregate measures must be unique")
		}
		seenMeasures[identity] = true
		format := strings.ToLower(strings.TrimSpace(measure.Format))
		if format != "" && format != "automatic" && format != "number" && format != "currency" && format != "percent" {
			return fmt.Errorf("unsupported aggregate display format %q", measure.Format)
		}
		if measure.Decimals != nil && (*measure.Decimals < 0 || *measure.Decimals > 6) {
			return errors.New("aggregate decimals must be between zero and six")
		}
		spec.Measures[index] = AggregateMeasure{Function: function, Column: column, Format: format, Decimals: measure.Decimals}
	}
	queryValidation := QuerySpec{Limit: 25, Direction: "asc", Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns}
	if err := ValidateQuerySpec(&queryValidation); err != nil {
		return err
	}
	return nil
}

// MaximumPivotFilters bounds the filters a pivot adds on top of its worksheet's.
const MaximumPivotFilters = 10

// foldPivotFilters adds the pivot's own filters to the spec's filters. Each
// keeps its AND/OR group but under a pivot-only name, so it can never join a
// worksheet filter's group, and the whole spec then validates and runs exactly
// like one with a single filter list.
func foldPivotFilters(spec *PivotSpec) error {
	if len(spec.PivotFilters) > MaximumPivotFilters {
		return fmt.Errorf("a pivot can have at most %d filters", MaximumPivotFilters)
	}
	for _, filter := range spec.PivotFilters {
		filter.Group = "pivot:" + NormalizedFilterGroup(filter)
		spec.Filters = append(spec.Filters, filter)
	}
	spec.PivotFilters = nil
	return nil
}

func ValidatePivotSpec(spec *PivotSpec) error {
	if err := foldPivotFilters(spec); err != nil {
		return err
	}
	// Either axis may be empty (rows only, or columns only), but not both.
	if len(spec.Rows) > 3 {
		return errors.New("pivot tables support at most three row fields")
	}
	if len(spec.Columns) > 2 {
		return errors.New("pivot tables support at most two column fields")
	}
	if len(spec.Rows)+len(spec.Columns) < 1 {
		return errors.New("pivot tables require at least one row or column field")
	}
	if len(spec.Rows)+len(spec.Columns) > maximumAggregateDimensions {
		return fmt.Errorf("pivot tables support at most %d combined row and column fields", maximumAggregateDimensions)
	}
	aggregateSpec := AggregateSpec{
		Source: spec.Source, Search: spec.Search, Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns,
		Dimensions: append(append([]string(nil), spec.Rows...), spec.Columns...), Measures: spec.Measures, Limit: spec.Limit,
	}
	if err := ValidateAggregateSpec(&aggregateSpec); err != nil {
		return err
	}
	spec.Rows = append([]string(nil), aggregateSpec.Dimensions[:len(spec.Rows)]...)
	spec.Columns = append([]string(nil), aggregateSpec.Dimensions[len(spec.Rows):]...)
	spec.Measures = aggregateSpec.Measures
	spec.Limit = aggregateSpec.Limit
	if spec.RowRule != nil {
		rule := *spec.RowRule
		if len(spec.Rows) == 0 {
			return errors.New("a row ranking needs at least one row field")
		}
		if rule.MeasureIndex < 0 || rule.MeasureIndex >= len(spec.Measures) {
			return errors.New("pivot row rule requires a configured measure")
		}
		rule.Direction = strings.ToLower(strings.TrimSpace(rule.Direction))
		if rule.Direction != "asc" && rule.Direction != "desc" {
			return errors.New("pivot row rule direction must be asc or desc")
		}
		if rule.Limit < 0 || rule.Limit > 100 {
			return errors.New("pivot row rule limit must be between zero and 100")
		}
		rule.Operator = strings.ToLower(strings.TrimSpace(rule.Operator))
		if rule.Operator != "" && rule.Operator != "greater_than" && rule.Operator != "greater_than_or_equal" && rule.Operator != "less_than" && rule.Operator != "less_than_or_equal" {
			return fmt.Errorf("unsupported pivot value operator %q", rule.Operator)
		}
		spec.RowRule = &rule
	}
	return nil
}

func pivotRowTuple(row map[string]any, fields []string) string {
	parts := make([]string, len(fields))
	for index, field := range fields {
		parts[index] = fmt.Sprintf("%#v", row[field])
	}
	return strings.Join(parts, "\x1f")
}

func ApplyPivotRowRule(result *PivotResult, spec PivotSpec) {
	if result == nil || spec.RowRule == nil {
		return
	}
	rule := spec.RowRule
	measureKey := AggregateColumnKey(spec.Measures[rule.MeasureIndex])
	rows := append([]map[string]any(nil), result.RowTotals.Rows...)
	filtered := rows[:0]
	for _, row := range rows {
		value, err := strconv.ParseFloat(fmt.Sprint(row[measureKey]), 64)
		if err != nil {
			continue
		}
		keep := rule.Operator == "" || rule.Operator == "greater_than" && value > rule.Value || rule.Operator == "greater_than_or_equal" && value >= rule.Value || rule.Operator == "less_than" && value < rule.Value || rule.Operator == "less_than_or_equal" && value <= rule.Value
		if keep {
			filtered = append(filtered, row)
		}
	}
	sort.SliceStable(filtered, func(left, right int) bool {
		a, _ := strconv.ParseFloat(fmt.Sprint(filtered[left][measureKey]), 64)
		b, _ := strconv.ParseFloat(fmt.Sprint(filtered[right][measureKey]), 64)
		if a == b {
			return pivotRowTuple(filtered[left], spec.Rows) < pivotRowTuple(filtered[right], spec.Rows)
		}
		if rule.Direction == "desc" {
			return a > b
		}
		return a < b
	})
	if rule.Limit > 0 && len(filtered) > rule.Limit {
		filtered = filtered[:rule.Limit]
	}
	allowed := make(map[string]int, len(filtered))
	for index, row := range filtered {
		allowed[pivotRowTuple(row, spec.Rows)] = index
	}
	leaves := result.Leaf.Rows[:0]
	for _, row := range result.Leaf.Rows {
		if _, found := allowed[pivotRowTuple(row, spec.Rows)]; found {
			leaves = append(leaves, row)
		}
	}
	sort.SliceStable(leaves, func(left, right int) bool {
		return allowed[pivotRowTuple(leaves[left], spec.Rows)] < allowed[pivotRowTuple(leaves[right], spec.Rows)]
	})
	result.RowTotals.Rows = filtered
	result.Leaf.Rows = leaves
}

func PivotAggregateRequests(spec PivotSpec) []AggregateSpec {
	base := AggregateSpec{Source: spec.Source, Search: spec.Search, Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns, Measures: spec.Measures}
	return []AggregateSpec{
		{Source: base.Source, Search: base.Search, Filters: base.Filters, CalculatedColumns: base.CalculatedColumns, Dimensions: append(append([]string(nil), spec.Rows...), spec.Columns...), Measures: base.Measures, Limit: spec.Limit},
		{Source: base.Source, Search: base.Search, Filters: base.Filters, CalculatedColumns: base.CalculatedColumns, Dimensions: spec.Rows, Measures: base.Measures, Limit: PivotCap(spec.Limit)},
		{Source: base.Source, Search: base.Search, Filters: base.Filters, CalculatedColumns: base.CalculatedColumns, Dimensions: spec.Columns, Measures: base.Measures, Limit: PivotCap(spec.Limit)},
		{Source: base.Source, Search: base.Search, Filters: base.Filters, CalculatedColumns: base.CalculatedColumns, Dimensions: nil, Measures: base.Measures, Limit: 1},
	}
}

func AggregateColumnKey(measure AggregateMeasure) string {
	column := strings.TrimSpace(measure.Column)
	if column == "" {
		column = "rows"
	}
	return "__aggregate__" + strings.ToLower(strings.TrimSpace(measure.Function)) + "__" + column
}

func AggregateColumnLabel(measure AggregateMeasure, column Column) string {
	name := column.Label
	if strings.TrimSpace(measure.Column) == "" {
		name = "Rows"
	}
	function := strings.ToLower(measure.Function)
	if function == "average" {
		function = "Average"
	} else {
		function = strings.ToUpper(function[:1]) + function[1:]
	}
	return function + " of " + name
}
