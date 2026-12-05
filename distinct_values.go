package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"
)

const maximumDistinctValues = 100

type DistinctValueSpec struct {
	Source            string                 `json:"source"`
	Column            string                 `json:"column"`
	Search            string                 `json:"search"`
	Filters           []Filter               `json:"filters"`
	CalculatedColumns []CalculatedColumnSpec `json:"calculatedColumns,omitempty"`
	Limit             int                    `json:"limit"`
}

type DistinctValue struct {
	Value any   `json:"value"`
	Count int64 `json:"count"`
}

type DistinctValueResult struct {
	Values    []DistinctValue `json:"values"`
	QueryID   string          `json:"queryId"`
	ElapsedMS int64           `json:"elapsedMs"`
	Truncated bool            `json:"truncated"`
}

type TableDistinctValuer interface {
	DistinctValues(context.Context, DistinctValueSpec) (DistinctValueResult, error)
}

func validateDistinctValueSpec(spec *DistinctValueSpec) error {
	spec.Column = strings.TrimSpace(spec.Column)
	if spec.Column == "" {
		return errors.New("distinct values require a column")
	}
	if len(spec.Search) > 200 {
		return errors.New("value search cannot exceed 200 characters")
	}
	if spec.Limit == 0 {
		spec.Limit = 50
	}
	if spec.Limit < 1 || spec.Limit > maximumDistinctValues {
		return fmt.Errorf("distinct value limit must be between 1 and %d", maximumDistinctValues)
	}
	query := QuerySpec{Limit: 25, Direction: "asc", Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns}
	if err := validateQuerySpec(&query); err != nil {
		return err
	}
	spec.Filters = query.Filters
	return nil
}

func (app application) handleDistinctValues(w http.ResponseWriter, r *http.Request) {
	base, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	provider, ok := base.(TableDistinctValuer)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "filter value discovery is not enabled for this data provider"})
		return
	}
	var spec DistinctValueSpec
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024))
	if err := decoder.Decode(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "filter value discovery requires a valid JSON specification"})
		return
	}
	if err := validateDistinctValueSpec(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	result, err := provider.DistinctValues(r.Context(), spec)
	if err != nil {
		app.writeProviderError(w, "discover filter values", err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (DemoProvider) DistinctValues(_ context.Context, spec DistinctValueSpec) (DistinctValueResult, error) {
	if err := validateDistinctValueSpec(&spec); err != nil {
		return DistinctValueResult{}, err
	}
	if spec.Source != "" && spec.Source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return DistinctValueResult{}, errors.New("unknown demo source")
	}
	if _, found := demoColumn(spec.Column); !found {
		return DistinctValueResult{}, fmt.Errorf("unknown distinct-value column %q", spec.Column)
	}
	started := time.Now()
	counts := make(map[string]int64)
	values := make(map[string]any)
	search := strings.ToLower(strings.TrimSpace(spec.Search))
	for rowIndex := int64(0); rowIndex < 100_000; rowIndex++ {
		row := demoRow(rowIndex)
		if !rowMatchesFilters(row, spec.Filters) {
			continue
		}
		value := row[spec.Column]
		text := fmt.Sprint(value)
		if search != "" && !strings.Contains(strings.ToLower(text), search) {
			continue
		}
		counts[text]++
		values[text] = value
	}
	keys := make([]string, 0, len(counts))
	for key := range counts {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool {
		if counts[keys[i]] == counts[keys[j]] {
			return strings.ToLower(keys[i]) < strings.ToLower(keys[j])
		}
		return counts[keys[i]] > counts[keys[j]]
	})
	truncated := len(keys) > spec.Limit
	if truncated {
		keys = keys[:spec.Limit]
	}
	result := make([]DistinctValue, 0, len(keys))
	for _, key := range keys {
		result = append(result, DistinctValue{Value: values[key], Count: counts[key]})
	}
	return DistinctValueResult{Values: result, QueryID: "demo-distinct", ElapsedMS: time.Since(started).Milliseconds(), Truncated: truncated}, nil
}

func (provider *SnowflakeProvider) DistinctValues(parent context.Context, spec DistinctValueSpec) (DistinctValueResult, error) {
	if err := validateDistinctValueSpec(&spec); err != nil {
		return DistinctValueResult{}, err
	}
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err != nil {
		return DistinctValueResult{}, err
	}
	_, calculationLookup, err := scoped.compileCalculations(spec.CalculatedColumns)
	if err != nil {
		return DistinctValueResult{}, err
	}
	identifier := ""
	expressionArgs := []any(nil)
	if column, found := scoped.resolveColumn(spec.Column); found {
		identifier = quoteSnowflakeIdentifier(column.name)
	} else if calculation, found := calculationLookup[strings.ToLower(spec.Column)]; found {
		identifier = "(" + calculation.expression.SQL + ")"
		expressionArgs = calculation.expression.Args
	} else {
		return DistinctValueResult{}, fmt.Errorf("unknown distinct-value column %q", spec.Column)
	}
	filterSQL, filterArgs, err := scoped.buildFilterPredicatesWithCalculations(spec.Filters, calculationLookup)
	if err != nil {
		return DistinctValueResult{}, err
	}
	searchSQL := "(? = '' OR " + ilikePredicate(identifier, "contains") + ")"
	query := fmt.Sprintf("SELECT TO_VARCHAR(%s) AS VALUE, COUNT(*) AS VALUE_COUNT\nFROM %s\nWHERE %s AND %s\nGROUP BY 1\nORDER BY 2 DESC, 1\nLIMIT ?", identifier, scoped.source, filterSQL, searchSQL)
	// Placeholders appear in this order in the SQL: the projected expression,
	// the filters, the search emptiness check, the expression inside the search
	// predicate, then the escaped search pattern and the limit.
	searchValues := searchArgs(spec.Search, 1)
	args := append([]any(nil), expressionArgs...)
	args = append(args, filterArgs...)
	args = append(args, searchValues[0])
	args = append(args, expressionArgs...)
	args = append(args, searchValues[1], spec.Limit+1)
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	started := time.Now()
	rows, err := scoped.db.QueryContext(ctx, query, args...)
	if err != nil {
		return DistinctValueResult{}, fmt.Errorf("query Snowflake distinct values: %w", err)
	}
	defer rows.Close()
	values := make([]DistinctValue, 0, spec.Limit+1)
	for rows.Next() {
		var value any
		var count int64
		if err := rows.Scan(&value, &count); err != nil {
			return DistinctValueResult{}, fmt.Errorf("scan Snowflake distinct value: %w", err)
		}
		values = append(values, DistinctValue{Value: normalizeSnowflakeValue(value), Count: count})
	}
	if err := rows.Err(); err != nil {
		return DistinctValueResult{}, fmt.Errorf("read Snowflake distinct values: %w", err)
	}
	truncated := len(values) > spec.Limit
	if truncated {
		values = values[:spec.Limit]
	}
	queryID := receivedQueryID(queryIDs)
	return DistinctValueResult{Values: values, QueryID: queryID, ElapsedMS: time.Since(started).Milliseconds(), Truncated: truncated}, nil
}
