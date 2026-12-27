package snowflake

import (
	"fmt"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func searchTestProvider() *Provider {
	text := func(name string) snowflakeColumn {
		return snowflakeColumn{name: name, databaseType: "TEXT", ui: model.Column{Key: name, Type: "text"}}
	}
	columns := []snowflakeColumn{text("Region"), text("Name"), text("City"), {name: "Payload", databaseType: "BINARY", ui: model.Column{Key: "Payload", Type: "text"}}}
	return &Provider{source: `"DB"."S"."T"`, columns: columns, searchColumns: []snowflakeColumn{columns[0]}}
}

func names(columns []snowflakeColumn) string {
	parts := make([]string, len(columns))
	for i, column := range columns {
		parts[i] = column.name
	}
	return strings.Join(parts, ",")
}

func TestSearchColumnsForChoosesTheRequestedTextColumns(t *testing.T) {
	provider := searchTestProvider()
	if got := names(provider.searchColumnsFor(nil)); got != "Region" {
		t.Fatalf("default = %s", got)
	}
	if got := names(provider.searchColumnsFor([]string{"Name", "City", "Name"})); got != "Name,City" {
		t.Fatalf("chosen = %s", got)
	}
	if got := names(provider.searchColumnsFor([]string{"Payload", "Nope"})); got != "" {
		t.Fatalf("columns that cannot be searched match nothing, not the default columns, got %s", got)
	}
	if sql, args := searchPredicateSQL(nil), searchArgs("West", 0); sql != "(? = '')" || len(args) != 1 {
		t.Fatalf("a search of no columns = %s with %d values", sql, len(args))
	}
	provider.searchColumns = nil
	if got := provider.searchColumnsFor([]string{"Name"}); len(got) != 0 {
		t.Fatalf("a table with search turned off stays off, got %s", names(got))
	}
}

func TestSearchColumnsForIsBounded(t *testing.T) {
	provider := &Provider{}
	var requested []string
	for i := 0; i < model.MaximumSearchColumns+5; i++ {
		name := fmt.Sprintf("C%d", i)
		provider.columns = append(provider.columns, snowflakeColumn{name: name, databaseType: "TEXT", ui: model.Column{Key: name}})
		requested = append(requested, name)
	}
	provider.searchColumns = provider.columns[:1]
	if got := len(provider.searchColumnsFor(requested)); got != model.MaximumSearchColumns {
		t.Fatalf("searched %d columns", got)
	}
}

func TestOffsetPlanSearchesOnlyTheChosenColumns(t *testing.T) {
	provider := searchTestProvider()
	plan, err := provider.buildOffsetQueryPlan(model.QuerySpec{Source: provider.source, Limit: 25, Search: "x", SearchColumns: []string{"Name", "City"}})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.SQL, `"Name"`) || !strings.Contains(plan.SQL, `"City"`) || strings.Contains(plan.SQL, `"Region" ILIKE`) {
		t.Fatalf("expected the chosen columns only: %s", plan.SQL)
	}
	count := 0
	for _, arg := range plan.Args {
		if arg == "x" {
			count++
		}
	}
	// One bound value per chosen column, plus one for the match-rank term.
	if count != 3 {
		t.Fatalf("expected 3 bound search values for 2 columns, got %d in %#v", count, plan.Args)
	}
}

// firstrun (round 32): the search arrow said what is searched, and it was wrong.
func TestAPageNamesItsDefaultSearchColumns(t *testing.T) {
	provider := searchTestProvider()
	if got := strings.Join(provider.defaultSearchColumns(), ","); got != "Region" {
		t.Fatalf("default search columns = %s", got)
	}
}
