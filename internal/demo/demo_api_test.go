package demo

import (
	"encoding/json"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// normalizedFilters decodes filters the way a query session does, filling in
// default groups and rejecting malformed ones.
func normalizedFilters(t *testing.T, raw string) []model.Filter {
	t.Helper()
	var spec model.QuerySpec
	if err := json.Unmarshal([]byte(`{"filters":`+raw+`}`), &spec); err != nil {
		t.Fatal(err)
	}
	if err := model.ValidateQuerySpec(&spec); err != nil {
		t.Fatal(err)
	}
	return spec.Filters
}

func TestBlankFilterDoesNotRequireAValue(t *testing.T) {
	filters := normalizedFilters(t, `[{"column":"region","operator":"is_blank","value":""}]`)
	if len(filters) != 1 || filters[0].Operator != "is_blank" {
		t.Fatalf("unexpected blank filter: %#v", filters)
	}
	column := model.Column{Key: "region", Type: "text"}
	if err := model.ValidateFilter(column, filters[0]); err != nil {
		t.Fatalf("validate blank filter: %v", err)
	}
	if !matchesDemoFilter(nil, filters[0]) || matchesDemoFilter("Central", filters[0]) {
		t.Fatal("blank filter did not distinguish blank and populated values")
	}
}

func TestAdvancedFiltersAndGroups(t *testing.T) {
	filters := normalizedFilters(t, `[
		{"column":"region","operator":"starts_with","value":"Cent","group":"location","groupLogic":"or"},
		{"column":"region","operator":"equals","value":"West","group":"location","groupLogic":"or"},
		{"column":"net_sales","operator":"greater_than_or_equal","value":"100","group":"sales","groupLogic":"and"},
		{"column":"status","operator":"is_not_blank","value":"","group":"sales","groupLogic":"and"}
	]`)
	row := map[string]any{"region": "Central", "net_sales": 150.0, "status": "On plan"}
	if !RowMatchesFilters(row, filters) {
		t.Fatal("expected grouped filters to match")
	}
	row["net_sales"] = 50.0
	if RowMatchesFilters(row, filters) {
		t.Fatal("expected the AND group to reject the row")
	}
}
