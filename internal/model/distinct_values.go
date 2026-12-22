package model

import (
	"context"
	"errors"
	"fmt"
	"strings"
)

const maximumDistinctValues = 100

type DistinctValueSpec struct {
	Source string `json:"source"`
	Column string `json:"column"`
	// Search narrows the values themselves, as typed in a value box.
	Search  string   `json:"search"`
	Filters []Filter `json:"filters"`
	// PivotFilters are a pivot's own filters, folded in as the pivot does.
	PivotFilters []Filter `json:"pivotFilters,omitempty"`
	// RowSearch and RowSearchColumns are the worksheet's row search, so the
	// values offered are those of the rows the grid or pivot shows.
	RowSearch         string                 `json:"rowSearch,omitempty"`
	RowSearchColumns  []string               `json:"rowSearchColumns,omitempty"`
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

func ValidateDistinctValueSpec(spec *DistinctValueSpec) error {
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
	if len(spec.RowSearch) > 500 {
		return errors.New("search cannot exceed 500 characters")
	}
	searchColumns, err := ValidateSearchColumns(spec.RowSearchColumns)
	if err != nil {
		return err
	}
	spec.RowSearchColumns = searchColumns
	filters, err := FoldPivotFilters(spec.Filters, spec.PivotFilters)
	if err != nil {
		return err
	}
	spec.Filters, spec.PivotFilters = filters, nil
	query := QuerySpec{Limit: 25, Direction: "asc", Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns}
	if err := ValidateQuerySpec(&query); err != nil {
		return err
	}
	spec.Filters = query.Filters
	return nil
}
