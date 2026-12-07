package snowflake

import (
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestEscapeLikeMakesWildcardsLiteral(t *testing.T) {
	cases := map[string]string{
		"plain":  "plain",
		"50%":    "50!%",
		"a_b":    "a!_b",
		"wow!":   "wow!!",
		"%_!":    "!%!_!!",
		"":       "",
		"100%_!": "100!%!_!!",
	}
	for input, want := range cases {
		if got := escapeLike(input); got != want {
			t.Errorf("escapeLike(%q) = %q; want %q", input, got, want)
		}
	}
}

func TestILikePredicateShapes(t *testing.T) {
	cases := map[string]string{
		"contains":     `TO_VARCHAR("C") ILIKE ('%' || ? || '%') ESCAPE '!'`,
		"not_contains": `TO_VARCHAR("C") NOT ILIKE ('%' || ? || '%') ESCAPE '!'`,
		"starts_with":  `TO_VARCHAR("C") ILIKE (? || '%') ESCAPE '!'`,
		"ends_with":    `TO_VARCHAR("C") ILIKE ('%' || ?) ESCAPE '!'`,
		"equals":       `TO_VARCHAR("C") ILIKE (?) ESCAPE '!'`,
		"not_equals":   `TO_VARCHAR("C") NOT ILIKE (?) ESCAPE '!'`,
	}
	for operator, want := range cases {
		if got := ilikePredicate(`"C"`, operator); got != want {
			t.Errorf("%s: %q; want %q", operator, got, want)
		}
	}
}

func TestSearchPredicateAndArgsLineUp(t *testing.T) {
	columns := []snowflakeColumn{{name: "Region"}, {name: "Status"}}
	sql := searchPredicateSQL(columns)
	args := searchArgs("50%_", len(columns))
	if got, want := strings.Count(sql, "?"), len(args); got != want {
		t.Fatalf("%d placeholders but %d args: %s", got, want, sql)
	}
	for _, arg := range args {
		if arg != "50!%!_" {
			t.Fatalf("search value was not escaped: %#v", args)
		}
	}
	if !strings.HasPrefix(sql, "(? = '' OR ") || strings.Count(sql, "ESCAPE '!'") != 2 {
		t.Fatalf("unexpected predicate: %s", sql)
	}
	if got := searchPredicateSQL(nil); got != "(? = '')" || len(searchArgs("x", 0)) != 1 {
		t.Fatalf("no search columns must still bind the emptiness check, got %q", got)
	}
}

func TestTextFiltersBindEscapedLiterals(t *testing.T) {
	provider := &Provider{columns: []snowflakeColumn{
		{name: "Region", databaseType: "TEXT", ui: model.Column{Key: "Region", Type: "text"}},
	}}
	for _, operator := range []string{"equals", "not_equals", "contains", "not_contains", "starts_with", "ends_with"} {
		predicate, args, err := provider.buildFilterPredicates([]model.Filter{{Column: "Region", Operator: operator, Value: "50%_"}})
		if err != nil {
			t.Fatalf("%s: %v", operator, err)
		}
		if len(args) != 1 || args[0] != "50!%!_" {
			t.Errorf("%s: value not escaped, args = %#v", operator, args)
		}
		if !strings.Contains(predicate, "ESCAPE '!'") || strings.Count(predicate, "?") != 1 {
			t.Errorf("%s: unexpected predicate %q", operator, predicate)
		}
	}
}

func TestOffsetPlanEscapesSearch(t *testing.T) {
	provider := &Provider{
		source:        `"DB"."S"."T"`,
		columns:       []snowflakeColumn{{name: "Region", databaseType: "TEXT", ui: model.Column{Key: "Region", Type: "text"}}},
		searchColumns: []snowflakeColumn{{name: "Region", databaseType: "TEXT", ui: model.Column{Key: "Region", Type: "text"}}},
	}
	plan, err := provider.buildOffsetQueryPlan(model.QuerySpec{Source: provider.source, Limit: 25, Search: "a_b"})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.SQL, "ESCAPE '!'") {
		t.Fatalf("search clause must escape: %s", plan.SQL)
	}
	escaped := 0
	for _, arg := range plan.Args {
		if arg == "a!_b" {
			escaped++
		}
	}
	if escaped != 2 {
		t.Fatalf("expected the escaped search value bound twice, args = %#v", plan.Args)
	}
}
