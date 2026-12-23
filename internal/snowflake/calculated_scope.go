package snowflake

import (
	"fmt"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// calculatedSourceName is the query a pivot reads when it groups or
// summarizes a calculated column: the source with those columns added.
const calculatedSourceName = `"__calculated_source"`

// columnScope is the extra columns a query can name besides the source's own:
// calculated columns projected by a leading query, by lowercase key and name.
type columnScope map[string]snowflakeColumn

// resolveIn finds a column in the scope first, then in the source.
func (provider *Provider) resolveIn(scope columnScope, name string) (snowflakeColumn, bool) {
	if column, found := scope[strings.ToLower(strings.TrimSpace(name))]; found {
		return column, true
	}
	return provider.resolveColumn(name)
}

// pivotCalculatedScope projects the calculated columns a pivot groups by or
// summarizes, each once, so the grouping and the measures can name them like
// source columns. Filters and value conditions keep compiling a calculated
// column inline, as they do without a pivot. It returns no projection when the
// pivot uses none.
func pivotCalculatedScope(spec model.PivotSpec, calculations map[string]compiledCalculation) (columnScope, sqlExpression, error) {
	if len(calculations) == 0 {
		return nil, sqlExpression{}, nil
	}
	var used []string
	for _, key := range append(append([]string(nil), spec.Rows...), spec.Columns...) {
		base, _ := model.SplitDimension(key)
		used = append(used, base)
	}
	for _, measure := range spec.Measures {
		used = append(used, measure.Column, measure.Denominator, measure.TimeColumn)
	}
	scope := columnScope{}
	var projections []string
	var args []any
	for _, name := range used {
		calculation, found := calculations[strings.ToLower(strings.TrimSpace(name))]
		if !found {
			continue
		}
		if _, done := scope[strings.ToLower(calculation.spec.Key)]; done {
			continue
		}
		if calculation.spec.Key == "" {
			return nil, sqlExpression{}, fmt.Errorf("calculated column %q has no key", calculation.spec.Name)
		}
		column := snowflakeColumn{name: calculation.spec.Key, ui: calculation.column}
		scope[strings.ToLower(calculation.spec.Key)] = column
		scope[strings.ToLower(calculation.spec.Name)] = column
		projections = append(projections, calculation.expression.SQL+" AS "+quoteSnowflakeIdentifier(calculation.spec.Key))
		args = append(args, calculation.expression.Args...)
	}
	if len(projections) == 0 {
		return nil, sqlExpression{}, nil
	}
	return scope, sqlExpression{SQL: strings.Join(projections, ", "), Args: args}, nil
}
