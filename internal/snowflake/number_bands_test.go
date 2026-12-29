package snowflake

import (
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestSnowflakeGroupsANumberIntoBands(t *testing.T) {
	provider := seekTestProvider()
	provider.columns = append(provider.columns, snowflakeColumn{name: "Rate", databaseType: "FLOAT", ui: model.Column{Key: "Rate", Label: "Rate", Type: "percent"}})
	for dimension, expected := range map[string]string{
		"NetSales@by5000$":                  `CAST("NetSales" - MOD("NetSales", 5000) - IFF(MOD("NetSales", 5000) < 0, 5000, 0) AS NUMBER(38, 0))`,
		"NetSales@by5000from15000to150000$": `CAST(CASE WHEN "NetSales" < 15000 THEN 15000 - 5000 WHEN "NetSales" >= 150000 THEN 150000 ELSE "NetSales" - MOD(("NetSales" - (15000)), 5000) - IFF(MOD(("NetSales" - (15000)), 5000) < 0, 5000, 0) END AS NUMBER(38, 0))`,
		"Rate@by0.05%":                      `TRY_TO_DECIMAL(TO_VARCHAR("Rate"), 38, 9) - MOD(TRY_TO_DECIMAL(TO_VARCHAR("Rate"), 38, 9), 0.05)`,
	} {
		plan, err := provider.buildPivotQueryPlan(model.PivotSpec{Rows: []string{dimension}, Columns: []string{"Region"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100})
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(plan.SQL, expected) || !strings.Contains(plan.SQL, `AS "__dimension_0"`) || !strings.Contains(plan.SQL, `ORDER BY "__grouping_id", "__dimension_0"`) {
			t.Fatalf("%s: sql = %s", dimension, plan.SQL)
		}
	}
	for _, dimension := range []string{"Region@by5000", "NetSales@month", "NetSales@by0", "NetSales@by5000;drop", "NetSales@by5from1to0"} {
		if _, err := provider.buildPivotQueryPlan(model.PivotSpec{Rows: []string{dimension}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100}); err == nil {
			t.Errorf("%s is grouped", dimension)
		}
	}
}
