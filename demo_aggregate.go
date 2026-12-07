package main

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
)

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
