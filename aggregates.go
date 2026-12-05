package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"
)

const maximumAggregateRows = 500

// A pivot may raise its leaf cap above the grouping default, up to this many
// cells, and may have this many values. Row and column totals are bounded the
// same way, so a row that is shown always has its total.
const (
	maximumPivotLeafCells    = 5000
	maximumAggregateMeasures = 8
)

// pivotCap is the per-level bound a pivot query applies: never below the
// grouping default, and as high as the leaf cap the pivot asked for.
func pivotCap(limit int) int {
	if limit > maximumAggregateRows {
		return limit
	}
	return maximumAggregateRows
}

const maximumAggregateDimensions = 4
const aggregateCacheTTL = 5 * time.Minute
const maximumAggregateCacheEntries = 64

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
	// pivotLeaf lets a pivot's queries use its larger leaf cap; it is not part of the API.
	pivotLeaf bool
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

type aggregateCacheEntry struct {
	result    AggregateResult
	createdAt time.Time
	expiresAt time.Time
}

type aggregateQueryPlan struct {
	SQL           string
	Args          []any
	ResultColumns []Column
}

type aggregateResultCache struct {
	mu      sync.Mutex
	entries map[[32]byte]aggregateCacheEntry
	ttl     time.Duration
	limit   int
}

func newAggregateResultCache() *aggregateResultCache {
	return &aggregateResultCache{entries: make(map[[32]byte]aggregateCacheEntry), ttl: aggregateCacheTTL, limit: maximumAggregateCacheEntries}
}

func (cache *aggregateResultCache) reset() {
	cache.mu.Lock()
	cache.entries = make(map[[32]byte]aggregateCacheEntry)
	cache.mu.Unlock()
}

// aggregateCacheKey identifies a cached aggregate by who asked and what was
// asked. The person is part of the key because Snowflake row-access and masking
// policies can make the same query return different rows to different people.
func aggregateCacheKey(principal Principal, spec AggregateSpec) ([32]byte, error) {
	encoded, err := json.Marshal(struct {
		Principal string
		Spec      AggregateSpec
	}{principal.ID, spec})
	if err != nil {
		return [32]byte{}, err
	}
	return sha256.Sum256(encoded), nil
}

func (cache *aggregateResultCache) get(key [32]byte, now time.Time) (AggregateResult, bool) {
	if cache == nil {
		return AggregateResult{}, false
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	entry, found := cache.entries[key]
	if !found || !now.Before(entry.expiresAt) {
		delete(cache.entries, key)
		return AggregateResult{}, false
	}
	result := entry.result
	result.Cached = true
	return result, true
}

func (cache *aggregateResultCache) put(key [32]byte, result AggregateResult, now time.Time) {
	if cache == nil {
		return
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	for existingKey, entry := range cache.entries {
		if !now.Before(entry.expiresAt) {
			delete(cache.entries, existingKey)
		}
	}
	if len(cache.entries) >= cache.limit {
		var oldestKey [32]byte
		var oldestTime time.Time
		for existingKey, entry := range cache.entries {
			if oldestTime.IsZero() || entry.createdAt.Before(oldestTime) {
				oldestKey, oldestTime = existingKey, entry.createdAt
			}
		}
		delete(cache.entries, oldestKey)
	}
	result.Cached = false
	cache.entries[key] = aggregateCacheEntry{result: result, createdAt: now, expiresAt: now.Add(cache.ttl)}
}

type TableAggregator interface {
	Aggregate(context.Context, AggregateSpec) (AggregateResult, error)
}

type TablePivoter interface {
	Pivot(context.Context, PivotSpec) (PivotResult, error)
}

func validateAggregateSpec(spec *AggregateSpec) error {
	if len(spec.Search) > 500 {
		return errors.New("search cannot exceed 500 characters")
	}
	if spec.Limit == 0 {
		spec.Limit = maximumAggregateRows
	}
	cap := maximumAggregateRows
	if spec.pivotLeaf {
		cap = maximumPivotLeafCells
	}
	if spec.Limit < 1 || spec.Limit > cap {
		return fmt.Errorf("aggregate limit must be between 1 and %d", cap)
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
	if err := validateQuerySpec(&queryValidation); err != nil {
		return err
	}
	return nil
}

func (app application) handleAggregate(w http.ResponseWriter, r *http.Request) {
	var spec AggregateSpec
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024))
	if err := decoder.Decode(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "grouping requires a valid JSON specification"})
		return
	}
	if err := validateAggregateSpec(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if len(spec.Dimensions) < 1 || len(spec.Dimensions) > 3 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "grouping requires between one and three dimensions"})
		return
	}
	result, err := app.aggregate(r.Context(), spec)
	if err != nil {
		app.writeProviderError(w, "aggregate data", err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (app application) aggregate(ctx context.Context, spec AggregateSpec) (AggregateResult, error) {
	provider, err := app.providerFor(ctx)
	if err != nil {
		return AggregateResult{}, err
	}
	aggregator, ok := provider.(TableAggregator)
	if !ok {
		return AggregateResult{}, errors.New("aggregation is not enabled for this data provider")
	}
	if err := validateAggregateSpec(&spec); err != nil {
		return AggregateResult{}, err
	}
	key, err := aggregateCacheKey(principalFrom(ctx), spec)
	if err != nil {
		return AggregateResult{}, err
	}
	now := time.Now()
	if result, found := app.aggregates.get(key, now); found {
		return result, nil
	}
	result, err := aggregator.Aggregate(ctx, spec)
	if err != nil {
		return AggregateResult{}, err
	}
	app.aggregates.put(key, result, now)
	return result, nil
}

// maximumPivotFilters bounds the filters a pivot adds on top of its worksheet's.
const maximumPivotFilters = 10

// foldPivotFilters adds the pivot's own filters to the spec's filters. Each
// keeps its AND/OR group but under a pivot-only name, so it can never join a
// worksheet filter's group, and the whole spec then validates and runs exactly
// like one with a single filter list.
func foldPivotFilters(spec *PivotSpec) error {
	if len(spec.PivotFilters) > maximumPivotFilters {
		return fmt.Errorf("a pivot can have at most %d filters", maximumPivotFilters)
	}
	for _, filter := range spec.PivotFilters {
		filter.Group = "pivot:" + normalizedFilterGroup(filter)
		spec.Filters = append(spec.Filters, filter)
	}
	spec.PivotFilters = nil
	return nil
}

func validatePivotSpec(spec *PivotSpec) error {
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
		Dimensions: append(append([]string(nil), spec.Rows...), spec.Columns...), Measures: spec.Measures, Limit: spec.Limit, pivotLeaf: true,
	}
	if err := validateAggregateSpec(&aggregateSpec); err != nil {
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

func (app application) handlePivot(w http.ResponseWriter, r *http.Request) {
	var spec PivotSpec
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024))
	if err := decoder.Decode(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "pivot table requires a valid JSON specification"})
		return
	}
	if err := validatePivotSpec(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	requests := pivotAggregateRequests(spec)
	if spec.RowRule == nil {
		if result, found := app.cachedPivot(r.Context(), requests, spec); found {
			writeJSON(w, http.StatusOK, result)
			return
		}
	}
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	if pivoter, ok := provider.(TablePivoter); ok {
		result, err := pivoter.Pivot(r.Context(), spec)
		if err != nil {
			app.writeProviderError(w, "build pivot table", err)
			return
		}
		if spec.RowRule == nil {
			app.cachePivot(r.Context(), requests, result)
		}
		writeJSON(w, http.StatusOK, result)
		return
	}
	results := make([]AggregateResult, len(requests))
	for index, request := range requests {
		result, err := app.aggregate(r.Context(), request)
		if err != nil {
			app.writeProviderError(w, "build pivot table", err)
			return
		}
		results[index] = result
	}
	result := PivotResult{Leaf: results[0], RowTotals: results[1], ColumnTotals: results[2], GrandTotal: results[3], Rows: spec.Rows, Columns: spec.Columns}
	applyPivotRowRule(&result, spec)
	writeJSON(w, http.StatusOK, result)
}

func pivotRowTuple(row map[string]any, fields []string) string {
	parts := make([]string, len(fields))
	for index, field := range fields {
		parts[index] = fmt.Sprintf("%#v", row[field])
	}
	return strings.Join(parts, "\x1f")
}

func applyPivotRowRule(result *PivotResult, spec PivotSpec) {
	if result == nil || spec.RowRule == nil {
		return
	}
	rule := spec.RowRule
	measureKey := aggregateColumnKey(spec.Measures[rule.MeasureIndex])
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

func pivotAggregateRequests(spec PivotSpec) []AggregateSpec {
	base := AggregateSpec{Source: spec.Source, Search: spec.Search, Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns, Measures: spec.Measures}
	return []AggregateSpec{
		{Source: base.Source, Search: base.Search, Filters: base.Filters, CalculatedColumns: base.CalculatedColumns, Dimensions: append(append([]string(nil), spec.Rows...), spec.Columns...), Measures: base.Measures, Limit: spec.Limit, pivotLeaf: true},
		{Source: base.Source, Search: base.Search, Filters: base.Filters, CalculatedColumns: base.CalculatedColumns, Dimensions: spec.Rows, Measures: base.Measures, Limit: pivotCap(spec.Limit), pivotLeaf: true},
		{Source: base.Source, Search: base.Search, Filters: base.Filters, CalculatedColumns: base.CalculatedColumns, Dimensions: spec.Columns, Measures: base.Measures, Limit: pivotCap(spec.Limit), pivotLeaf: true},
		{Source: base.Source, Search: base.Search, Filters: base.Filters, CalculatedColumns: base.CalculatedColumns, Dimensions: nil, Measures: base.Measures, Limit: 1},
	}
}

func (app application) cachedPivot(ctx context.Context, requests []AggregateSpec, spec PivotSpec) (PivotResult, bool) {
	if app.aggregates == nil {
		return PivotResult{}, false
	}
	results := make([]AggregateResult, len(requests))
	for index, request := range requests {
		key, err := aggregateCacheKey(principalFrom(ctx), request)
		if err != nil {
			return PivotResult{}, false
		}
		result, found := app.aggregates.get(key, time.Now())
		if !found {
			return PivotResult{}, false
		}
		results[index] = result
	}
	return PivotResult{Leaf: results[0], RowTotals: results[1], ColumnTotals: results[2], GrandTotal: results[3], Rows: spec.Rows, Columns: spec.Columns}, true
}

func (app application) cachePivot(ctx context.Context, requests []AggregateSpec, result PivotResult) {
	if app.aggregates == nil {
		return
	}
	results := []AggregateResult{result.Leaf, result.RowTotals, result.ColumnTotals, result.GrandTotal}
	now := time.Now()
	for index, request := range requests {
		key, err := aggregateCacheKey(principalFrom(ctx), request)
		if err == nil {
			app.aggregates.put(key, results[index], now)
		}
	}
}

func aggregateColumnKey(measure AggregateMeasure) string {
	column := strings.TrimSpace(measure.Column)
	if column == "" {
		column = "rows"
	}
	return "__aggregate__" + strings.ToLower(strings.TrimSpace(measure.Function)) + "__" + column
}

func aggregateColumnLabel(measure AggregateMeasure, column Column) string {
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

func (provider DemoProvider) Aggregate(_ context.Context, spec AggregateSpec) (AggregateResult, error) {
	if err := validateAggregateSpec(&spec); err != nil {
		return AggregateResult{}, err
	}
	if spec.Source != "" && spec.Source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return AggregateResult{}, errors.New("unknown demo source")
	}
	dimensions := make([]Column, len(spec.Dimensions))
	for index, key := range spec.Dimensions {
		baseKey, bucket := splitDimension(key)
		column, ok := demoColumn(baseKey)
		if !ok {
			return AggregateResult{}, fmt.Errorf("unknown group column %q", key)
		}
		if bucket != "" {
			if column.Type != "date" {
				return AggregateResult{}, fmt.Errorf("column %q is not a date and cannot be grouped by %s", baseKey, bucket)
			}
			column = bucketedColumn(column, key, bucket)
		}
		dimensions[index] = column
	}
	for _, filter := range spec.Filters {
		column, ok := demoColumn(filter.Column)
		if !ok {
			return AggregateResult{}, fmt.Errorf("unknown filter column %q", filter.Column)
		}
		if err := validateFilter(column, filter); err != nil {
			return AggregateResult{}, err
		}
	}
	type accumulator struct {
		values map[string]any
		count  map[string]int64
		sum    map[string]float64
		min    map[string]float64
		max    map[string]float64
	}
	groups := make(map[string]*accumulator)
	// The demo generator is intentionally bounded; production providers execute
	// the same aggregate definition over the complete governed source.
	for rowIndex := int64(0); rowIndex < 100_000; rowIndex++ {
		row := demoRow(rowIndex)
		if (spec.Search != "" && !rowMatches(row, spec.Search)) || !rowMatchesFilters(row, spec.Filters) {
			continue
		}
		parts := make([]string, len(dimensions))
		values := make(map[string]any, len(dimensions)+len(spec.Measures))
		for index, dimension := range dimensions {
			baseKey, bucket := splitDimension(dimension.Key)
			value := row[baseKey]
			if bucket != "" {
				if truncated, ok := bucketDateText(fmt.Sprint(value), bucket); ok {
					value = truncated
				}
			}
			parts[index] = fmt.Sprint(value)
			values[dimension.Key] = value
		}
		key := strings.Join(parts, "\x1f")
		group := groups[key]
		if group == nil {
			group = &accumulator{values: values, count: map[string]int64{}, sum: map[string]float64{}, min: map[string]float64{}, max: map[string]float64{}}
			groups[key] = group
		}
		for _, measure := range spec.Measures {
			measureKey := aggregateColumnKey(measure)
			group.count[measureKey]++
			if strings.ToLower(measure.Function) == "count" {
				continue
			}
			numeric, err := strconv.ParseFloat(fmt.Sprint(row[measure.Column]), 64)
			if err != nil {
				return AggregateResult{}, fmt.Errorf("measure column %q must be numeric", measure.Column)
			}
			group.sum[measureKey] += numeric
			if group.count[measureKey] == 1 || numeric < group.min[measureKey] {
				group.min[measureKey] = numeric
			}
			if group.count[measureKey] == 1 || numeric > group.max[measureKey] {
				group.max[measureKey] = numeric
			}
		}
	}
	keys := make([]string, 0, len(groups))
	for key := range groups {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	truncated := len(keys) > spec.Limit
	if truncated {
		keys = keys[:spec.Limit]
	}
	rows := make([]map[string]any, 0, len(keys))
	for _, key := range keys {
		group := groups[key]
		for _, measure := range spec.Measures {
			measureKey := aggregateColumnKey(measure)
			switch strings.ToLower(measure.Function) {
			case "count":
				group.values[measureKey] = group.count[measureKey]
			case "sum":
				group.values[measureKey] = group.sum[measureKey]
			case "average":
				group.values[measureKey] = group.sum[measureKey] / float64(group.count[measureKey])
			case "min":
				group.values[measureKey] = group.min[measureKey]
			case "max":
				group.values[measureKey] = group.max[measureKey]
			}
		}
		rows = append(rows, group.values)
	}
	resultColumns := append([]Column(nil), dimensions...)
	for _, measure := range spec.Measures {
		column := Column{Label: "Rows", Type: "number"}
		if measure.Column != "" {
			column, _ = demoColumn(measure.Column)
		}
		resultType := column.Type
		if strings.EqualFold(measure.Function, "count") {
			resultType = "number"
		}
		resultColumns = append(resultColumns, Column{Key: aggregateColumnKey(measure), Label: aggregateColumnLabel(measure, column), Type: resultType, Width: 150})
	}
	return AggregateResult{Columns: resultColumns, Rows: rows, Source: DataSource{Identifier: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Database: "DEMO", Schema: "PUBLIC", Table: "RESTAURANT_PERFORMANCE", Type: "TABLE"}, QueryID: "demo-group", ElapsedMS: 42, Warehouse: "DEMO_WH", Truncated: truncated, Dimensions: spec.Dimensions, Measures: spec.Measures}, nil
}

func (provider *SnowflakeProvider) Aggregate(parent context.Context, spec AggregateSpec) (AggregateResult, error) {
	if err := validateAggregateSpec(&spec); err != nil {
		return AggregateResult{}, err
	}
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err != nil {
		return AggregateResult{}, err
	}
	plan, err := scoped.buildAggregateQueryPlan(spec)
	if err != nil {
		return AggregateResult{}, err
	}
	return scoped.executeAggregateQueryPlan(parent, spec, plan)
}

func (provider *SnowflakeProvider) buildAggregateQueryPlan(spec AggregateSpec) (aggregateQueryPlan, error) {
	if err := validateAggregateSpec(&spec); err != nil {
		return aggregateQueryPlan{}, err
	}
	if spec.Search != "" && len(provider.searchColumns) == 0 {
		return aggregateQueryPlan{}, errors.New("search is disabled for this source; configure SNOWFLAKE_SEARCH_COLUMNS with optimized fields")
	}
	_, calculationLookup, err := provider.compileCalculations(spec.CalculatedColumns)
	if err != nil {
		return aggregateQueryPlan{}, err
	}
	filterSQL, filterArgs, err := provider.buildFilterPredicatesWithCalculations(spec.Filters, calculationLookup)
	if err != nil {
		return aggregateQueryPlan{}, err
	}
	projection := make([]string, 0, len(spec.Dimensions)+len(spec.Measures))
	groupSQL := make([]string, len(spec.Dimensions))
	resultColumns := make([]Column, 0, len(spec.Dimensions)+len(spec.Measures))
	for index, key := range spec.Dimensions {
		column, expression, err := provider.resolveDimension(key)
		if err != nil {
			return aggregateQueryPlan{}, err
		}
		projection = append(projection, expression)
		groupSQL[index] = expression
		resultColumns = append(resultColumns, column)
	}
	for index, measure := range spec.Measures {
		expression, measureColumn, err := provider.aggregateMeasureExpression(measure)
		if err != nil {
			return aggregateQueryPlan{}, err
		}
		projection = append(projection, expression+" AS "+quoteSnowflakeIdentifier(fmt.Sprintf("__measure_%d", index)))
		resultColumns = append(resultColumns, measureColumn)
	}
	searchSQL := searchPredicateSQL(provider.searchColumns)
	groupClause := ""
	if len(groupSQL) > 0 {
		groupClause = "\nGROUP BY " + strings.Join(groupSQL, ", ") + "\nORDER BY " + strings.Join(groupSQL, ", ")
	}
	query := fmt.Sprintf("SELECT %s\nFROM %s\nWHERE %s AND %s%s\nLIMIT ?", strings.Join(projection, ", "), provider.source, searchSQL, filterSQL, groupClause)
	args := searchArgs(spec.Search, len(provider.searchColumns))
	args = append(args, filterArgs...)
	args = append(args, spec.Limit+1)
	return aggregateQueryPlan{SQL: query, Args: args, ResultColumns: resultColumns}, nil
}

func (provider *SnowflakeProvider) executeAggregateQueryPlan(parent context.Context, spec AggregateSpec, plan aggregateQueryPlan) (AggregateResult, error) {
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	started := time.Now()
	rows, err := provider.db.QueryContext(ctx, plan.SQL, plan.Args...)
	if err != nil {
		return AggregateResult{}, fmt.Errorf("aggregate Snowflake data: %w", err)
	}
	defer rows.Close()
	resultRows := make([]map[string]any, 0, spec.Limit+1)
	for rows.Next() {
		values, err := scanRowValues(rows, len(plan.ResultColumns))
		if err != nil {
			return AggregateResult{}, err
		}
		row := make(map[string]any, len(values))
		for index, value := range values {
			row[plan.ResultColumns[index].Key] = normalizeSnowflakeValue(value)
		}
		resultRows = append(resultRows, row)
	}
	if err := rows.Err(); err != nil {
		return AggregateResult{}, fmt.Errorf("read Snowflake aggregate rows: %w", err)
	}
	truncated := len(resultRows) > spec.Limit
	if truncated {
		resultRows = resultRows[:spec.Limit]
	}
	queryID := receivedQueryID(queryIDs)
	return AggregateResult{Columns: plan.ResultColumns, Rows: resultRows, Source: provider.sourceMetadata, QueryID: queryID, SQL: displaySQL(plan.SQL, plan.Args), ElapsedMS: time.Since(started).Milliseconds(), Warehouse: provider.warehouse, Truncated: truncated, Dimensions: spec.Dimensions, Measures: spec.Measures}, nil
}
