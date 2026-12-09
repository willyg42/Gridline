package snowflake

import (
	"errors"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// With no search columns, every query that carries a search reports the same
// error, so the browser can show what to do about it.
func TestASearchWithNoSearchColumnsReportsSearchDisabled(t *testing.T) {
	provider := pivotTestProvider(nil)
	if _, err := provider.buildPivotQueryPlan(model.PivotSpec{Search: "west", Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100}); !errors.Is(err, model.ErrSearchDisabled) {
		t.Fatalf("pivot: %v", err)
	}
	if _, err := provider.buildColumnStatisticsPlan(model.ColumnStatisticsSpec{Column: "region", Search: "west"}); !errors.Is(err, model.ErrSearchDisabled) {
		t.Fatalf("column statistics: %v", err)
	}
}
