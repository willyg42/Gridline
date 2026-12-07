package model

import (
	"context"
	"errors"
	"fmt"
	"strings"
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
	query := QuerySpec{Limit: 25, Direction: "asc", Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns}
	if err := ValidateQuerySpec(&query); err != nil {
		return err
	}
	spec.Filters = query.Filters
	return nil
}
