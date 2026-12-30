package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

type restrictedRules []model.WithheldColumn

func (rules restrictedRules) Withheld(string) ([]model.WithheldColumn, error) { return rules, nil }

func TestARestrictedColumnIsNeverSelected(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{
		Match:   "SELECT",
		Columns: []string{"REGION", "STATUS"},
		Rows:    [][]driver.Value{{"West", "Open"}},
	})
	provider := pivotTestProvider(db).GovernedBy(restrictedRules{{Key: "net_sales", Label: "Net sales"}})
	page, err := provider.Query(context.Background(), model.QuerySpec{Limit: 5, Columns: []string{"region", "status", "net_sales"}})
	if err != nil {
		t.Fatal(err)
	}
	for _, column := range page.AvailableColumns {
		if column.Key == "net_sales" {
			t.Fatal("still offered")
		}
	}
	if query := fake.LastCall().Query; strings.Contains(query, "NET_SALES") {
		t.Fatalf("selected:\n%s", query)
	}
	for name, spec := range map[string]model.QuerySpec{
		"filter": {Limit: 5, Filters: []model.Filter{{Column: "net_sales", Operator: "greater_than", Value: "1"}}},
		"sort":   {Limit: 5, Sort: "net_sales"},
	} {
		if _, err := provider.Query(context.Background(), spec); err == nil || !strings.Contains(err.Error(), "restricted") {
			t.Errorf("%s: %v", name, err)
		}
	}
}
