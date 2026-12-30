package model

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
)

func NewID() (string, error) {
	identifier := make([]byte, 16)
	if _, err := rand.Read(identifier); err != nil {
		return "", err
	}
	return hex.EncodeToString(identifier), nil
}

func ValidateQuerySpec(spec *QuerySpec) error {
	if spec.Limit == 0 {
		spec.Limit = 250
	}
	if spec.Limit < 25 || spec.Limit > 500 {
		return errors.New("limit must be between 25 and 500")
	}
	// A direction without a column would reverse the rows for some readers of
	// the query and not for others.
	if spec.Direction == "" || (spec.Sort == "" && spec.Direction == "desc") {
		spec.Direction = "asc"
	}
	if spec.Direction != "asc" && spec.Direction != "desc" {
		return errors.New("direction must be asc or desc")
	}
	searchColumns, err := ValidateSearchColumns(spec.SearchColumns)
	if err != nil {
		return err
	}
	spec.SearchColumns = searchColumns
	orders, err := ValidateSortOrders(spec.SortOrders, false)
	if err != nil {
		return err
	}
	spec.SortOrders = orders
	if len(spec.ThenBy) > MaximumThenBy {
		return fmt.Errorf("a maximum of %d further sort columns is supported", MaximumThenBy)
	}
	if len(spec.ThenBy) > 0 && strings.TrimSpace(spec.Sort) == "" {
		return errors.New("further sort columns need a first sort column")
	}
	seenSorts := map[string]bool{strings.ToLower(strings.TrimSpace(spec.Sort)): true}
	for index, key := range spec.ThenBy {
		key.Column = strings.TrimSpace(key.Column)
		if key.Column == "" {
			return errors.New("each further sort needs a column")
		}
		if key.Direction == "" {
			key.Direction = "asc"
		}
		if key.Direction != "asc" && key.Direction != "desc" {
			return errors.New("sort direction must be asc or desc")
		}
		if seenSorts[strings.ToLower(key.Column)] {
			return fmt.Errorf("column %q is already sorted", key.Column)
		}
		seenSorts[strings.ToLower(key.Column)] = true
		spec.ThenBy[index] = key
	}
	if len(spec.Filters) > 24 {
		return errors.New("a maximum of 24 filters is supported")
	}
	groupLogics := make(map[string]string)
	for index, filter := range spec.Filters {
		if strings.TrimSpace(filter.Column) == "" || strings.TrimSpace(filter.Operator) == "" || (filterRequiresValue(filter.Operator) && strings.TrimSpace(filter.Value) == "" && !(filter.Operator == "in_list" && len(filter.Values) > 0)) {
			return errors.New("each filter requires a column, operator, and value")
		}
		if FilterUsesRange(filter.Operator) && strings.TrimSpace(filter.ValueTo) == "" {
			return errors.New("between filters require two values")
		}
		filter.Group = NormalizedFilterGroup(filter)
		filter.GroupLogic = NormalizedFilterGroupLogic(filter)
		if filter.GroupLogic != "and" && filter.GroupLogic != "or" {
			return errors.New("filter group logic must be and or or")
		}
		if prior, found := groupLogics[filter.Group]; found && prior != filter.GroupLogic {
			return fmt.Errorf("filters in group %q must use the same logic", filter.Group)
		}
		groupLogics[filter.Group] = filter.GroupLogic
		spec.Filters[index] = filter
	}
	if len(spec.Columns) > 500 {
		return errors.New("a maximum of 500 projected columns is supported")
	}
	for _, key := range spec.Columns {
		if strings.TrimSpace(key) == "" {
			return errors.New("projected column names cannot be empty")
		}
	}
	if len(spec.CalculatedColumns) > maximumCalculatedColumns {
		return fmt.Errorf("a maximum of %d calculated columns is supported", maximumCalculatedColumns)
	}
	seenCalculatedKeys := make(map[string]bool, len(spec.CalculatedColumns))
	seenCalculatedNames := make(map[string]bool, len(spec.CalculatedColumns))
	allowedTypes := map[string]bool{"number": true, "currency": true, "percent": true, "text": true, "date": true}
	for _, column := range spec.CalculatedColumns {
		key := strings.TrimSpace(column.Key)
		name := strings.TrimSpace(column.Name)
		if !strings.HasPrefix(key, "__calculated__") || len(key) > 160 {
			return errors.New("calculated columns require a valid stable key")
		}
		if name == "" || len(name) > 160 {
			return errors.New("calculated columns require a name of at most 160 characters")
		}
		if len(column.Expression) > 4096 {
			return errors.New("calculated-column formulas cannot exceed 4096 characters")
		}
		if !allowedTypes[column.Type] {
			return fmt.Errorf("calculated column %q has an unsupported type", name)
		}
		if err := validateSheetRanges(name, column.Ranges); err != nil {
			return err
		}
		normalizedName := strings.ToLower(name)
		if seenCalculatedKeys[key] || seenCalculatedNames[normalizedName] {
			return errors.New("calculated-column keys and names must be unique")
		}
		seenCalculatedKeys[key] = true
		seenCalculatedNames[normalizedName] = true
	}
	return nil
}
