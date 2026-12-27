package snowflake

import (
	"context"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"

	"github.com/willyg42/gridline/internal/model"
)

type pivotQueryPlan struct {
	SQL              string
	Args             []any
	DimensionColumns []snowflakeColumn
	MeasureColumns   []model.Column
	// Spans are the date columns whose first and last dates the grand total
	// reports, each read as two text columns after the measures.
	Spans           []string
	LeafMask        int64
	RowTotalMask    int64
	ColumnTotalMask int64
	GrandTotalMask  int64
	// OtherGroups says the query reads, just before the grouping column, how
	// many ranked items a rule over whole rows or the first field leaves out.
	OtherGroups bool
	// TiedPastLimit says the query reads, after the Other count, how many items
	// a Top N leaves out with the same value as the last one it keeps.
	TiedPastLimit bool
	// OtherLevel, when not 0, says the query reads, before all of these, how
	// many members of a row's group a Top N inside it leaves out; the group is
	// its values of that many row fields.
	OtherLevel int
	// Groups says the query reads, just before the grouping column, how many
	// groups each grouping set has, so a cut-short pivot can say "500 of N".
	Groups bool
}

func (provider *Provider) Pivot(parent context.Context, spec model.PivotSpec) (model.PivotResult, error) {
	if err := model.ValidatePivotSpec(&spec); err != nil {
		return model.PivotResult{}, err
	}
	scoped, err := provider.providerForSource(parent, spec.Source)
	if err == nil {
		scoped, err = scoped.withWholeColumns(spec.CalculatedColumns)
	}
	if err != nil {
		return model.PivotResult{}, err
	}
	plan, err := scoped.buildPivotQueryPlan(spec)
	if err != nil {
		return model.PivotResult{}, err
	}
	return scoped.executePivotQueryPlan(parent, spec, plan)
}

func (provider *Provider) buildPivotQueryPlan(spec model.PivotSpec) (pivotQueryPlan, error) {
	if err := model.ValidatePivotSpec(&spec); err != nil {
		return pivotQueryPlan{}, err
	}
	return provider.pivotQueryPlanFor(spec, false, model.PivotCap(spec.Limit)+1)
}

// pivotQueryPlanFor builds the pivot query for a validated spec. outputCap
// bounds the rows returned for each level of totals; leafOnly returns only the
// leaf cells (for an export), while still computing the totals a row rule ranks.
func (provider *Provider) pivotQueryPlanFor(spec model.PivotSpec, leafOnly bool, outputCap int) (pivotQueryPlan, error) {
	if spec.Search != "" && len(provider.searchColumns) == 0 {
		return pivotQueryPlan{}, model.ErrSearchDisabled
	}
	_, calculationLookup, err := provider.compileCalculations(spec.CalculatedColumns)
	if err != nil {
		return pivotQueryPlan{}, err
	}
	scope, calculatedSource, err := pivotCalculatedScope(spec, calculationLookup)
	if err != nil {
		return pivotQueryPlan{}, err
	}
	filterSQL, filterArgs, err := provider.buildFilterPredicatesWithCalculations(spec.Filters, calculationLookup)
	if err != nil {
		return pivotQueryPlan{}, err
	}

	dimensionKeys := append(append([]string(nil), spec.Rows...), spec.Columns...)
	dimensionColumns := make([]snowflakeColumn, len(dimensionKeys))
	dimensionSQL := make([]string, len(dimensionKeys))
	// dimensionRef is how the queries after the grouping step name a
	// dimension. A plain column keeps its name through the grouping; a bucketed
	// date is an expression, so it is given an alias there.
	dimensionRef := make([]string, len(dimensionKeys))
	for index, key := range dimensionKeys {
		column, expression, err := provider.resolveDimension(key, scope)
		if err != nil {
			return pivotQueryPlan{}, err
		}
		dimensionColumns[index] = snowflakeColumn{ui: column}
		dimensionSQL[index] = expression
		dimensionRef[index] = expression
		if _, bucket := model.SplitDimension(key); bucket != "" {
			dimensionRef[index] = quoteSnowflakeIdentifier(fmt.Sprintf("__dimension_%d", index))
		}
	}

	searchSQL := searchPredicateSQL(provider.searchColumnsFor(spec.SearchColumns))

	rowSQL := dimensionSQL[:len(spec.Rows)]
	columnSQL := dimensionSQL[len(spec.Rows):]
	rowRef := dimensionRef[:len(spec.Rows)]
	columnMask := int64((1 << len(spec.Columns)) - 1)
	rowMask := int64(((1 << len(spec.Rows)) - 1) << len(spec.Columns))
	// With an empty axis some grouping sets coincide (rows only: the leaf and the
	// row totals, the column totals and the grand total); list each once so no
	// row is returned twice.
	// A rule on an outer row field ranks that field's subtotals, which need a
	// grouping set of their own: the row fields down to the ranked one.
	ruleLevel := spec.RowRuleLevel()
	memberSQL, memberRef := rowSQL, rowRef
	var parentRef []string
	rankMask := columnMask
	extraRankSet := false
	if ruleLevel >= 0 {
		memberSQL, memberRef = rowSQL[:ruleLevel+1], rowRef[:ruleLevel+1]
		parentRef = rowRef[:ruleLevel]
		for index := ruleLevel + 1; index < len(spec.Rows); index++ {
			rankMask |= 1 << (len(dimensionSQL) - 1 - index)
		}
		extraRankSet = rankMask != columnMask
	}
	candidateSets := [][]string{dimensionSQL, rowSQL, columnSQL, nil}
	if extraRankSet {
		candidateSets = append(candidateSets, memberSQL)
	}
	var groupingSets []string
	var windowSets [][]string
	var windowMasks []int64
	for _, set := range candidateSets {
		text := "(" + strings.Join(set, ", ") + ")"
		if slices.Contains(groupingSets, text) {
			continue
		}
		groupingSets = append(groupingSets, text)
		windowSets = append(windowSets, set)
		// GROUPING_ID sets the bit of each dimension the set leaves out.
		var mask int64
		for index, expression := range dimensionSQL {
			if !slices.Contains(set, expression) {
				mask |= 1 << (len(dimensionSQL) - 1 - index)
			}
		}
		windowMasks = append(windowMasks, mask)
	}
	windows := newMeasureWindows(dimensionSQL, windowSets, windowMasks)
	measureSQL := make([]string, len(spec.Measures))
	measureAliases := make([]string, len(spec.Measures))
	measureColumns := make([]model.Column, len(spec.Measures))
	var measureArgs []any
	for index, measure := range spec.Measures {
		expression, expressionArgs, column, err := provider.aggregateMeasureExpression(measure, calculationLookup, windows, scope)
		if err != nil {
			return pivotQueryPlan{}, err
		}
		measureArgs = append(measureArgs, expressionArgs...)
		alias := quoteSnowflakeIdentifier(fmt.Sprintf("__measure_%d", index))
		measureSQL[index] = expression + " AS " + alias
		measureAliases[index] = alias
		measureColumns[index] = column
	}

	// A pivot by week, month or day of week reports its dates' first and last
	// day, so a period the data covers only in part can be marked, and uneven
	// days of the week be said (not for an export).
	var spans, spanSQL, spanAliases []string
	if !leafOnly {
		for index, key := range model.PivotDateSpans(spec) {
			column, found := provider.resolveIn(scope, key)
			if !found || column.ui.Type != "date" {
				continue
			}
			identifier := quoteSnowflakeIdentifier(column.name)
			first, last, monthly := quoteSnowflakeIdentifier(fmt.Sprintf("__first_%d", index)), quoteSnowflakeIdentifier(fmt.Sprintf("__last_%d", index)), quoteSnowflakeIdentifier(fmt.Sprintf("__monthly_%d", index))
			spans = append(spans, key)
			spanSQL = append(spanSQL, "TO_CHAR(TO_DATE(MIN("+identifier+")), 'YYYY-MM-DD') AS "+first, "TO_CHAR(TO_DATE(MAX("+identifier+")), 'YYYY-MM-DD') AS "+last, monthStartsSQL(identifier)+" AS "+monthly)
			spanAliases = append(spanAliases, first, last, monthly)
		}
	}

	source := provider.source
	if calculatedSource.SQL != "" {
		source = calculatedSourceName
	}
	fromSQL, whereSearch, whereFilter := windows.from(source, searchSQL, filterSQL)
	groupingAlias := quoteSnowflakeIdentifier("__grouping_id")
	innerProjection := make([]string, 0, len(dimensionSQL)+len(measureSQL)+1)
	for index, expression := range dimensionSQL {
		if dimensionRef[index] != expression {
			expression += " AS " + dimensionRef[index]
		}
		innerProjection = append(innerProjection, expression)
	}
	innerProjection = append(innerProjection, measureSQL...)
	innerProjection = append(innerProjection, spanSQL...)
	innerProjection = append(innerProjection, "GROUPING_ID("+strings.Join(dimensionSQL, ", ")+") AS "+groupingAlias)
	outerProjection := append(append([]string(nil), dimensionRef...), measureAliases...)
	outerProjection = append(outerProjection, spanAliases...)
	groupsAlias := quoteSnowflakeIdentifier("__groups")
	if !leafOnly {
		outerProjection = append(outerProjection, "COUNT(*) OVER (PARTITION BY "+groupingAlias+") AS "+groupsAlias)
	}
	outerProjection = append(outerProjection, groupingAlias)
	orderSQL := append([]string{groupingAlias}, dimensionRef...)
	leafFilter := ""
	if leafOnly {
		leafFilter = fmt.Sprintf("WHERE %s = 0\n", groupingAlias)
	}
	query := fmt.Sprintf(`WITH pivot_groups AS (
  SELECT %s
  FROM %s
  WHERE %s AND %s
  GROUP BY GROUPING SETS (%s)
)
SELECT %s
FROM pivot_groups
%sQUALIFY ROW_NUMBER() OVER (PARTITION BY %s ORDER BY %s) <= ?
ORDER BY %s`, strings.Join(innerProjection, ", "), fromSQL, whereSearch, whereFilter, strings.Join(groupingSets, ", "), strings.Join(outerProjection, ", "), leafFilter, groupingAlias, strings.Join(dimensionRef, ", "), strings.Join(orderSQL, ", "))
	// The measures come first in the query text, so their arguments do too.
	args := append([]any(nil), measureArgs...)
	args = append(args, searchArgs(spec.Search, len(provider.searchColumnsFor(spec.SearchColumns)))...)
	args = append(args, filterArgs...)
	otherGroups, tiedPastLimit, otherLevel := false, false, 0
	if spec.RowRule != nil {
		rule := spec.RowRule
		measureAlias := measureAliases[rule.MeasureIndex]
		operatorSQL := map[string]string{"greater_than": ">", "greater_than_or_equal": ">=", "less_than": "<", "less_than_or_equal": "<="}[rule.Operator]
		valuePredicate := ""
		if operatorSQL != "" {
			valuePredicate = " AND " + measureAlias + " " + operatorSQL + " ?"
			args = append(args, rule.Value)
		}
		rankLimit := rule.Limit
		if rankLimit == 0 {
			rankLimit = outputCap - 1
		}
		args = append(args, rankLimit, outputCap)
		rankAlias := quoteSnowflakeIdentifier("__row_rank")
		partition := ""
		if len(parentRef) > 0 {
			partition = "PARTITION BY " + strings.Join(parentRef, ", ") + " "
		}
		eligibleProjection := append([]string(nil), memberRef...)
		eligibleProjection = append(eligibleProjection, measureAlias)
		eligibleProjection = append(eligibleProjection, fmt.Sprintf("ROW_NUMBER() OVER (%sORDER BY %s %s NULLS LAST, %s) AS %s", partition, measureAlias, strings.ToUpper(rule.Direction), strings.Join(memberRef, ", "), rankAlias))
		otherLevel = spec.OtherLevel()
		groupOthersAlias := quoteSnowflakeIdentifier("__group_others")
		if otherLevel > 0 {
			// Counted before QUALIFY keeps the first of them.
			eligibleProjection = append(eligibleProjection, fmt.Sprintf("GREATEST(COUNT(*) OVER (PARTITION BY %s) - %d, 0) AS %s", strings.Join(parentRef, ", "), rule.Limit, groupOthersAlias))
		}
		joins := make([]string, len(memberRef))
		for index, identifier := range memberRef {
			joins[index] = fmt.Sprintf("EQUAL_NULL(p.%s, e.%s)", identifier, identifier)
		}
		prefixedProjection := make([]string, 0, len(dimensionRef)+len(measureAliases)+1)
		for _, identifier := range dimensionRef {
			prefixedProjection = append(prefixedProjection, "p."+identifier)
		}
		for _, alias := range append(append([]string(nil), measureAliases...), spanAliases...) {
			prefixedProjection = append(prefixedProjection, "p."+alias)
		}
		if otherLevel > 0 {
			prefixedProjection = append(prefixedProjection, "e."+groupOthersAlias)
		}
		// With no parent field the ranked items are one group: those it leaves
		// out are what an Other row stands for, counted from the groups already
		// read, with no second pass over the table. An export counts them too,
		// so a file's Other row is named as the pivot's is.
		otherGroups = len(parentRef) == 0
		if otherGroups {
			prefixedProjection = append(prefixedProjection, fmt.Sprintf("(SELECT COUNT(*) FROM pivot_groups WHERE %s = %d) - (SELECT COUNT(*) FROM eligible_rows) AS %s", groupingAlias, rankMask, quoteSnowflakeIdentifier("__other_groups")))
		}
		// A Top N on screen also counts the items it leaves out that tie with
		// the last one kept, from the same groups: the tie is broken by label.
		tiedPastLimit = otherGroups && rule.Limit > 0 && !leafOnly
		if tiedPastLimit {
			last := fmt.Sprintf("(SELECT MAX_BY(%s, %s) FROM eligible_rows)", measureAlias, rankAlias)
			prefixedProjection = append(prefixedProjection, fmt.Sprintf("(SELECT COUNT(*) FROM pivot_groups WHERE %s = %d AND %s = %s) - (SELECT COUNT(*) FROM eligible_rows WHERE %s = %s) AS %s", groupingAlias, rankMask, measureAlias, last, measureAlias, last, quoteSnowflakeIdentifier("__tied_past_limit")))
		}
		if !leafOnly {
			prefixedProjection = append(prefixedProjection, "COUNT(*) OVER (PARTITION BY p."+groupingAlias+") AS "+groupsAlias)
		}
		prefixedProjection = append(prefixedProjection, "p."+groupingAlias)
		prefixedDimensions := make([]string, len(dimensionRef))
		for index, identifier := range dimensionRef {
			prefixedDimensions[index] = "p." + identifier
		}
		// Whole rows come out in rank order; members of a ranked field come out
		// grouped under their parents, in rank order within each parent.
		rowOrder := make([]string, 0, len(dimensionRef)+1)
		for _, identifier := range parentRef {
			rowOrder = append(rowOrder, "p."+identifier)
		}
		rowOrder = append(rowOrder, "COALESCE(e."+rankAlias+", 0)")
		rowOrder = append(rowOrder, prefixedDimensions...)
		kept := fmt.Sprintf("(p.%s IN (%d, %d) OR e.%s IS NOT NULL)", groupingAlias, rowMask, rowMask|columnMask, rankAlias)
		if extraRankSet {
			kept += fmt.Sprintf(" AND p.%s <> %d", groupingAlias, rankMask)
		}
		if leafOnly {
			kept += fmt.Sprintf(" AND p.%s = 0", groupingAlias)
		}
		query = fmt.Sprintf(`WITH pivot_groups AS (
  SELECT %s
  FROM %s
  WHERE %s AND %s
  GROUP BY GROUPING SETS (%s)
), eligible_rows AS (
  SELECT %s
  FROM pivot_groups
  WHERE %s = %d%s
  QUALIFY %s <= ?
)
SELECT %s
FROM pivot_groups p
LEFT JOIN eligible_rows e ON %s
WHERE %s
QUALIFY ROW_NUMBER() OVER (PARTITION BY p.%s ORDER BY %s) <= ?
ORDER BY p.%s, %s`,
			strings.Join(innerProjection, ", "), fromSQL, whereSearch, whereFilter, strings.Join(groupingSets, ", "),
			strings.Join(eligibleProjection, ", "), groupingAlias, rankMask, valuePredicate, rankAlias,
			strings.Join(prefixedProjection, ", "), strings.Join(joins, " AND "), kept,
			groupingAlias, strings.Join(rowOrder, ", "), groupingAlias, strings.Join(rowOrder, ", "))
	} else {
		args = append(args, outputCap)
	}
	if calculatedSource.SQL != "" {
		// The calculated columns come first, in a query of their own, so their
		// arguments lead too.
		query = "WITH " + calculatedSourceName + " AS (\n  SELECT *, " + calculatedSource.SQL + "\n  FROM " + provider.source + "\n),\n" + strings.TrimPrefix(query, "WITH ")
		args = append(append([]any(nil), calculatedSource.Args...), args...)
	}
	return pivotQueryPlan{
		SQL: query, Args: args, DimensionColumns: dimensionColumns, MeasureColumns: measureColumns, Spans: spans, OtherGroups: otherGroups, TiedPastLimit: tiedPastLimit, OtherLevel: otherLevel, Groups: !leafOnly,
		LeafMask: 0, RowTotalMask: columnMask, ColumnTotalMask: rowMask, GrandTotalMask: columnMask | rowMask,
	}, nil
}

// aggregateMeasureExpression compiles one measure. A measure with a condition
// aggregates only the rows that meet it (CASE WHEN ... THEN value END, which
// the aggregate functions skip when it is NULL); the returned arguments belong
// to that condition, and appear in the query where the expression does.
func (provider *Provider) aggregateMeasureExpression(measure model.AggregateMeasure, calculations map[string]compiledCalculation, windows *measureWindows, scope columnScope) (string, []any, model.Column, error) {
	expression, column, err := provider.plainMeasureExpression(measure, scope)
	if err != nil {
		return "", nil, model.Column{}, err
	}
	predicate, args := "", []any(nil)
	if measure.When != nil {
		predicate, args, err = provider.compileFilterPredicate(*measure.When, calculations)
		if err != nil {
			return "", nil, model.Column{}, fmt.Errorf("value condition: %w", err)
		}
	}
	if measure.TimeRule != "" {
		expression, args, err := provider.timeMeasureExpression(measure, predicate, args, windows, scope)
		return expression, args, column, err
	}
	if strings.EqualFold(measure.Function, "ratio") {
		numerator, denominator := ratioOperands(expression)
		if predicate == "" {
			return expression, nil, column, nil
		}
		return fmt.Sprintf("SUM(CASE WHEN %[1]s THEN %[2]s END) / NULLIF(SUM(CASE WHEN %[1]s THEN %[3]s END), 0)", predicate, numerator, denominator), append(append([]any(nil), args...), args...), column, nil
	}
	if measure.When == nil {
		return expression, nil, column, nil
	}
	// A percentile orders only the rows that meet the condition: the others
	// are NULL, which PERCENTILE_CONT leaves out.
	if model.IsPercentile(measure.Function) {
		order := strings.Index(expression, "ORDER BY ") + len("ORDER BY ")
		return expression[:order] + "CASE WHEN " + predicate + " THEN " + expression[order:len(expression)-1] + " END)", args, column, nil
	}
	// Wrap the aggregated value: COUNT(*) counts a constant, others the column,
	// and a distinct count keeps DISTINCT outside the condition.
	open := strings.Index(expression, "(")
	inner := expression[open+1 : len(expression)-1]
	if distinct, found := strings.CutPrefix(inner, "DISTINCT "); found {
		return expression[:open] + "(DISTINCT CASE WHEN " + predicate + " THEN " + distinct + " END)", args, column, nil
	}
	if inner == "*" {
		inner = "1"
	}
	return expression[:open] + "(CASE WHEN " + predicate + " THEN " + inner + " END)", args, column, nil
}

func (provider *Provider) plainMeasureExpression(measure model.AggregateMeasure, scope columnScope) (string, model.Column, error) {
	function := strings.ToLower(measure.Function)
	expression := "COUNT(*)"
	metadata := model.Column{Label: "Rows", Type: "number", Width: 150}
	denominatorLabel, denominatorType := "", ""
	if function != "count" || strings.TrimSpace(measure.Column) != "" {
		column, found := provider.resolveIn(scope, measure.Column)
		if !found {
			return "", model.Column{}, fmt.Errorf("unknown measure column %q", measure.Column)
		}
		metadata = column.ui
		if function != "count" && function != "distinct" && metadata.Type != "number" && metadata.Type != "currency" && metadata.Type != "percent" {
			return "", model.Column{}, fmt.Errorf("measure column %q must be numeric", measure.Column)
		}
		identifier := quoteSnowflakeIdentifier(column.name)
		switch function {
		case "count":
			expression = "COUNT(" + identifier + ")"
		case "sum":
			expression = "SUM(TO_DOUBLE(" + identifier + "))"
		case "distinct":
			expression = "COUNT(DISTINCT " + identifier + ")"
		case "average":
			expression = "AVG(TO_DOUBLE(" + identifier + "))"
		case "median":
			expression = "MEDIAN(TO_DOUBLE(" + identifier + "))"
		case "p25", "p75", "p90":
			expression = "PERCENTILE_CONT(" + strconv.FormatFloat(model.Percentiles[function], 'f', -1, 64) + ") WITHIN GROUP (ORDER BY TO_DOUBLE(" + identifier + "))"
		case "min":
			expression = "MIN(TO_DOUBLE(" + identifier + "))"
		case "max":
			expression = "MAX(TO_DOUBLE(" + identifier + "))"
		case "ratio":
			denominator, found := provider.resolveIn(scope, measure.Denominator)
			if !found {
				return "", model.Column{}, fmt.Errorf("unknown measure column %q", measure.Denominator)
			}
			if denominator.ui.Type != "number" && denominator.ui.Type != "currency" && denominator.ui.Type != "percent" {
				return "", model.Column{}, fmt.Errorf("measure column %q must be numeric", measure.Denominator)
			}
			denominatorLabel = denominator.ui.Label
			denominatorType = denominator.ui.Type
			expression = "SUM(TO_DOUBLE(" + identifier + ")) / NULLIF(SUM(TO_DOUBLE(" + quoteSnowflakeIdentifier(denominator.name) + ")), 0)"
		}
	}
	resultType := metadata.Type
	if function == "count" || function == "distinct" {
		resultType = "number"
	}
	if function == "ratio" {
		resultType = model.RatioType(metadata.Type, denominatorType)
	}
	return expression, model.Column{Key: model.AggregateColumnKey(measure), Label: model.AggregateColumnLabel(measure, metadata, denominatorLabel), Type: resultType, Width: 150}, nil
}

func (provider *Provider) executePivotQueryPlan(parent context.Context, spec model.PivotSpec, plan pivotQueryPlan) (model.PivotResult, error) {
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(ctx, queryIDs)
	started := time.Now()
	rows, err := provider.db.QueryContext(ctx, plan.SQL, plan.Args...)
	if err != nil {
		return model.PivotResult{}, fmt.Errorf("query Snowflake pivot: %w", err)
	}
	defer rows.Close()
	groupedRows := make(map[int64][]map[string]any, 4)
	var spans []model.DateSpan
	var otherGroups, tiedPastLimit *int64
	groups := map[int64]int64{}
	// After the spans come the Other count, the ties, the groups in each set
	// and the grouping column, each when the plan reads it.
	extra := 1
	otherAt, tiesAt, groupsAt, inGroupAt := 0, 0, 0, 0
	groupOthers := groupOtherCounts{fields: plan.OtherLevel}
	for _, read := range []struct {
		on bool
		at *int
	}{{plan.Groups, &groupsAt}, {plan.TiedPastLimit, &tiesAt}, {plan.OtherGroups, &otherAt}, {plan.OtherLevel > 0, &inGroupAt}} {
		if read.on {
			extra++
			*read.at = extra
		}
	}
	for rows.Next() {
		values := make([]any, len(plan.DimensionColumns)+len(plan.MeasureColumns)+3*len(plan.Spans)+extra)
		destinations := make([]any, len(values))
		for index := range values {
			destinations[index] = &values[index]
		}
		if err := rows.Scan(destinations...); err != nil {
			return model.PivotResult{}, fmt.Errorf("scan Snowflake pivot row: %w", err)
		}
		groupingID, err := pivotGroupingID(values[len(values)-1])
		if err != nil {
			return model.PivotResult{}, err
		}
		if plan.OtherGroups && otherGroups == nil {
			if count, err := pivotGroupingID(values[len(values)-otherAt]); err == nil && count >= 0 {
				otherGroups = &count
			}
		}
		if plan.TiedPastLimit && tiedPastLimit == nil {
			if count, err := pivotGroupingID(values[len(values)-tiesAt]); err == nil && count >= 0 {
				tiedPastLimit = &count
			}
		}
		if plan.Groups {
			if count, err := pivotGroupingID(values[len(values)-groupsAt]); err == nil && count >= 0 {
				groups[groupingID] = count
			}
		}
		row := make(map[string]any, len(values)-1)
		for index, column := range plan.DimensionColumns {
			row[column.ui.Key] = normalizeSnowflakeDimensionValue(values[index], column.ui.Format)
		}
		for index, column := range plan.MeasureColumns {
			row[column.Key] = normalizeSnowflakeValue(values[len(plan.DimensionColumns)+index])
		}
		if plan.OtherLevel > 0 && groupingID == plan.RowTotalMask {
			group := make([]any, plan.OtherLevel)
			for index := range group {
				group[index] = row[plan.DimensionColumns[index].ui.Key]
			}
			groupOthers.add(group, values[len(values)-inGroupAt])
		}
		if groupingID == plan.GrandTotalMask && len(plan.Spans) > 0 {
			offset := len(plan.DimensionColumns) + len(plan.MeasureColumns)
			spans = make([]model.DateSpan, len(plan.Spans))
			for index, column := range plan.Spans {
				spans[index] = readSpan(column, values[offset+3*index:offset+3*index+3])
			}
		}
		groupedRows[groupingID] = append(groupedRows[groupingID], row)
	}
	if err := rows.Err(); err != nil {
		return model.PivotResult{}, fmt.Errorf("read Snowflake pivot rows: %w", err)
	}
	queryID := receivedQueryID(queryIDs)
	elapsed := time.Since(started).Milliseconds()
	buildResult := func(mask int64, dimensions []string, limit int) model.AggregateResult {
		resultRows := groupedRows[mask]
		truncated := len(resultRows) > limit
		var total *int64
		if truncated {
			resultRows = resultRows[:limit]
			if count, found := groups[mask]; found {
				total = &count
			}
		}
		columns := make([]model.Column, 0, len(dimensions)+len(plan.MeasureColumns))
		allowed := make(map[string]bool, len(dimensions))
		for _, dimension := range dimensions {
			allowed[strings.ToLower(dimension)] = true
		}
		for _, column := range plan.DimensionColumns {
			if allowed[strings.ToLower(column.ui.Key)] {
				columns = append(columns, column.ui)
			}
		}
		columns = append(columns, plan.MeasureColumns...)
		return model.AggregateResult{Columns: columns, Rows: resultRows, Source: provider.sourceMetadata, QueryID: queryID, SQL: displaySQL(plan.SQL, plan.Args), ElapsedMS: elapsed, Warehouse: provider.warehouse, Truncated: truncated, Groups: total, Dimensions: dimensions, Measures: spec.Measures}
	}
	grandTotal := buildResult(plan.GrandTotalMask, nil, 1)
	grandTotal.Spans = spans
	return model.PivotResult{
		Leaf:         buildResult(plan.LeafMask, append(append([]string(nil), spec.Rows...), spec.Columns...), spec.Limit),
		RowTotals:    buildResult(plan.RowTotalMask, spec.Rows, model.PivotCap(spec.Limit)),
		ColumnTotals: buildResult(plan.ColumnTotalMask, spec.Columns, model.PivotCap(spec.Limit)),
		GrandTotal:   grandTotal,
		Rows:         spec.Rows, Columns: spec.Columns,
		OtherGroups: otherGroups, TiedPastLimit: tiedPastLimit, GroupOthers: groupOthers.counts,
	}, nil
}

// groupOtherCounts gathers, from a pivot's rows, how many members of each
// group a Top N inside it left out: every row of a group says the same.
type groupOtherCounts struct {
	fields int
	seen   map[string]bool
	counts []model.PivotGroupOther
}

func (others *groupOtherCounts) add(group []any, value any) {
	key := fmt.Sprintf("%#v", group)
	if others.seen[key] {
		return
	}
	count, err := pivotGroupingID(value)
	if err != nil || count < 0 {
		return
	}
	if others.seen == nil {
		others.seen = map[string]bool{}
	}
	others.seen[key] = true
	others.counts = append(others.counts, model.PivotGroupOther{Group: group, Count: count})
}

// spanText reads a first or last date column: YYYY-MM-DD text, or "" for none.
func spanText(value any) string {
	normalized := normalizeSnowflakeValue(value)
	if normalized == nil {
		return ""
	}
	text := fmt.Sprint(normalized)
	if len(text) > 10 {
		text = text[:10]
	}
	return text
}

func pivotGroupingID(value any) (int64, error) {
	normalized := normalizeSnowflakeValue(value)
	groupingID, err := strconv.ParseInt(fmt.Sprint(normalized), 10, 64)
	if err != nil {
		return 0, fmt.Errorf("read Snowflake pivot grouping metadata: %w", err)
	}
	return groupingID, nil
}

// ratioOperands returns the two summed values of a ratio expression,
// "SUM(a) / NULLIF(SUM(b), 0)", so a condition can wrap each.
func ratioOperands(expression string) (string, string) {
	parts := strings.SplitN(expression, " / NULLIF(SUM(", 2)
	numerator := strings.TrimSuffix(strings.TrimPrefix(parts[0], "SUM("), ")")
	denominator := strings.TrimSuffix(parts[1], "), 0)")
	return numerator, denominator
}
