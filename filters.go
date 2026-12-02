package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

// Parsing and validation of request columns and filters.

func parseRequestedColumns(raw string) ([]string, error) {
	if raw == "" {
		return nil, nil
	}
	if len(raw) > 16*1024 {
		return nil, errors.New("column projection is too large")
	}
	var requested []string
	if err := json.Unmarshal([]byte(raw), &requested); err != nil {
		return nil, errors.New("columns must be a JSON array")
	}
	if len(requested) == 0 {
		return nil, errors.New("at least one column must be visible")
	}
	if len(requested) > 500 {
		return nil, errors.New("a maximum of 500 projected columns is supported")
	}
	for _, key := range requested {
		if strings.TrimSpace(key) == "" {
			return nil, errors.New("projected column names cannot be empty")
		}
	}
	return requested, nil
}

func parseFilters(raw string) ([]Filter, error) {
	if raw == "" {
		return nil, nil
	}
	if len(raw) > 16*1024 {
		return nil, errors.New("filters are too large")
	}
	var filters []Filter
	if err := json.Unmarshal([]byte(raw), &filters); err != nil {
		return nil, errors.New("filters must be valid JSON")
	}
	if len(filters) > 24 {
		return nil, errors.New("a maximum of 24 filters is supported")
	}
	groupLogics := make(map[string]string)
	for index, filter := range filters {
		if strings.TrimSpace(filter.Column) == "" || strings.TrimSpace(filter.Operator) == "" || (filterRequiresValue(filter.Operator) && strings.TrimSpace(filter.Value) == "") {
			return nil, errors.New("each filter requires a column, operator, and value")
		}
		if filterUsesRange(filter.Operator) && strings.TrimSpace(filter.ValueTo) == "" {
			return nil, errors.New("between filters require two values")
		}
		filter.Group = normalizedFilterGroup(filter)
		filter.GroupLogic = normalizedFilterGroupLogic(filter)
		if filter.GroupLogic != "and" && filter.GroupLogic != "or" {
			return nil, errors.New("filter group logic must be and or or")
		}
		if prior, found := groupLogics[filter.Group]; found && prior != filter.GroupLogic {
			return nil, fmt.Errorf("filters in group %q must use the same logic", filter.Group)
		}
		groupLogics[filter.Group] = filter.GroupLogic
		filters[index] = filter
	}
	return filters, nil
}

func filterRequiresValue(operator string) bool {
	switch operator {
	case "is_blank", "is_not_blank", "today", "this_week":
		return false
	default:
		return true
	}
}

func filterUsesRange(operator string) bool {
	return operator == "between" || operator == "not_between"
}

func normalizedFilterGroup(filter Filter) string {
	group := strings.TrimSpace(filter.Group)
	if group == "" {
		return "group-1"
	}
	return group
}

func normalizedFilterGroupLogic(filter Filter) string {
	logic := strings.ToLower(strings.TrimSpace(filter.GroupLogic))
	if logic == "" {
		return "and"
	}
	return logic
}

func splitFilterList(value string) []string {
	parts := strings.Split(value, ",")
	result := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			result = append(result, trimmed)
		}
	}
	return result
}

func validateFilter(column Column, filter Filter) error {
	allowed := map[string]map[string]bool{
		"text":     {"equals": true, "not_equals": true, "contains": true, "not_contains": true, "starts_with": true, "ends_with": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"status":   {"equals": true, "not_equals": true, "contains": true, "not_contains": true, "starts_with": true, "ends_with": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"number":   {"equals": true, "not_equals": true, "greater_than": true, "greater_than_or_equal": true, "less_than": true, "less_than_or_equal": true, "between": true, "not_between": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"currency": {"equals": true, "not_equals": true, "greater_than": true, "greater_than_or_equal": true, "less_than": true, "less_than_or_equal": true, "between": true, "not_between": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"percent":  {"equals": true, "not_equals": true, "greater_than": true, "greater_than_or_equal": true, "less_than": true, "less_than_or_equal": true, "between": true, "not_between": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"date":     {"equals": true, "not_equals": true, "after": true, "on_or_after": true, "before": true, "on_or_before": true, "between": true, "not_between": true, "today": true, "this_week": true, "last_n_days": true, "is_blank": true, "is_not_blank": true},
	}
	if !allowed[column.Type][filter.Operator] {
		return fmt.Errorf("operator %q is not valid for column %q", filter.Operator, column.Key)
	}
	if !filterRequiresValue(filter.Operator) {
		return nil
	}
	if filter.Operator == "in_list" {
		values := splitFilterList(filter.Value)
		if len(values) < 1 || len(values) > 50 {
			return errors.New("in-list filters require between 1 and 50 comma-separated values")
		}
	}
	if filter.Operator == "last_n_days" {
		days, err := strconv.Atoi(filter.Value)
		if err != nil || days < 1 || days > 3650 {
			return errors.New("last N days must be between 1 and 3650")
		}
		return nil
	}
	if column.Type == "number" || column.Type == "currency" || column.Type == "percent" {
		values := []string{filter.Value}
		if filter.Operator == "in_list" {
			values = splitFilterList(filter.Value)
		}
		for _, value := range values {
			if _, err := strconv.ParseFloat(value, 64); err != nil {
				return fmt.Errorf("filter value for %q must be numeric", column.Key)
			}
		}
		if filterUsesRange(filter.Operator) {
			if _, err := strconv.ParseFloat(filter.ValueTo, 64); err != nil {
				return fmt.Errorf("second filter value for %q must be numeric", column.Key)
			}
		}
	}
	if column.Type == "date" {
		if _, err := time.Parse("2006-01-02", filter.Value); err != nil {
			return fmt.Errorf("filter value for %q must use YYYY-MM-DD", column.Key)
		}
		if filterUsesRange(filter.Operator) {
			if _, err := time.Parse("2006-01-02", filter.ValueTo); err != nil {
				return fmt.Errorf("second filter value for %q must use YYYY-MM-DD", column.Key)
			}
		}
	}
	return nil
}
