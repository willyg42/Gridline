package server

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func payHiding(measures ...model.AggregateMeasure) hidingPivot {
	spec := peoplePivot(measures...)
	plain := make([]int, len(measures))
	for index := range plain {
		plain[index] = index
	}
	return hidingPivot{Spec: spec, Plain: plain}
}

func payQuery() model.QuerySpec {
	return model.QuerySpec{Source: peopleSource, Columns: []string{"dept", "site", "grade", "salary", "bonus"}, Limit: 250}
}

func whereOf(pairs ...string) []figureWhere {
	var where []figureWhere
	for at := 0; at < len(pairs); at += 2 {
		where = append(where, figureWhere{pairs[at], pairs[at+1]})
	}
	return where
}

// Every figure a formula is given is one the pivot shows, and no combination of
// columns, groups or summaries gets another.
func TestOnlyTheFiguresThePivotShowsAreGiven(t *testing.T) {
	app := payApp(people(peopleSizes))
	measures := salarySummaries
	pivot := payHiding(measures...)
	shown, _ := postPivot(t, app, peoplePivot(measures...))
	// The pivot's own lines, by the fields of each level.
	lines := map[string]map[string]any{}
	levels := []model.AggregateResult{shown.Leaf, shown.RowTotals, shown.ColumnTotals, shown.GrandTotal}
	for _, level := range shown.LevelTotals {
		levels = append(levels, level.Rows, level.Cells)
	}
	key := func(of map[string]any, fields []string) string {
		parts := []string{}
		for _, field := range fields {
			parts = append(parts, field+"="+of[field].(string))
		}
		slices.Sort(parts)
		return strings.Join(parts, ";")
	}
	for _, level := range levels {
		for _, row := range level.Rows {
			lines[key(row, level.Dimensions)] = row
		}
	}
	people := app.provider.(peopleProvider)
	values := map[string][]string{"dept": {}, "site": {}, "grade": {}}
	for _, row := range people.rows {
		for field := range values {
			if !slices.Contains(values[field], row[field].(string)) {
				values[field] = append(values[field], row[field].(string))
			}
		}
	}
	asked := []figureAsk{{Measure: "count"}, {Measure: "sum", Column: "salary"}, {Measure: "average", Column: "salary"}, {Measure: "median", Column: "salary"}, {Measure: "max", Column: "salary"}, {Measure: "min", Column: "salary"}}
	// Every choice of columns, and of a group of each.
	var sets [][]string
	fields := []string{"dept", "site", "grade"}
	for mask := range 1 << len(fields) {
		var set []string
		for at, field := range fields {
			if mask&(1<<at) != 0 {
				set = append(set, field)
			}
		}
		sets = append(sets, set)
	}
	levelled := map[string]bool{"": true, "dept": true, "dept,site": true, "grade": true, "dept,grade": true, "dept,site,grade": true}
	given := 0
	for _, set := range sets {
		groups := []map[string]string{{}}
		for _, field := range set {
			var next []map[string]string
			for _, group := range groups {
				for _, value := range values[field] {
					more := map[string]string{field: value}
					for name, each := range group {
						more[name] = each
					}
					next = append(next, more)
				}
			}
			groups = next
		}
		for _, group := range groups {
			var where []figureWhere
			line := map[string]any{}
			for _, field := range set {
				where = append(where, figureWhere{field, group[field]})
				line[field] = group[field]
			}
			for _, ask := range asked {
				ask.Where = where
				value, reason, err := app.shownFigure(context.Background(), []hidingPivot{pivot}, payQuery(), 0, ask)
				if err != nil {
					t.Fatal(err)
				}
				if reason != "" {
					continue
				}
				given++
				if !levelled[strings.Join(set, ",")] {
					t.Fatalf("%v %s is of no level of the pivot, and was given %v", group, ask.Measure, value)
				}
				measure := model.AggregateMeasure{Function: ask.Measure, Column: ask.Column}
				found := lines[key(line, set)]
				on, ok := numericValue(found[model.AggregateColumnKey(measure)])
				if !ok || on != value {
					t.Fatalf("%v %s: given %v, the pivot shows %v", group, ask.Measure, value, found[model.AggregateColumnKey(measure)])
				}
				// And never a figure of fewer than five people.
				people5 := 0
				for _, row := range people.rows {
					if !slices.ContainsFunc(set, func(field string) bool { return row[field] != group[field] }) {
						people5++
					}
				}
				if people5 < 5 {
					t.Fatalf("%v %s: given %v of %d people", group, ask.Measure, value, people5)
				}
			}
		}
	}
	if given == 0 {
		t.Fatal("nothing was given, so the pivot's own figures are over-hidden")
	}
}

func TestDifferencingWaysAreRefused(t *testing.T) {
	app := payApp(people(peopleSizes))
	sums := []model.AggregateMeasure{{Column: "salary", Function: "sum"}}
	ask := func(pivots []hidingPivot, query model.QuerySpec, asked figureAsk) string {
		t.Helper()
		_, reason, err := app.shownFigure(context.Background(), pivots, query, 0, asked)
		if err != nil {
			t.Fatal(err)
		}
		return reason
	}
	sales := figureAsk{Measure: "sum", Column: "salary", Where: whereOf("dept", "Sales")}
	if reason := ask([]hidingPivot{payHiding(sums...)}, payQuery(), sales); reason != "" {
		t.Fatalf("the pivot's own total: %s", reason)
	}
	// A count of a group shown, though the pivot has no count.
	count := figureAsk{Measure: "count", Where: whereOf("dept", "Sales")}
	if value, reason, _ := app.shownFigure(context.Background(), []hidingPivot{payHiding(sums...)}, payQuery(), 0, count); reason != "" || value != 73 {
		t.Fatalf("a shown group's count: %v %s", value, reason)
	}
	people := payHiding(sums...)
	people.Spec.HideSmall.Of = "part"
	for name, refused := range map[string]struct {
		pivots []hidingPivot
		query  model.QuerySpec
		ask    figureAsk
	}{
		"a criterion of all but one": {[]hidingPivot{payHiding(sums...)}, payQuery(), figureAsk{Measure: "sum", Column: "salary", Where: whereOf("dept", "<>Legal")}},
		"a wildcard":                 {[]hidingPivot{payHiding(sums...)}, payQuery(), figureAsk{Measure: "sum", Column: "salary", Where: whereOf("dept", "Sal*")}},
		"a comparison":               {[]hidingPivot{payHiding(sums...)}, payQuery(), figureAsk{Measure: "sum", Column: "salary", Where: whereOf("dept", ">Legal")}},
		"a summary it has not":       {[]hidingPivot{payHiding(sums...)}, payQuery(), figureAsk{Measure: "max", Column: "salary", Where: whereOf("dept", "Sales")}},
		"a column it has not":        {[]hidingPivot{payHiding(sums...)}, payQuery(), figureAsk{Measure: "sum", Column: "bonus", Where: whereOf("dept", "Sales")}},
		"a value shown as a share":   {[]hidingPivot{{Spec: peoplePivot(sums...)}}, payQuery(), sales},
		"partial periods left out":   {[]hidingPivot{{Spec: peoplePivot(sums...), Plain: []int{0}, Partial: true}}, payQuery(), sales},
		"an inner field alone":       {[]hidingPivot{payHiding(sums...)}, payQuery(), figureAsk{Measure: "sum", Column: "salary", Where: whereOf("site", "Leeds")}},
		"a filtered sheet": {[]hidingPivot{payHiding(sums...)}, func() model.QuerySpec {
			query := payQuery()
			query.Filters = []model.Filter{{Column: "site", Operator: "equals", Value: "Leeds"}}
			return query
		}(), sales},
		"a filtered pivot": {[]hidingPivot{func() hidingPivot {
			pivot := payHiding(sums...)
			pivot.Spec.Filters = []model.Filter{{Column: "grade", Operator: "not_equals", Value: "A"}}
			return pivot
		}()}, payQuery(), sales},
		"a searched sheet": {[]hidingPivot{payHiding(sums...)}, func() model.QuerySpec {
			query := payQuery()
			query.Search = "Sales"
			return query
		}(), sales},
		"unique rows": {[]hidingPivot{payHiding(sums...)}, func() model.QuerySpec {
			query := payQuery()
			query.Unique = true
			return query
		}(), sales},
		"a Top N": {[]hidingPivot{func() hidingPivot {
			pivot := payHiding(sums...)
			pivot.Spec.RowRule = &model.PivotRowRule{Direction: "top", Limit: 2}
			return pivot
		}()}, payQuery(), sales},
		"two pivots that hide": {[]hidingPivot{payHiding(sums...), func() hidingPivot {
			pivot := payHiding(sums...)
			pivot.Spec.Rows = []string{"site"}
			return pivot
		}()}, payQuery(), sales},
		"no pivot":                  {nil, payQuery(), sales},
		"rows counted by people":    {[]hidingPivot{people}, payQuery(), count},
		"a group there is not":      {[]hidingPivot{payHiding(sums...)}, payQuery(), figureAsk{Measure: "sum", Column: "salary", Where: whereOf("dept", "Kitchens")}},
		"two conditions on a field": {[]hidingPivot{payHiding(sums...)}, payQuery(), figureAsk{Measure: "sum", Column: "salary", Where: whereOf("dept", "Sales", "dept", "Legal")}},
	} {
		if reason := ask(refused.pivots, refused.query, refused.ask); reason == "" {
			t.Errorf("%s: a figure was given", name)
		}
	}
}

// A hidden group of the pivot, and each hidden with it, stays hidden.
func TestAHiddenGroupAndItsCompanionsStayHidden(t *testing.T) {
	app := payApp(people(peopleSizes))
	pivot := payHiding(salarySummaries...)
	_, reason, err := app.shownFigure(context.Background(), []hidingPivot{pivot}, payQuery(), 0, figureAsk{Measure: "count", Where: whereOf("dept", "Legal", "site", "Berlin")})
	if err != nil || reason != figureHidden {
		t.Fatalf("one person: %q %v", reason, err)
	}
	// A stricter limit than the pivot's own, noted on a schedule since, holds.
	if _, reason, _ := app.shownFigure(context.Background(), []hidingPivot{pivot}, payQuery(), 100, figureAsk{Measure: "sum", Column: "salary", Where: whereOf("dept", "Sales")}); reason != figureHidden {
		t.Fatalf("under the stricter limit: %q", reason)
	}
}

func TestReadingAFigureChangesNoStoredDefinition(t *testing.T) {
	app := payApp(people(peopleSizes))
	pivot := payHiding(salarySummaries...)
	pivot.Spec.PivotFilters = nil
	pivot.Spec.Filters = []model.Filter{{Column: " grade ", Operator: "Equals", Value: "A"}}
	before, _ := json.Marshal(pivot)
	_, _, _ = app.shownFigure(context.Background(), []hidingPivot{pivot}, payQuery(), 50, figureAsk{Measure: "count"})
	if after, _ := json.Marshal(pivot); string(after) != string(before) {
		t.Errorf("changed: %s", after)
	}
}
