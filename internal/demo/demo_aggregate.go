package demo

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

func (provider Provider) Aggregate(_ context.Context, spec model.AggregateSpec) (model.AggregateResult, error) {
	if err := model.ValidateAggregateSpec(&spec); err != nil {
		return model.AggregateResult{}, err
	}
	if spec.Source != "" && spec.Source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return model.AggregateResult{}, errors.New("unknown demo source")
	}
	dimensions := make([]model.Column, len(spec.Dimensions))
	for index, key := range spec.Dimensions {
		baseKey, bucket := model.SplitDimension(key)
		column, ok := demoColumn(baseKey)
		if !ok {
			return model.AggregateResult{}, fmt.Errorf("unknown group column %q", key)
		}
		if bucket != "" {
			if column.Type != "date" {
				return model.AggregateResult{}, fmt.Errorf("column %q is not a date and cannot be grouped by %s", baseKey, bucket)
			}
			column = model.BucketedColumn(column, key, bucket)
		}
		dimensions[index] = column
	}
	conditions := append([]model.Filter(nil), spec.Filters...)
	for _, measure := range spec.Measures {
		if measure.Denominator != "" {
			if _, ok := demoColumn(measure.Denominator); !ok {
				return model.AggregateResult{}, fmt.Errorf("unknown measure column %q", measure.Denominator)
			}
		}
		if measure.TimeColumn != "" {
			if column, ok := demoColumn(measure.TimeColumn); !ok || column.Type != "date" {
				return model.AggregateResult{}, fmt.Errorf("column %q is not a date", measure.TimeColumn)
			}
		}
		if measure.When != nil {
			conditions = append(conditions, *measure.When)
		}
	}
	for _, filter := range conditions {
		column, ok := demoColumn(filter.Column)
		if !ok {
			return model.AggregateResult{}, fmt.Errorf("unknown filter column %q", filter.Column)
		}
		if err := model.ValidateFilter(column, filter); err != nil {
			return model.AggregateResult{}, err
		}
	}
	type accumulator struct {
		values map[string]any
		count  map[string]int64
		sum    map[string]float64
		min    map[string]float64
		max    map[string]float64
		// For a ratio, the sum of the denominator; for a sum over time, the
		// latest and earliest dates, the sums on them, and the dates seen.
		denominator map[string]float64
		lastDate    map[string]string
		lastSum     map[string]float64
		firstDate   map[string]string
		firstSum    map[string]float64
		dates       map[string]map[string]bool
	}
	groups := make(map[string]*accumulator)
	// The demo generator is intentionally bounded; production providers execute
	// the same aggregate definition over the complete governed source.
	for rowIndex := int64(0); rowIndex < 100_000; rowIndex++ {
		row := Row(rowIndex)
		if (spec.Search != "" && !rowMatches(row, spec.Search, spec.SearchColumns)) || !RowMatchesFilters(row, spec.Filters) {
			continue
		}
		parts := make([]string, len(dimensions))
		values := make(map[string]any, len(dimensions)+len(spec.Measures))
		for index, dimension := range dimensions {
			baseKey, bucket := model.SplitDimension(dimension.Key)
			value := row[baseKey]
			if bucket != "" {
				if truncated, ok := model.BucketDateText(fmt.Sprint(value), bucket); ok {
					value = truncated
				}
			}
			parts[index] = fmt.Sprint(value)
			values[dimension.Key] = value
		}
		key := strings.Join(parts, "\x1f")
		group := groups[key]
		if group == nil {
			group = &accumulator{values: values, count: map[string]int64{}, sum: map[string]float64{}, min: map[string]float64{}, max: map[string]float64{},
				denominator: map[string]float64{}, lastDate: map[string]string{}, lastSum: map[string]float64{}, firstDate: map[string]string{}, firstSum: map[string]float64{}, dates: map[string]map[string]bool{}}
			groups[key] = group
		}
		for _, measure := range spec.Measures {
			if measure.When != nil && !RowMatchesFilters(row, []model.Filter{*measure.When}) {
				continue
			}
			measureKey := model.AggregateColumnKey(measure)
			group.count[measureKey]++
			if strings.ToLower(measure.Function) == "count" {
				continue
			}
			numeric, err := strconv.ParseFloat(fmt.Sprint(row[measure.Column]), 64)
			if err != nil {
				return model.AggregateResult{}, fmt.Errorf("measure column %q must be numeric", measure.Column)
			}
			group.sum[measureKey] += numeric
			if measure.Denominator != "" {
				divisor, err := strconv.ParseFloat(fmt.Sprint(row[measure.Denominator]), 64)
				if err != nil {
					return model.AggregateResult{}, fmt.Errorf("measure column %q must be numeric", measure.Denominator)
				}
				group.denominator[measureKey] += divisor
			}
			if measure.TimeColumn != "" {
				date := fmt.Sprint(row[measure.TimeColumn])
				if len(date) > 10 {
					date = date[:10]
				}
				if group.dates[measureKey] == nil {
					group.dates[measureKey] = map[string]bool{}
				}
				group.dates[measureKey][date] = true
				switch latest := group.lastDate[measureKey]; {
				case group.count[measureKey] == 1 || date > latest:
					group.lastDate[measureKey], group.lastSum[measureKey] = date, numeric
				case date == latest:
					group.lastSum[measureKey] += numeric
				}
				switch earliest := group.firstDate[measureKey]; {
				case group.count[measureKey] == 1 || date < earliest:
					group.firstDate[measureKey], group.firstSum[measureKey] = date, numeric
				case date == earliest:
					group.firstSum[measureKey] += numeric
				}
			}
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
			measureKey := model.AggregateColumnKey(measure)
			// No row met the condition: a count is zero, anything else is empty, as in the warehouse.
			if measure.When != nil && group.count[measureKey] == 0 && strings.ToLower(measure.Function) != "count" {
				group.values[measureKey] = nil
				continue
			}
			switch strings.ToLower(measure.Function) {
			case "count":
				group.values[measureKey] = group.count[measureKey]
			case "sum":
				switch measure.TimeRule {
				case "last":
					group.values[measureKey] = group.lastSum[measureKey]
				case "first":
					group.values[measureKey] = group.firstSum[measureKey]
				case "average":
					group.values[measureKey] = group.sum[measureKey] / float64(len(group.dates[measureKey]))
				default:
					group.values[measureKey] = group.sum[measureKey]
				}
			case "ratio":
				if group.denominator[measureKey] == 0 {
					group.values[measureKey] = nil
				} else {
					group.values[measureKey] = group.sum[measureKey] / group.denominator[measureKey]
				}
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
	resultColumns := append([]model.Column(nil), dimensions...)
	for _, measure := range spec.Measures {
		column := model.Column{Label: "Rows", Type: "number"}
		if measure.Column != "" {
			column, _ = demoColumn(measure.Column)
		}
		resultType := column.Type
		if strings.EqualFold(measure.Function, "count") || strings.EqualFold(measure.Function, "ratio") {
			resultType = "number"
		}
		denominator, _ := demoColumn(measure.Denominator)
		resultColumns = append(resultColumns, model.Column{Key: model.AggregateColumnKey(measure), Label: model.AggregateColumnLabel(measure, column, denominator.Label), Type: resultType, Width: 150})
	}
	return model.AggregateResult{Columns: resultColumns, Rows: rows, Source: model.DataSource{Identifier: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Database: "DEMO", Schema: "PUBLIC", Table: "RESTAURANT_PERFORMANCE", Type: "TABLE"}, QueryID: "demo-group", ElapsedMS: 42, Warehouse: "DEMO_WH", Truncated: truncated, Dimensions: spec.Dimensions, Measures: spec.Measures}, nil
}
