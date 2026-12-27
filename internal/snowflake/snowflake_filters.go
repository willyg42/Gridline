package snowflake

import (
	"errors"
	"fmt"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

type compiledCalculation struct {
	spec       model.CalculatedColumnSpec
	expression sqlExpression
	column     model.Column
}

type queryProjection struct {
	key      string
	sql      string
	args     []any
	column   model.Column
	returned bool
}

func (provider *Provider) selectedColumns(requested []string) ([]snowflakeColumn, error) {
	if len(requested) == 0 {
		return provider.columns, nil
	}
	selected := make([]snowflakeColumn, 0, len(requested))
	seen := make(map[string]bool, len(requested))
	for _, configured := range requested {
		column, found := provider.resolveColumn(configured)
		if !found {
			return nil, fmt.Errorf("unknown projected column %q", configured)
		}
		if !seen[column.name] {
			selected = append(selected, column)
			seen[column.name] = true
		}
	}
	if len(selected) == 0 {
		return nil, errors.New("at least one column must be visible")
	}
	return selected, nil
}

func (provider *Provider) compileCalculations(specs []model.CalculatedColumnSpec) ([]compiledCalculation, map[string]compiledCalculation, error) {
	if len(specs) == 0 {
		return nil, map[string]compiledCalculation{}, nil
	}
	definitions := make(map[string]int, len(specs)*2)
	for index, spec := range specs {
		for _, candidate := range []string{spec.Key, spec.Name} {
			normalized := strings.ToLower(strings.TrimSpace(candidate))
			if _, sourceFound := provider.resolveColumn(candidate); sourceFound {
				return nil, nil, fmt.Errorf("calculated column %q conflicts with a source column", spec.Name)
			}
			if existing, found := definitions[normalized]; found && existing != index {
				return nil, nil, fmt.Errorf("calculated column reference %q is ambiguous", candidate)
			}
			definitions[normalized] = index
		}
	}
	compiled := make([]compiledCalculation, len(specs))
	completed := make([]bool, len(specs))
	visiting := make([]bool, len(specs))
	var compileIndex func(int) (compiledCalculation, error)
	compileIndex = func(index int) (compiledCalculation, error) {
		if completed[index] {
			return compiled[index], nil
		}
		if visiting[index] {
			return compiledCalculation{}, fmt.Errorf("calculated column %q contains a circular reference", specs[index].Name)
		}
		visiting[index] = true
		expression, err := provider.compileFormulaWithLookups(specs[index].Expression, specs[index].Ranges, func(reference string) (sqlExpression, error) {
			if source, found := provider.resolveColumn(reference); found {
				return sqlExpression{SQL: quoteSnowflakeIdentifier(source.name)}, nil
			}
			dependencyIndex, found := definitions[strings.ToLower(strings.TrimSpace(reference))]
			if !found {
				return sqlExpression{}, fmt.Errorf("unknown column [%s]", reference)
			}
			dependency, err := compileIndex(dependencyIndex)
			if err != nil {
				return sqlExpression{}, err
			}
			return dependency.expression, nil
		})
		visiting[index] = false
		if err != nil {
			return compiledCalculation{}, fmt.Errorf("calculated column %q: %w", specs[index].Name, err)
		}
		column := model.Column{Key: specs[index].Key, Label: specs[index].Name, Type: specs[index].Type, Width: 160, Sortable: true, Calculated: true}
		compiled[index] = compiledCalculation{spec: specs[index], expression: expression, column: column}
		completed[index] = true
		return compiled[index], nil
	}
	lookup := make(map[string]compiledCalculation, len(specs)*2)
	for index := range specs {
		calculation, err := compileIndex(index)
		if err != nil {
			return nil, nil, err
		}
		lookup[strings.ToLower(calculation.spec.Key)] = calculation
		lookup[strings.ToLower(calculation.spec.Name)] = calculation
	}
	return compiled, lookup, nil
}

func (provider *Provider) queryProjections(requested []string, calculations []compiledCalculation, calculationLookup map[string]compiledCalculation) ([]queryProjection, error) {
	if len(requested) == 0 {
		requested = make([]string, 0, len(provider.columns)+len(calculations))
		for _, column := range provider.columns {
			requested = append(requested, column.name)
		}
		for _, calculation := range calculations {
			requested = append(requested, calculation.spec.Key)
		}
	}
	projections := make([]queryProjection, 0, len(requested))
	for _, key := range requested {
		if calculation, found := calculationLookup[strings.ToLower(key)]; found {
			projections = appendProjectionIfMissing(projections, queryProjection{
				key: calculation.spec.Key, sql: calculation.expression.SQL + " AS " + quoteSnowflakeIdentifier(calculation.spec.Key),
				args: calculation.expression.Args, column: calculation.column, returned: true,
			})
			continue
		}
		column, found := provider.resolveColumn(key)
		if !found {
			return nil, fmt.Errorf("unknown projected column %q", key)
		}
		projections = appendProjectionIfMissing(projections, queryProjection{
			key: column.name, sql: quoteSnowflakeIdentifier(column.name), column: column.ui, returned: true,
		})
	}
	if len(projections) == 0 {
		return nil, errors.New("at least one column must be visible")
	}
	return projections, nil
}

func appendProjectionIfMissing(projections []queryProjection, candidate queryProjection) []queryProjection {
	for index, projection := range projections {
		if projection.key == candidate.key {
			if candidate.returned {
				projections[index].returned = true
			}
			return projections
		}
	}
	return append(projections, candidate)
}

func calculatedUIColumns(calculations []compiledCalculation) []model.Column {
	columns := make([]model.Column, len(calculations))
	for index, calculation := range calculations {
		columns[index] = calculation.column
	}
	return columns
}

func appendColumnIfMissing(columns []snowflakeColumn, candidate snowflakeColumn) []snowflakeColumn {
	for _, column := range columns {
		if column.name == candidate.name {
			return columns
		}
	}
	return append(columns, candidate)
}

func (provider *Provider) buildFilterPredicates(filters []model.Filter) (string, []any, error) {
	return provider.buildFilterPredicatesWithCalculations(filters, nil)
}

func (provider *Provider) buildFilterPredicatesWithCalculations(filters []model.Filter, calculations map[string]compiledCalculation) (string, []any, error) {
	if len(filters) == 0 {
		return "1 = 1", nil, nil
	}
	type filterGroupSQL struct {
		logic      string
		predicates []string
		args       []any
	}
	groups := make(map[string]*filterGroupSQL)
	order := make([]string, 0)
	for _, filter := range filters {
		predicate, predicateArgs, err := provider.compileFilterPredicate(filter, calculations)
		if err != nil {
			return "", nil, err
		}
		groupKey := model.NormalizedFilterGroup(filter)
		group := groups[groupKey]
		if group == nil {
			group = &filterGroupSQL{logic: model.NormalizedFilterGroupLogic(filter)}
			groups[groupKey] = group
			order = append(order, groupKey)
		}
		if group.logic != model.NormalizedFilterGroupLogic(filter) {
			return "", nil, fmt.Errorf("filters in group %q must use the same logic", groupKey)
		}
		group.predicates = append(group.predicates, predicate)
		group.args = append(group.args, predicateArgs...)
	}
	groupPredicates := make([]string, 0, len(order))
	args := make([]any, 0, len(filters)*2)
	for _, groupKey := range order {
		group := groups[groupKey]
		joiner := " AND "
		if group.logic == "or" {
			joiner = " OR "
		}
		groupPredicates = append(groupPredicates, "("+strings.Join(group.predicates, joiner)+")")
		args = append(args, group.args...)
	}
	return strings.Join(groupPredicates, " AND "), args, nil
}

// listPredicate matches any of the listed values, and blank cells when asked.
// identifierArgs are the placeholders inside identifier, needed once for each
// time it appears.
func listPredicate(columnType, identifier string, identifierArgs []any, filter model.Filter) (string, []any, error) {
	values, blank := model.FilterList(filter)
	predicates := []string{}
	args := []any(nil)
	if len(values) > 0 {
		text := columnType == "text" || columnType == "status"
		column, placeholder := "TO_DOUBLE("+identifier+")", "TO_DOUBLE(?)"
		if text {
			column, placeholder = "LOWER(TO_VARCHAR("+identifier+"))", "?"
		}
		placeholders := make([]string, len(values))
		args = append(args, identifierArgs...)
		for index, value := range values {
			placeholders[index] = placeholder
			if text {
				value = strings.ToLower(value)
			}
			args = append(args, value)
		}
		predicates = append(predicates, column+" IN ("+strings.Join(placeholders, ", ")+")")
	}
	if blank {
		args = append(args, identifierArgs...)
		predicates = append(predicates, "COALESCE(TO_VARCHAR("+identifier+"), '') = ''")
	}
	if len(predicates) == 1 {
		return predicates[0], args, nil
	}
	return "(" + strings.Join(predicates, " OR ") + ")", args, nil
}

func (provider *Provider) compileFilterPredicate(filter model.Filter, calculations map[string]compiledCalculation) (string, []any, error) {
	column, found := provider.resolveColumn(filter.Column)
	metadata := model.Column{}
	identifier := ""
	args := []any(nil)
	if found {
		metadata = column.ui
		identifier = quoteSnowflakeIdentifier(column.name)
	} else if calculation, calculated := calculations[strings.ToLower(filter.Column)]; calculated {
		metadata = calculation.column
		identifier = "(" + calculation.expression.SQL + ")"
		args = append(args, calculation.expression.Args...)
	} else {
		return "", nil, fmt.Errorf("unknown filter column %q", filter.Column)
	}
	if err := model.ValidateFilter(metadata, filter); err != nil {
		return "", nil, err
	}
	if filter.Operator == "is_blank" {
		return fmt.Sprintf("COALESCE(TO_VARCHAR(%s), '') = ''", identifier), args, nil
	}
	if filter.Operator == "is_not_blank" {
		return fmt.Sprintf("COALESCE(TO_VARCHAR(%s), '') <> ''", identifier), args, nil
	}
	if filter.Operator == "in_list" {
		return listPredicate(metadata.Type, identifier, args, filter)
	}
	switch metadata.Type {
	case "text", "status":
		switch filter.Operator {
		case "equals", "not_equals", "contains", "not_contains", "starts_with", "ends_with":
			// The pattern must match the typed text literally, so % and _ are escaped.
			return ilikePredicate(identifier, filter.Operator), append(args, escapeLike(filter.Value)), nil
		}
		return "", nil, fmt.Errorf("unsupported text filter operator %q", filter.Operator)
	case "date":
		dateSQL := fmt.Sprintf("TO_DATE(%s)", identifier)
		if bucket := model.CalendarFilterBucket(filter.Operator); bucket != "" {
			number, _ := model.CalendarNumber(filter.Value, bucket)
			return map[string]string{"weekday": "DAYOFWEEKISO", "monthofyear": "MONTH"}[bucket] + "(" + dateSQL + ") = ?", append(args, number), nil
		}
		switch filter.Operator {
		case "today", "yesterday", "this_week", "last_week", "this_month", "last_month", "this_quarter", "last_quarter", "this_year", "last_year", "year_to_date":
			return dateSQL + relativeDateSQL(filter.Operator), args, nil
		case "last_n_days", "last_n_weeks", "last_n_months":
			return dateSQL + rollingDateSQL(filter.Operator), append(args, filter.Value), nil
		case "equals":
			return dateSQL + " = TO_DATE(?)", append(args, filter.Value), nil
		case "not_equals":
			return dateSQL + " <> TO_DATE(?)", append(args, filter.Value), nil
		case "after":
			return dateSQL + " > TO_DATE(?)", append(args, filter.Value), nil
		case "on_or_after":
			return dateSQL + " >= TO_DATE(?)", append(args, filter.Value), nil
		case "before":
			return dateSQL + " < TO_DATE(?)", append(args, filter.Value), nil
		case "on_or_before":
			return dateSQL + " <= TO_DATE(?)", append(args, filter.Value), nil
		case "between", "not_between":
			operator := " BETWEEN "
			if filter.Operator == "not_between" {
				operator = " NOT BETWEEN "
			}
			return dateSQL + operator + "TO_DATE(?) AND TO_DATE(?)", append(args, filter.Value, filter.ValueTo), nil
		}
	default:
		operator := map[string]string{
			"equals": "=", "not_equals": "<>", "greater_than": ">", "greater_than_or_equal": ">=", "less_than": "<", "less_than_or_equal": "<=",
		}[filter.Operator]
		if operator != "" {
			return identifier + " " + operator + " TO_DOUBLE(?)", append(args, filter.Value), nil
		}
		if model.FilterUsesRange(filter.Operator) {
			operator = "BETWEEN"
			if filter.Operator == "not_between" {
				operator = "NOT BETWEEN"
			}
			return identifier + " " + operator + " TO_DOUBLE(?) AND TO_DOUBLE(?)", append(args, filter.Value, filter.ValueTo), nil
		}
	}
	return "", nil, fmt.Errorf("unsupported filter operator %q", filter.Operator)
}

// relativeDateSQL is the condition, after a date expression, for a span of days
// counted from the warehouse's current date: the same spans as
// model.RelativeDateSpan, written so Snowflake can prune by date.
func relativeDateSQL(operator string) string {
	const today = "CURRENT_DATE()"
	this := func(unit string) string {
		return fmt.Sprintf(" BETWEEN DATE_TRUNC('%s', %s) AND LAST_DAY(%s, '%s')", unit, today, today, unit)
	}
	last := func(unit string) string {
		start := fmt.Sprintf("DATE_TRUNC('%s', %s)", unit, today)
		return fmt.Sprintf(" BETWEEN DATEADD('%s', -1, %s) AND DATEADD('DAY', -1, %s)", unit, start, start)
	}
	switch operator {
	case "today":
		return " = " + today
	case "yesterday":
		return " = DATEADD('DAY', -1, " + today + ")"
	case "this_week":
		return fmt.Sprintf(" BETWEEN DATE_TRUNC('WEEK', %s) AND DATEADD('DAY', 6, DATE_TRUNC('WEEK', %s))", today, today)
	case "last_week":
		return last("WEEK")
	case "this_month":
		return this("MONTH")
	case "last_month":
		return last("MONTH")
	case "this_quarter":
		return this("QUARTER")
	case "last_quarter":
		return last("QUARTER")
	case "this_year":
		return this("YEAR")
	case "last_year":
		return last("YEAR")
	}
	// year_to_date
	return fmt.Sprintf(" BETWEEN DATE_TRUNC('YEAR', %s) AND %s", today, today)
}

// rollingDateSQL is the condition, after a date expression, for the last N
// days, weeks or months: the same spans as model.RollingDateSpan, with the
// count as its one bound argument.
func rollingDateSQL(operator string) string {
	const today = "CURRENT_DATE()"
	if operator == "last_n_days" {
		return fmt.Sprintf(" BETWEEN DATEADD('DAY', 1 - TO_NUMBER(?), %s) AND %s", today, today)
	}
	unit := "WEEK"
	if operator == "last_n_months" {
		unit = "MONTH"
	}
	start := fmt.Sprintf("DATE_TRUNC('%s', %s)", unit, today)
	return fmt.Sprintf(" BETWEEN DATEADD('%s', -TO_NUMBER(?), %s) AND DATEADD('DAY', -1, %s)", unit, start, start)
}
