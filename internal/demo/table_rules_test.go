package demo

import (
	"context"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

type restrictedRules []model.WithheldColumn

func (rules restrictedRules) Withheld(string) ([]model.WithheldColumn, error) { return rules, nil }

type unreadableRules struct{}

func (unreadableRules) Withheld(string) ([]model.WithheldColumn, error) {
	return nil, errors.New("unreadable")
}

func governed() Provider {
	return Provider{Rules: restrictedRules{{Key: "net_sales", Label: "Net sales"}}}
}

func TestARestrictedColumnIsLeftOutAndRefusedEverywhere(t *testing.T) {
	ctx := context.Background()
	provider := governed()
	page, err := provider.Query(ctx, model.QuerySpec{Limit: 5, Columns: []string{"region", "net_sales"}})
	if err != nil {
		t.Fatal(err)
	}
	for _, columns := range [][]model.Column{page.Columns, page.AvailableColumns} {
		if slices.ContainsFunc(columns, func(column model.Column) bool { return column.Key == "net_sales" }) {
			t.Fatalf("listed: %+v", columns)
		}
	}
	for _, row := range page.Rows {
		if _, found := row["net_sales"]; found {
			t.Fatalf("read: %+v", row)
		}
	}
	listed, err := provider.SourceColumns(ctx, "DEMO.PUBLIC.RESTAURANT_PERFORMANCE")
	if err != nil || slices.ContainsFunc(listed, func(column model.Column) bool { return column.Key == "net_sales" }) {
		t.Fatalf("source columns %+v %v", listed, err)
	}

	refused := func(name string, err error) {
		t.Helper()
		if err == nil || !strings.Contains(err.Error(), "is restricted for this table") {
			t.Errorf("%s: %v", name, err)
		}
	}
	over := []model.Filter{{Column: "net_sales", Operator: "greater_than", Value: "1"}}
	_, err = provider.Query(ctx, model.QuerySpec{Limit: 5, Filters: over})
	refused("filter", err)
	_, err = provider.Query(ctx, model.QuerySpec{Limit: 5, Sort: "net_sales"})
	refused("sort", err)
	_, err = provider.DistinctValues(ctx, model.DistinctValueSpec{Column: "net_sales"})
	refused("values", err)
	_, err = provider.DistinctValues(ctx, model.DistinctValueSpec{Column: "region", Filters: over})
	refused("values under a filter", err)
	_, err = provider.ColumnStatistics(ctx, model.ColumnStatisticsSpec{Column: "net_sales"})
	refused("statistics", err)
	_, err = provider.Aggregate(ctx, model.AggregateSpec{Dimensions: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 10})
	refused("pivot value", err)
	_, err = provider.Aggregate(ctx, model.AggregateSpec{Dimensions: []string{"net_sales"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 10})
	refused("pivot field", err)
	_, err = provider.Totals(ctx, model.QuerySpec{Limit: 5}, model.TotalsRequest{Columns: []string{"net_sales"}})
	refused("totals", err)
	_, err = provider.Totals(ctx, model.QuerySpec{Limit: 5}, model.TotalsRequest{Columns: []string{"transactions"}, When: []model.TotalsCondition{{Column: "net_sales", Criterion: ">1"}}})
	refused("conditional total", err)
	_, err = provider.Lookup(ctx, model.QuerySpec{Limit: 5}, model.LookupRequest{Column: "order_id", Value: "ORD-0000000001", Returns: []string{"net_sales"}})
	refused("lookup", err)
	_, err = provider.Lookup(ctx, model.QuerySpec{Limit: 5}, model.LookupRequest{Column: "net_sales", Value: 1.0, Returns: []string{"region"}, Position: true})
	refused("a place by a restricted column", err)
	refused("export", provider.ValidateExport(ctx, model.QuerySpec{Limit: 5, Filters: over}))
}

func TestACalculatedColumnBuiltFromARestrictedOneIsLeftOut(t *testing.T) {
	page, err := governed().Query(context.Background(), model.QuerySpec{Limit: 5, CalculatedColumns: []model.CalculatedColumnSpec{
		{Key: "calc_a", Name: "Doubled", Expression: "=[Net sales]*2", Type: "number"},
		{Key: "calc_b", Name: "Again", Expression: "=[Doubled]+1", Type: "number"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	for _, column := range page.Columns {
		if column.Key == "calc_a" || column.Key == "calc_b" {
			t.Fatalf("built from a restricted column: %+v", column)
		}
	}
}

func TestNothingIsReadWhileTheRulesCannotBe(t *testing.T) {
	if _, err := (Provider{Rules: unreadableRules{}}).Query(context.Background(), model.QuerySpec{Limit: 5}); err == nil {
		t.Fatal("read without knowing the rules")
	}
}
