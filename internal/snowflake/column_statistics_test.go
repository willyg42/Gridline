package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

func TestColumnStatisticsOfANumberReadsASummaryAndAHistogram(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{
			Match: "APPROX_COUNT_DISTINCT", Columns: []string{"ROWS", "BLANK", "DISTINCT", "MIN_V", "MAX_V", "MIN_N", "MAX_N", "SUM_V", "AVG_V", "MEDIAN_N", "P25", "P75"},
			Rows: [][]driver.Value{{int64(1000), int64(4), int64(950), float64(10), float64(110), float64(10), float64(110), "12345678901234567.89", "59.500000", float64(58.25), float64(35.5), float64(84.75)}},
		},
		fakesql.Response{
			Match: "BUCKET", Columns: []string{"BUCKET", "COUNT"},
			Rows: [][]driver.Value{{int64(0), int64(600)}, {int64(9), int64(396)}},
		},
	)
	provider := pivotTestProvider(db)
	provider.searchColumns = []snowflakeColumn{provider.columns[0]}
	result, err := provider.ColumnStatistics(context.Background(), model.ColumnStatisticsSpec{
		Column: "net_sales", Search: "50%", Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.Kind != "number" || result.Rows != 1000 || result.Blank != 4 || result.Distinct != 950 || !result.DistinctApproximate {
		t.Fatalf("result = %+v", result)
	}
	if len(result.Histogram) != 10 || result.Histogram[0].Count != 600 || result.Histogram[9].Count != 396 || result.Histogram[9].High != 110 {
		t.Fatalf("histogram = %+v", result.Histogram)
	}
	if fake.CallCount() != 2 {
		t.Fatalf("queries = %d", fake.CallCount())
	}
	summary := fake.Calls[0]
	if !strings.Contains(summary.Query, "SUM(V), AVG(V)") || result.Sum != "12345678901234567.89" || result.Average != "59.500000" {
		t.Fatalf("totals must come from the column, exactly: %v %v %s", result.Sum, result.Average, summary.Query)
	}
	if !strings.Contains(summary.Query, "APPROX_PERCENTILE(N, 0.5)") || result.Median != 58.25 || !result.MedianApproximate {
		t.Fatalf("the median is an estimate from the same query: %v %v %s", result.Median, result.MedianApproximate, summary.Query)
	}
	if !strings.Contains(summary.Query, "APPROX_PERCENTILE(N, 0.25), APPROX_PERCENTILE(N, 0.75)") || result.LowerQuartile != 35.5 || result.UpperQuartile != 84.75 {
		t.Fatalf("and so are the quartiles: %v %v %s", result.LowerQuartile, result.UpperQuartile, summary.Query)
	}
	if !strings.Contains(summary.Query, `SELECT "NET_SALES" AS V`) || !strings.Contains(summary.Query, "V::FLOAT AS N") {
		t.Fatalf("summary = %s", summary.Query)
	}
	// Search patterns, then the filter value, in the order they appear.
	if args := summary.ArgValues(); len(args) != 3 || args[0] != "50!%" || args[1] != "50!%" || args[2] != "West" {
		t.Fatalf("summary args = %#v", args)
	}
	if args := fake.LastCall().ArgValues(); len(args) != 5 || args[3] != float64(10) || args[4] != float64(10) {
		t.Fatalf("histogram args must end with the low bound and bucket width: %#v", args)
	}
}

func TestColumnStatisticsOfTextReadsTopValues(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{
			Match: "APPROX_COUNT_DISTINCT", Columns: []string{"ROWS", "BLANK", "DISTINCT", "MIN_V", "MAX_V", "MIN_N", "MAX_N", "SUM_V", "AVG_V", "MEDIAN_N", "P25", "P75"},
			Rows: [][]driver.Value{{int64(30), int64(0), int64(3), "Central", "West", nil, nil, nil, nil, nil, nil, nil}},
		},
		fakesql.Response{
			Match: "ORDER BY 2 DESC", Columns: []string{"VALUE", "COUNT"},
			Rows: [][]driver.Value{{"West", int64(20)}, {"Central", int64(10)}},
		},
	)
	provider := pivotTestProvider(db)
	result, err := provider.ColumnStatistics(context.Background(), model.ColumnStatisticsSpec{Column: "region"})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(fake.Calls[0].Query, "NULL, NULL") || result.Sum != nil {
		t.Fatalf("text has no totals: %s", fake.Calls[0].Query)
	}
	if result.Kind != "text" || result.Minimum != "Central" || result.Maximum != "West" || len(result.Histogram) != 0 {
		t.Fatalf("result = %+v", result)
	}
	if len(result.TopValues) != 2 || result.TopValues[0].Value != "West" || result.TopValues[0].Count != 20 {
		t.Fatalf("top values = %+v", result.TopValues)
	}
	if args := fake.LastCall().ArgValues(); args[len(args)-1] != int64(model.ColumnStatisticsTopValues) {
		t.Fatalf("top values must be bounded, args = %#v", args)
	}
}

func TestColumnStatisticsBindsCalculatedExpressionsFirst(t *testing.T) {
	provider := pivotTestProvider(nil)
	plan, err := provider.buildColumnStatisticsPlan(model.ColumnStatisticsSpec{
		Column:            "__calculated__band",
		CalculatedColumns: []model.CalculatedColumnSpec{{Key: "__calculated__band", Name: "Band", Expression: `=IF([NET_SALES] > 100, "High", "Low")`, Type: "text"}},
		Filters:           []model.Filter{{Column: "region", Operator: "equals", Value: "West"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(plan.scopedSQL, "WITH scoped_values AS (\nSELECT (") || plan.kind != "text" {
		t.Fatalf("kind = %s sql = %s", plan.kind, plan.scopedSQL)
	}
	if strings.Count(plan.scopedSQL, "?") != len(plan.args) || plan.args[len(plan.args)-1] != "West" {
		t.Fatalf("the expression's arguments come first and the filter's last: %s %#v", plan.scopedSQL, plan.args)
	}
}

func TestColumnStatisticsRefuseAnUnknownColumn(t *testing.T) {
	provider := pivotTestProvider(nil)
	if _, err := provider.buildColumnStatisticsPlan(model.ColumnStatisticsSpec{Column: "missing"}); err == nil {
		t.Fatal("an unknown column must be refused")
	}
}
