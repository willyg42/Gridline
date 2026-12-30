package model

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

const MaximumAggregateRows = 500

// PivotLeafLimit is the most cells a pivot grid of this many values may ask
// for. Each cell carries every value, so past 25,000 cells the values count
// too: 100,000 cells of one or two values, 25,000 of any. This bounds what the
// server keeps and what the browser reads and draws.
func PivotLeafLimit(values int) int {
	return max(pivotLeafCellsAnyValues, min(maximumPivotLeafCells, maximumPivotLeafValues/max(1, values)))
}

// MaximumLaidOutCells bounds the cells of a pivot laid out in an Excel file or
// a scheduled email, which is held in memory while it is written, whatever
// the grid on screen may show.
const MaximumLaidOutCells = 25_000

// MaximumRankedGroups bounds the groups read to rank a pivot's rows when the
// provider cannot rank them itself, unless the pivot's cell limit is higher.
const MaximumRankedGroups = 20_000

// A pivot may raise its leaf cap above the grouping default, up to this many
// cells, and may have this many values. Row and column totals are bounded the
// same way, so a row that is shown always has its total.
const (
	maximumPivotLeafCells    = 100_000
	pivotLeafCellsAnyValues  = 25_000
	maximumPivotLeafValues   = 200_000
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

const maximumAggregateDimensions = 6

type AggregateMeasure struct {
	Column   string `json:"column,omitempty"`
	Function string `json:"function"`
	Format   string `json:"format,omitempty"`
	Decimals *int   `json:"decimals,omitempty"`
	// When limits the measure to the rows that meet one condition ("sum of net
	// sales where status is Open"). It is evaluated inside the same grouping
	// query, so totals and subtotals count only those rows too.
	When *Filter `json:"when,omitempty"`
	// Denominator is the second column of a ratio measure: the sum of Column
	// divided by the sum of Denominator, so a ratio is computed from totals
	// instead of adding up row-level ratios.
	Denominator string `json:"denominator,omitempty"`
	// TimeRule says how a sum is combined across time, for a balance that
	// cannot be added across dates: "last" or "first" sums only the rows on the
	// latest or earliest TimeColumn date within each group, and "average"
	// divides the sum by the number of dates that have rows. Other dimensions
	// are still added up.
	TimeRule   string `json:"timeRule,omitempty"`
	TimeColumn string `json:"timeColumn,omitempty"`
	// Support marks a count of the rows behind another value, which the server
	// adds to hide small groups; a request never sets it.
	Support bool `json:"-"`
}

// MeasureTimeRules are the ways a sum can be combined across time.
var MeasureTimeRules = map[string]string{"last": "last date", "first": "first date", "average": "average per date"}

// validateMeasureCondition cleans a measure's condition. Its column and
// operator are checked against the source's columns when the query is built.
// A list of values is not accepted, so the condition can be named in the
// measure's key.
func validateMeasureCondition(when *Filter) (*Filter, error) {
	if when == nil {
		return nil, nil
	}
	condition := Filter{Column: strings.TrimSpace(when.Column), Operator: strings.ToLower(strings.TrimSpace(when.Operator)), Value: when.Value, ValueTo: when.ValueTo}
	if condition.Column == "" || condition.Operator == "" {
		return nil, errors.New("a value's condition needs a column and an operator")
	}
	if condition.Operator == "in_list" || len(when.Values) > 0 {
		return nil, errors.New("a value's condition cannot use a list of values")
	}
	if len(condition.Value) > 200 || len(condition.ValueTo) > 200 {
		return nil, errors.New("a value's condition cannot exceed 200 characters")
	}
	return &condition, nil
}

// MeasureConditionText describes a measure's condition for a label.
func MeasureConditionText(when *Filter) string {
	if when == nil {
		return ""
	}
	if IsRollingDateOperator(when.Operator) {
		return when.Column + " " + RollingDateText(when.Operator, when.Value)
	}
	text := when.Column + " " + strings.ReplaceAll(when.Operator, "_", " ")
	if filterRequiresValue(when.Operator) {
		text += " " + when.Value
		if FilterUsesRange(when.Operator) {
			text += " and " + when.ValueTo
		}
	}
	return text
}

// PivotRowRule ranks and filters the pivot's rows by one value. With no Field
// it ranks whole rows (every row field together). With Field naming one of the
// row fields it ranks that field's members by their subtotal, separately within
// each combination of the row fields before it (the top 5 stores in each
// region), and keeps every row below the members it keeps.
//
// Other, of a Top N of an inner field, asks for each of those groups' whole
// totals and how many of its members are left out, so that the rest of a group
// can be shown as its Other row. An Other row of whole rows, or of the first
// field, needs nothing more than the grand total and is not asked for here.
type PivotRowRule struct {
	MeasureIndex int     `json:"measureIndex"`
	Direction    string  `json:"direction"`
	Limit        int     `json:"limit,omitempty"`
	Operator     string  `json:"operator,omitempty"`
	Value        float64 `json:"value,omitempty"`
	Field        string  `json:"field,omitempty"`
	Other        bool    `json:"other,omitempty"`
}

// OtherLevel is the position in Rows of the field whose members left out are
// added up as an Other row in each group, or 0 when none are: at the first
// field there is no group for them to be in.
func (spec PivotSpec) OtherLevel() int {
	if spec.RowRule == nil || !spec.RowRule.Other {
		return 0
	}
	return max(0, spec.RowRuleLevel())
}

// RowRuleLevel is the position in Rows of the field a rule ranks, or -1 when
// it ranks whole rows.
func (spec PivotSpec) RowRuleLevel() int {
	if spec.RowRule == nil || spec.RowRule.Field == "" {
		return -1
	}
	for index, row := range spec.Rows {
		if strings.EqualFold(row, spec.RowRule.Field) {
			return index
		}
	}
	return -1
}

type AggregateSpec struct {
	Source            string                 `json:"source"`
	Search            string                 `json:"search"`
	SearchColumns     []string               `json:"searchColumns,omitempty"`
	Filters           []Filter               `json:"filters"`
	CalculatedColumns []CalculatedColumnSpec `json:"calculatedColumns,omitempty"`
	Dimensions        []string               `json:"dimensions"`
	Measures          []AggregateMeasure     `json:"measures"`
	Limit             int                    `json:"limit"`
	// Spans are date columns whose first and last dates among the rows to
	// report, so a pivot by week or month can tell a partial period.
	Spans []string `json:"spans,omitempty"`
}

// MaximumAggregateSpans bounds the date columns one aggregate reports spans for.
const MaximumAggregateSpans = 4

// DateSpan is the first and last date of a column among the rows aggregated,
// as YYYY-MM-DD; both are empty when no row has a date.
type DateSpan struct {
	Column string `json:"column"`
	First  string `json:"first"`
	Last   string `json:"last"`
	// MonthStarts is set when every date falls on the first of a month, as in
	// a table of monthly figures: its last month is whole, not one day of it.
	MonthStarts bool `json:"monthStarts,omitempty"`
}

type AggregateResult struct {
	Columns   []Column         `json:"columns"`
	Rows      []map[string]any `json:"rows"`
	Source    DataSource       `json:"source"`
	QueryID   string           `json:"queryId"`
	SQL       string           `json:"sql,omitempty"`
	ElapsedMS int64            `json:"elapsedMs"`
	Warehouse string           `json:"warehouse"`
	Truncated bool             `json:"truncated"`
	// Groups, on a result cut short, is how many groups there are in all,
	// when the provider counted them in the same query. Nil when not known.
	Groups     *int64             `json:"groups,omitempty"`
	Dimensions []string           `json:"dimensions"`
	Measures   []AggregateMeasure `json:"measures"`
	Cached     bool               `json:"cached,omitempty"`
	// AgeMS, on a cached result, is how long ago it was read, so the browser
	// can say when whatever its own clock shows.
	AgeMS int64 `json:"ageMs,omitempty"`
	// ReadAt, on a cached result, is when it was asked of the warehouse, so
	// its age can be worked out again as the answer is sent.
	ReadAt time.Time `json:"-"`
	// Spans answer AggregateSpec.Spans, in the same order.
	Spans []DateSpan `json:"spans,omitempty"`
}

type PivotSpec struct {
	Source        string   `json:"source"`
	Search        string   `json:"search"`
	SearchColumns []string `json:"searchColumns,omitempty"`
	Filters       []Filter `json:"filters"`
	// PivotFilters narrow the pivot without changing the worksheet's own
	// filters. They are folded into Filters (as groups of their own, combined
	// by AND) before anything else sees the spec.
	PivotFilters      []Filter               `json:"pivotFilters,omitempty"`
	CalculatedColumns []CalculatedColumnSpec `json:"calculatedColumns,omitempty"`
	Rows              []string               `json:"rows"`
	Columns           []string               `json:"columns"`
	Measures          []AggregateMeasure     `json:"measures"`
	// SortOrders are the custom orders of the pivot's fields; one of no values
	// sorts that field as usual.
	SortOrders []ValueOrder  `json:"sortOrders,omitempty"`
	RowRule    *PivotRowRule `json:"rowRule,omitempty"`
	Limit      int           `json:"limit"`
	// Cover is, for a compared table by month under a date filter that cuts
	// months, the days of them it keeps. The server works it out as it reads.
	Cover *DateCover `json:"-"`
	// HideSmall hides the groups worked out from too few rows (small_groups.go).
	HideSmall *PivotSmallGroups `json:"hideSmall,omitempty"`
}

type PivotResult struct {
	Leaf         AggregateResult `json:"leaf"`
	RowTotals    AggregateResult `json:"rowTotals"`
	ColumnTotals AggregateResult `json:"columnTotals"`
	GrandTotal   AggregateResult `json:"grandTotal"`
	Rows         []string        `json:"rows"`
	Columns      []string        `json:"columns"`
	// LevelTotals are the subtotals of the outer row fields, worked out in the
	// warehouse, so a parent row is right even when its children were cut
	// short, and an average or a distinct count has a subtotal at all.
	LevelTotals []PivotLevelTotals `json:"levelTotals,omitempty"`
	// OtherGroups, under a Top N or value filter of whole rows or the first
	// row field, is how many of those items the rule leaves out: what an
	// Other row stands for ("Other (8,412 items)"). Nil when not known.
	OtherGroups *int64 `json:"otherGroups,omitempty"`
	// TiedPastLimit, under a Top N of whole rows or the first row field, is
	// how many items left out have the same value as the last one kept: a tie
	// at the Nth place is broken by label order. Nil when not known.
	TiedPastLimit *int64 `json:"tiedPastLimit,omitempty"`
	// GroupOthers, when the rule asks for an Other row in each group, is how
	// many of each group's members it leaves out.
	GroupOthers []PivotGroupOther `json:"groupOthers,omitempty"`
	// Hidden is how many cells and totals here are hidden, when the pivot asks
	// for small groups to be. SmallGroups, when it does not and shows a value
	// that is close to one row's in a small group (an average, a median, a
	// largest), is how many of its cells have fewer than SmallGroupRows.
	Hidden      *PivotHidden `json:"hidden,omitempty"`
	SmallGroups int          `json:"smallGroups,omitempty"`
	// Coverage is the first and last date of each date grouped into periods,
	// under its date filters alone, when other filters or a search narrow the
	// pivot: the grand total's spans are then only those of the rows found.
	Coverage []DateSpan `json:"coverage,omitempty"`
}

// SmallGroupRows is the size below which a group is called small when the
// pivot does not say.
const SmallGroupRows = 5

// PivotHidden counts the values a pivot hides: those of groups of fewer than
// Below rows, and those hidden with them so that none gives one away.
type PivotHidden struct {
	Below int `json:"below"`
	// Of names the column whose different values were counted, "" for rows.
	Of     string `json:"of,omitempty"`
	Values int    `json:"values"`
}

// PivotGroupOther is a group of a pivot's rows, by its values of the row
// fields before the ranked one, and how many of its members a Top N leaves out.
type PivotGroupOther struct {
	Group []any `json:"group"`
	Count int64 `json:"count"`
}

// PivotRankNarrowing is, for a rule's kept rows, a filter on each row field
// that holds plain text, so the cells of the kept rows can be read alone
// rather than every cell of every row (a Top 10 of 9,000 restaurants by
// month reads 130 cells, not 117,000). Fields that are dates, numbers,
// grouped dates or hold too many kept values are left out; the filters
// may let through more rows than are kept, which the rule then drops.
func PivotRankNarrowing(spec PivotSpec, kept []map[string]any, columns []Column) []Filter {
	types := make(map[string]string, len(columns))
	for _, column := range columns {
		types[strings.ToLower(column.Key)] = column.Type
	}
	var filters []Filter
	for index, field := range spec.Rows {
		if _, bucket := SplitDimension(field); bucket != "" {
			continue
		}
		if kind := types[strings.ToLower(field)]; kind != "text" && kind != "status" {
			continue
		}
		seen := map[string]bool{}
		values := []string{}
		plain := true
		for _, row := range kept {
			var text string
			switch value := row[field].(type) {
			case nil:
				text = ""
			case string:
				text = value
			default:
				plain = false
			}
			if !plain {
				break
			}
			if !seen[text] {
				seen[text] = true
				values = append(values, text)
			}
		}
		if !plain || len(values) == 0 || len(values) > MaximumListValues {
			continue
		}
		filters = append(filters, Filter{Column: field, Operator: "in_list", Values: values, Group: fmt.Sprintf("pivot-rank:%d", index)})
	}
	return filters
}

// PivotLevelTotals are the subtotals of the first Depth row fields: Rows by
// those fields alone, and Cells by those fields and the column fields.
type PivotLevelTotals struct {
	Depth int             `json:"depth"`
	Rows  AggregateResult `json:"rows"`
	Cells AggregateResult `json:"cells"`
}

type TableAggregator interface {
	Aggregate(context.Context, AggregateSpec) (AggregateResult, error)
}

type TablePivoter interface {
	Pivot(context.Context, PivotSpec) (PivotResult, error)
}

// aggregateDisplayFormats are the display formats a value may ask for. The accounting, thousands,
// millions and billions formats only change how the browser shows the number; the query is the same.
var aggregateDisplayFormats = map[string]bool{
	"": true, "automatic": true, "number": true, "currency": true, "percent": true,
	"accounting": true, "thousands": true, "millions": true, "billions": true,
}

func ValidateAggregateSpec(spec *AggregateSpec) error {
	if len(spec.Search) > 500 {
		return errors.New("search cannot exceed 500 characters")
	}
	searchColumns, err := ValidateSearchColumns(spec.SearchColumns)
	if err != nil {
		return err
	}
	spec.SearchColumns = searchColumns
	if len(spec.Spans) > MaximumAggregateSpans {
		return fmt.Errorf("at most %d date spans can be reported", MaximumAggregateSpans)
	}
	seenSpans := make(map[string]bool, len(spec.Spans))
	for index, column := range spec.Spans {
		column = strings.TrimSpace(column)
		if column == "" || seenSpans[strings.ToLower(column)] {
			return errors.New("date spans must name different columns")
		}
		seenSpans[strings.ToLower(column)] = true
		spec.Spans[index] = column
	}
	if spec.Limit == 0 {
		spec.Limit = MaximumAggregateRows
	}
	maximumLimit := PivotLeafLimit(ShownMeasures(spec.Measures))
	if spec.Limit < 1 || spec.Limit > maximumLimit {
		return fmt.Errorf("aggregate limit must be between 1 and %d", maximumLimit)
	}
	if len(spec.Dimensions) > maximumAggregateDimensions {
		return fmt.Errorf("aggregation supports at most %d dimensions", maximumAggregateDimensions)
	}
	if shown := ShownMeasures(spec.Measures); len(spec.Measures) < 1 || shown > maximumAggregateMeasures || len(spec.Measures)-shown > maximumAggregateMeasures+1 {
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
		if function != "count" && function != "distinct" && function != "sum" && function != "average" && function != "median" && !IsPercentile(function) && function != "min" && function != "max" && function != "ratio" {
			return fmt.Errorf("unsupported aggregate function %q", measure.Function)
		}
		column := strings.TrimSpace(measure.Column)
		if function != "count" && column == "" {
			return fmt.Errorf("%s measures require a column", function)
		}
		denominator := strings.TrimSpace(measure.Denominator)
		if function == "ratio" && denominator == "" {
			return errors.New("a ratio needs a column to divide by")
		}
		if function != "ratio" && denominator != "" {
			return errors.New("only a ratio divides by a second column")
		}
		timeRule := strings.ToLower(strings.TrimSpace(measure.TimeRule))
		timeColumn := strings.TrimSpace(measure.TimeColumn)
		if timeRule != "" {
			if _, known := MeasureTimeRules[timeRule]; !known {
				return fmt.Errorf("unsupported time rule %q", measure.TimeRule)
			}
			if function != "sum" && !(measure.Support && function == "count") {
				return errors.New("only a sum can be combined across time by its last, first or average date")
			}
			if timeColumn == "" {
				return errors.New("a value combined across time needs a date column")
			}
		} else if timeColumn != "" {
			return errors.New("a date column needs a time rule")
		}
		when, err := validateMeasureCondition(measure.When)
		if err != nil {
			return err
		}
		cleaned := AggregateMeasure{Function: function, Column: column, When: when, Denominator: denominator, TimeRule: timeRule, TimeColumn: timeColumn, Support: measure.Support}
		identity := strings.ToLower(AggregateColumnKey(cleaned))
		if seenMeasures[identity] {
			return errors.New("aggregate measures must be unique")
		}
		seenMeasures[identity] = true
		format := strings.ToLower(strings.TrimSpace(measure.Format))
		if !aggregateDisplayFormats[format] {
			return fmt.Errorf("unsupported aggregate display format %q", measure.Format)
		}
		if measure.Decimals != nil && (*measure.Decimals < 0 || *measure.Decimals > 6) {
			return errors.New("aggregate decimals must be between zero and six")
		}
		cleaned.Format, cleaned.Decimals = format, measure.Decimals
		spec.Measures[index] = cleaned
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
	filters, err := FoldPivotFilters(spec.Filters, spec.PivotFilters)
	if err != nil {
		return err
	}
	spec.Filters, spec.PivotFilters = filters, nil
	return nil
}

// FoldPivotFilters returns the worksheet's filters followed by the pivot's,
// each pivot filter in a group of its own namespace.
func FoldPivotFilters(filters, pivotFilters []Filter) ([]Filter, error) {
	if len(pivotFilters) > MaximumPivotFilters {
		return nil, fmt.Errorf("a pivot can have at most %d filters", MaximumPivotFilters)
	}
	folded := append([]Filter(nil), filters...)
	for _, filter := range pivotFilters {
		filter.Group = "pivot:" + NormalizedFilterGroup(filter)
		folded = append(folded, filter)
	}
	return folded, nil
}

func ValidatePivotSpec(spec *PivotSpec) error {
	orders, err := ValidateSortOrders(spec.SortOrders, true)
	if err != nil {
		return err
	}
	spec.SortOrders = orders
	if err := foldPivotFilters(spec); err != nil {
		return err
	}
	// Either axis may be empty (rows only, or columns only), but not both.
	if len(spec.Rows) > 4 {
		return errors.New("pivot tables support at most four row fields")
	}
	if len(spec.Columns) > 3 {
		return errors.New("pivot tables support at most three column fields")
	}
	if len(spec.Rows)+len(spec.Columns) < 1 {
		return errors.New("pivot tables require at least one row or column field")
	}
	if len(spec.Rows)+len(spec.Columns) > maximumAggregateDimensions {
		return fmt.Errorf("pivot tables support at most %d combined row and column fields", maximumAggregateDimensions)
	}
	aggregateSpec := AggregateSpec{
		Source: spec.Source, Search: spec.Search, SearchColumns: spec.SearchColumns, Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns,
		Dimensions: append(append([]string(nil), spec.Rows...), spec.Columns...), Measures: spec.Measures, Limit: spec.Limit,
	}
	if err := ValidateAggregateSpec(&aggregateSpec); err != nil {
		return err
	}
	spec.Rows = append([]string(nil), aggregateSpec.Dimensions[:len(spec.Rows)]...)
	spec.Columns = append([]string(nil), aggregateSpec.Dimensions[len(spec.Rows):]...)
	spec.Measures = aggregateSpec.Measures
	spec.Limit = aggregateSpec.Limit
	if err := validateSmallGroups(spec); err != nil {
		return err
	}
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
		if rule.Limit < 0 || rule.Limit > maximumPivotRankLimit {
			return errors.New("pivot row rule limit must be between zero and 100")
		}
		rule.Operator = strings.ToLower(strings.TrimSpace(rule.Operator))
		if !knownRuleOperator(rule.Operator) {
			return fmt.Errorf("unsupported pivot value operator %q", rule.Operator)
		}
		rule.Field = strings.TrimSpace(rule.Field)
		if rule.Field != "" {
			level := -1
			for index, row := range spec.Rows {
				if strings.EqualFold(row, rule.Field) {
					level = index
				}
			}
			if level < 0 {
				return fmt.Errorf("the ranked field %q is not one of the pivot's row fields", rule.Field)
			}
			// With one row field, ranking it is ranking whole rows.
			rule.Field = spec.Rows[level]
			if len(spec.Rows) == 1 {
				rule.Field = ""
			}
		}
		if rule.Other {
			switch {
			case rule.Field == "" || rule.Field == spec.Rows[0]:
				rule.Other = false
			case rule.Limit == 0 || rule.Operator != "":
				// A value filter can leave a whole group out, with no row to
				// show its Other in: the rows would not make the grand total.
				return errors.New("an Other row in each group needs a Top or Bottom number of rows and no value filter")
			}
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

// PivotRankRequest is the extra aggregate a rule on an outer row field needs:
// the subtotals of that field within its parents. It reports false when the
// pivot's own row totals already hold what the rule ranks.
func PivotRankRequest(spec PivotSpec) (AggregateSpec, bool) {
	level := spec.RowRuleLevel()
	if level < 0 || level == len(spec.Rows)-1 {
		return AggregateSpec{}, false
	}
	return AggregateSpec{
		Source: spec.Source, Search: spec.Search, SearchColumns: spec.SearchColumns, Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns,
		Dimensions: append([]string(nil), spec.Rows[:level+1]...), Measures: spec.Measures, Limit: PivotCap(spec.Limit),
	}, true
}

// ruleKeeps reports whether a value passes the rule's value filter.
// maximumPivotRankLimit bounds a pivot's Top N.
const maximumPivotRankLimit = 100

// knownRuleOperator says whether a value filter's operator is one a pivot
// has, or none.
func knownRuleOperator(operator string) bool {
	switch operator {
	case "", "greater_than", "greater_than_or_equal", "less_than", "less_than_or_equal":
		return true
	}
	return false
}

// tiesPast counts the ranked items after the first limit whose value equals
// the last one kept: rows a Top N leaves out only because of the tie-break.
func tiesPast(count, limit int, valueAt func(int) string) int64 {
	if limit < 1 || count <= limit {
		return 0
	}
	last := valueAt(limit - 1)
	ties := int64(0)
	for index := limit; index < count && valueAt(index) == last; index++ {
		ties++
	}
	return ties
}

func ruleKeeps(rule *PivotRowRule, value float64) bool {
	switch rule.Operator {
	case "greater_than":
		return value > rule.Value
	case "greater_than_or_equal":
		return value >= rule.Value
	case "less_than":
		return value < rule.Value
	case "less_than_or_equal":
		return value <= rule.Value
	}
	return true
}

// ApplyPivotRowRule ranks and filters a pivot computed without its rule.
// levelTotals are the subtotals from PivotRankRequest, when the rule needs them.
func ApplyPivotRowRule(result *PivotResult, spec PivotSpec, levelTotals []map[string]any) {
	if result == nil || spec.RowRule == nil {
		return
	}
	if level := spec.RowRuleLevel(); level >= 0 {
		if level == len(spec.Rows)-1 {
			levelTotals = result.RowTotals.Rows
		}
		applyFieldRule(result, spec, level, levelTotals)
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
		if ruleKeeps(rule, value) {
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
	ties := int64(0)
	if rule.Limit > 0 && len(filtered) > rule.Limit {
		ties = tiesPast(len(filtered), rule.Limit, func(index int) string { return fmt.Sprint(filtered[index][measureKey]) })
		filtered = filtered[:rule.Limit]
	}
	if rule.Limit > 0 {
		result.TiedPastLimit = &ties
	}
	left := int64(len(rows) - len(filtered))
	result.OtherGroups = &left
	allowed := make(map[string]int, len(filtered))
	for index, row := range filtered {
		allowed[pivotRowTuple(row, spec.Rows)] = index
	}
	// A new slice: the result's rows may be shared with a cache, which must
	// keep them in the order the warehouse gave them.
	leaves := make([]map[string]any, 0, len(result.Leaf.Rows))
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

// applyFieldRule keeps, within each parent, the members of the row field at
// level that the rule ranks highest, and every row beneath them. Rows stay in
// their parents' order, with the kept members in rank order inside each parent.
func applyFieldRule(result *PivotResult, spec PivotSpec, level int, levelTotals []map[string]any) {
	rule := spec.RowRule
	measureKey := AggregateColumnKey(spec.Measures[rule.MeasureIndex])
	parentFields := spec.Rows[:level]
	memberFields := spec.Rows[:level+1]
	type member struct {
		row   map[string]any
		value float64
		blank bool
	}
	groups := map[string][]member{}
	others := spec.OtherLevel() > 0
	var parents []string
	for _, row := range levelTotals {
		value, err := strconv.ParseFloat(fmt.Sprint(row[measureKey]), 64)
		// With an Other row in each group a member without a value ranks last,
		// as in the warehouse, so a group of nothing else is still listed.
		if (err != nil && !others) || !ruleKeeps(rule, value) {
			continue
		}
		parent := pivotRowTuple(row, parentFields)
		if _, found := groups[parent]; !found {
			parents = append(parents, parent)
		}
		groups[parent] = append(groups[parent], member{row, value, err != nil})
	}
	if others {
		result.GroupOthers = make([]PivotGroupOther, 0, len(parents))
		for _, parent := range parents {
			members := groups[parent]
			group := make([]any, len(parentFields))
			for index, field := range parentFields {
				group[index] = members[0].row[field]
			}
			result.GroupOthers = append(result.GroupOthers, PivotGroupOther{Group: group, Count: int64(max(0, len(members)-rule.Limit))})
		}
	}
	rank := map[string]int{}
	for _, members := range groups {
		sort.SliceStable(members, func(left, right int) bool {
			a, b := members[left].value, members[right].value
			if members[left].blank != members[right].blank {
				return members[right].blank
			}
			if a == b {
				return pivotRowTuple(members[left].row, memberFields) < pivotRowTuple(members[right].row, memberFields)
			}
			if rule.Direction == "desc" {
				return a > b
			}
			return a < b
		})
		if rule.Limit > 0 && len(members) > rule.Limit {
			if level == 0 {
				ties := tiesPast(len(members), rule.Limit, func(index int) string { return strconv.FormatFloat(members[index].value, 'g', -1, 64) })
				result.TiedPastLimit = &ties
			}
			members = members[:rule.Limit]
		}
		for index, kept := range members {
			rank[pivotRowTuple(kept.row, memberFields)] = index
		}
	}
	keep := func(rows []map[string]any) []map[string]any {
		parentOrder := map[string]int{}
		kept := make([]map[string]any, 0, len(rows))
		for _, row := range rows {
			if _, found := rank[pivotRowTuple(row, memberFields)]; !found {
				continue
			}
			parent := pivotRowTuple(row, parentFields)
			if _, seen := parentOrder[parent]; !seen {
				parentOrder[parent] = len(parentOrder)
			}
			kept = append(kept, row)
		}
		sort.SliceStable(kept, func(left, right int) bool {
			a, b := parentOrder[pivotRowTuple(kept[left], parentFields)], parentOrder[pivotRowTuple(kept[right], parentFields)]
			if a != b {
				return a < b
			}
			return rank[pivotRowTuple(kept[left], memberFields)] < rank[pivotRowTuple(kept[right], memberFields)]
		})
		return kept
	}
	result.RowTotals.Rows = keep(result.RowTotals.Rows)
	result.Leaf.Rows = keep(result.Leaf.Rows)
	// Ranked on the first row field, every member is one of a single group.
	if level == 0 {
		left := int64(len(levelTotals) - len(rank))
		result.OtherGroups = &left
		if rule.Limit > 0 && result.TiedPastLimit == nil {
			none := int64(0)
			result.TiedPastLimit = &none
		}
	}
}

// addsUpOverRows says a value over a group can be worked out from its rows'.
func addsUpOverRows(measure AggregateMeasure) bool {
	switch strings.ToLower(measure.Function) {
	case "count", "sum", "min", "max":
		return true
	}
	return false
}

// PivotLevelRequests are the aggregates behind a pivot's LevelTotals: for
// each outer row field, its subtotals alone and by the column fields. A
// ranking that keeps some members of an inner field changes what its parents
// add up to, so levels above the ranked field are left to the browser, which
// adds up the rows it shows, but for the values that do not add up; a ranking of whole rows leaves every level to it.
// With an Other row in each group the rows shown make up the whole group, so
// every level is read, whole.
func PivotLevelRequests(spec PivotSpec) []AggregateSpec {
	first := 0
	if spec.RowRule != nil {
		// The ranked field's own members are kept whole, so its subtotals hold.
		first = spec.RowRuleLevel()
		if first < 0 {
			return nil
		}
		if spec.OtherLevel() > 0 {
			first = 0
		}
	}
	// A value worked out along a date field (a running total, say) needs that
	// field among the groups; its subtotal is left blank, as before.
	var measures []AggregateMeasure
	for _, measure := range spec.Measures {
		if strings.TrimSpace(measure.TimeRule) == "" {
			measures = append(measures, measure)
		}
	}
	if len(measures) == 0 {
		return nil
	}
	// Above the ranked field a sum or a count is added up from the rows shown,
	// but an average or a distinct count cannot be: those are read over every
	// row of each group, and the grid says so.
	var whole []AggregateMeasure
	for _, measure := range measures {
		if !addsUpOverRows(measure) {
			whole = append(whole, measure)
		}
	}
	start := first + 1
	if len(whole) > 0 {
		start = 1
	}
	var requests []AggregateSpec
	for depth := start; depth < len(spec.Rows); depth++ {
		base := AggregateSpec{Source: spec.Source, Search: spec.Search, SearchColumns: spec.SearchColumns, Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns, Measures: measures, Limit: PivotCap(spec.Limit)}
		if depth <= first {
			base.Measures = whole
		}
		rows := base
		rows.Dimensions = append([]string(nil), spec.Rows[:depth]...)
		cells := base
		cells.Dimensions = append(append([]string(nil), spec.Rows[:depth]...), spec.Columns...)
		requests = append(requests, rows, cells)
	}
	return requests
}

func PivotAggregateRequests(spec PivotSpec) []AggregateSpec {
	base := AggregateSpec{Source: spec.Source, Search: spec.Search, SearchColumns: spec.SearchColumns, Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns, Measures: spec.Measures}
	return []AggregateSpec{
		{Source: base.Source, Search: base.Search, SearchColumns: base.SearchColumns, Filters: base.Filters, CalculatedColumns: base.CalculatedColumns, Dimensions: append(append([]string(nil), spec.Rows...), spec.Columns...), Measures: base.Measures, Limit: spec.Limit},
		{Source: base.Source, Search: base.Search, SearchColumns: base.SearchColumns, Filters: base.Filters, CalculatedColumns: base.CalculatedColumns, Dimensions: spec.Rows, Measures: base.Measures, Limit: PivotCap(spec.Limit)},
		{Source: base.Source, Search: base.Search, SearchColumns: base.SearchColumns, Filters: base.Filters, CalculatedColumns: base.CalculatedColumns, Dimensions: spec.Columns, Measures: base.Measures, Limit: PivotCap(spec.Limit)},
		{Source: base.Source, Search: base.Search, SearchColumns: base.SearchColumns, Filters: base.Filters, CalculatedColumns: base.CalculatedColumns, Dimensions: nil, Measures: base.Measures, Limit: 1, Spans: PivotDateSpans(spec)},
	}
}

// CoverageSpec is a pivot narrowed by nothing but its filters on the dates it
// groups into periods: which periods the data covers, whole or in part, is a
// matter of the table's dates, not of which days the other filters or a search
// happen to find rows on (a restaurant that sells now and then has no partial
// months for it). narrowed says anything else was taken off. A group joined by
// OR to another column does not keep to any dates, so it goes whole.
func CoverageSpec(spec PivotSpec) (coverage PivotSpec, narrowed bool) {
	dates := map[string]bool{}
	for _, column := range PivotSpans(spec) {
		dates[strings.ToLower(column)] = true
	}
	other := func(filter Filter) bool { return !dates[strings.ToLower(filter.Column)] }
	loose := map[string]bool{}
	for _, filter := range spec.Filters {
		if other(filter) && strings.EqualFold(filter.GroupLogic, "or") {
			loose[filter.Group] = true
		}
	}
	kept := []Filter{}
	for _, filter := range spec.Filters {
		if other(filter) || (strings.EqualFold(filter.GroupLogic, "or") && loose[filter.Group]) {
			continue
		}
		kept = append(kept, filter)
	}
	narrowed = spec.Search != "" || len(kept) != len(spec.Filters)
	spec.Filters, spec.Search, spec.SearchColumns = kept, "", nil
	return spec, narrowed
}

// PivotSpans are the date columns a pivot groups by week, month, quarter or
// year, whose first or last period the data may cover only in part.
func PivotSpans(spec PivotSpec) []string {
	return pivotSpans(spec, func(bucket string) bool {
		// Only calendar periods longer than a day can be partial (fiscal ones come back as labels).
		_, period := DateBuckets[bucket]
		return period && bucket != "day"
	})
}

// PivotDateSpans are the date columns whose first and last dates the grand
// total reports, so the browser can mark a period the data covers only in
// part, and say when a pivot by day of week or month of year compares unequal
// amounts of time.
func PivotDateSpans(spec PivotSpec) []string {
	return pivotSpans(spec, func(bucket string) bool {
		_, period := DateBuckets[bucket]
		return IsCalendarBucket(bucket) || (period && bucket != "day")
	})
}

func pivotSpans(spec PivotSpec, wanted func(bucket string) bool) []string {
	var spans []string
	seen := map[string]bool{}
	for _, key := range append(append([]string(nil), spec.Rows...), spec.Columns...) {
		column, bucket := SplitDimension(key)
		if !wanted(bucket) || seen[strings.ToLower(column)] || len(spans) == MaximumAggregateSpans {
			continue
		}
		seen[strings.ToLower(column)] = true
		spans = append(spans, column)
	}
	return spans
}

func AggregateColumnKey(measure AggregateMeasure) string {
	column := strings.TrimSpace(measure.Column)
	if column == "" {
		column = "rows"
	}
	key := "__aggregate__" + strings.ToLower(strings.TrimSpace(measure.Function)) + "__" + column
	if denominator := strings.TrimSpace(measure.Denominator); denominator != "" {
		key += "__per__" + denominator
	}
	if rule := strings.ToLower(strings.TrimSpace(measure.TimeRule)); rule != "" {
		key += "__over__" + rule + "__" + strings.TrimSpace(measure.TimeColumn)
	}
	if when := measure.When; when != nil {
		key += "__if__" + when.Column + "__" + when.Operator
		if filterRequiresValue(when.Operator) {
			key += "__" + when.Value
			if FilterUsesRange(when.Operator) {
				key += "__" + when.ValueTo
			}
		}
	}
	return key
}

// RatioType is the type of a ratio value, the sum of one column over the sum
// of another: money over anything but money is money per unit (net sales per
// transaction), and any other ratio is a plain number.
func RatioType(numerator, denominator string) string {
	if numerator == "currency" && denominator != "currency" {
		return "currency"
	}
	return "number"
}

// AggregateColumnLabel names a measure. A ratio's label names its
// denominator by denominatorLabel when given, else by its column key.
func AggregateColumnLabel(measure AggregateMeasure, column Column, denominatorLabel ...string) string {
	name := column.Label
	if strings.TrimSpace(measure.Column) == "" {
		name = "Rows"
	}
	function := strings.ToLower(measure.Function)
	if function == "ratio" {
		denominator := measure.Denominator
		if len(denominatorLabel) > 0 && denominatorLabel[0] != "" {
			denominator = denominatorLabel[0]
		}
		label := name + " per " + denominator
		if text := MeasureConditionText(measure.When); text != "" {
			label += " where " + text
		}
		return label
	}
	switch function {
	case "average":
		function = "Average"
	case "distinct":
		function = "Distinct count"
	case "p25", "p75", "p90":
		function = function[1:] + "th percentile"
	default:
		function = strings.ToUpper(function[:1]) + function[1:]
	}
	label := function + " of " + name
	if rule, known := MeasureTimeRules[strings.ToLower(measure.TimeRule)]; known {
		label += " (" + rule + ")"
	}
	if text := MeasureConditionText(measure.When); text != "" {
		label += " where " + text
	}
	return label
}

// Percentiles are the share of rows at or below each percentile value: p90
// is the value 90% of rows are at or below, as PERCENTILE.INC finds it.
var Percentiles = map[string]float64{"p25": 0.25, "p75": 0.75, "p90": 0.9}

// IsPercentile says whether an aggregate function is one of the percentiles.
func IsPercentile(function string) bool {
	_, ok := Percentiles[strings.ToLower(function)]
	return ok
}
