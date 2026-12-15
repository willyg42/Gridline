package snowflake

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

// The driver returns a DATE as a time at midnight UTC. These tests keep that
// from reaching the person: dates in pivots and column statistics show the
// date alone, as they do in the grid and in exports.

func dateTestProvider(db *sql.DB) *Provider {
	provider := pivotTestProvider(db)
	provider.columns = append(provider.columns, snowflakeColumn{
		name: "BUSINESS_DATE", databaseType: "DATE",
		ui: model.Column{Key: "business_date", Label: "Business date", Type: "date", Format: "date"},
	})
	return provider
}

func TestAPivotGroupedByADateLabelsRowsWithTheDateAlone(t *testing.T) {
	day := time.Date(2026, 4, 23, 0, 0, 0, 0, time.UTC)
	db, _ := fakesql.New(t, fakesql.Response{
		Match: "GROUPING SETS", Columns: []string{"BUSINESS_DATE", "__measure_0", "__grouping_id"},
		Rows: [][]driver.Value{{day, int64(10), int64(0)}, {nil, int64(10), int64(1)}},
	})
	result, err := dateTestProvider(db).Pivot(context.Background(), model.PivotSpec{Rows: []string{"business_date"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if got := result.Leaf.Rows[0]["business_date"]; got != "2026-04-23" {
		t.Fatalf("a pivot date row = %#v, want 2026-04-23", got)
	}
}

// After the grouping step the query can name only what it projected, so a
// bucketed date (an expression) needs an alias there; naming the source column
// again fails on a real account ("invalid identifier").
func TestAPivotByADateBucketNamesItByAliasAfterGrouping(t *testing.T) {
	provider := dateTestProvider(nil)
	spec := model.PivotSpec{Rows: []string{"business_date@month"}, Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100}
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	bucket := `DATE_TRUNC('MONTH', TO_DATE("BUSINESS_DATE"))`
	if !strings.Contains(plan.SQL, bucket+` AS "__dimension_0"`) {
		t.Fatalf("the bucket must be aliased where it is computed: %s", plan.SQL)
	}
	outer := plan.SQL[strings.Index(plan.SQL, "FROM pivot_groups"):]
	if strings.Contains(outer, "BUSINESS_DATE") {
		t.Fatalf("after grouping, the bucket must be named by its alias: %s", outer)
	}
	if !strings.Contains(plan.SQL, `GROUP BY GROUPING SETS ((`+bucket+`, "STATUS")`) {
		t.Fatalf("grouping still uses the expression: %s", plan.SQL)
	}
	// A ranked row field is named by its alias in the ranking queries too.
	ranked := spec
	ranked.RowRule = &model.PivotRowRule{MeasureIndex: 0, Operator: "greater_than", Value: 1, Direction: "desc", Limit: 5}
	plan, err = provider.buildPivotQueryPlan(ranked)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(plan.SQL[strings.Index(plan.SQL, "eligible_rows AS"):], "BUSINESS_DATE") {
		t.Fatalf("the ranking queries must use the alias: %s", plan.SQL)
	}
}

func TestAPivotByADateBucketLabelsRowsWithTheDateAlone(t *testing.T) {
	month := time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC)
	db, _ := fakesql.New(t, fakesql.Response{
		Match: "GROUPING SETS", Columns: []string{"__dimension_0", "__measure_0", "__grouping_id"},
		Rows: [][]driver.Value{{month, int64(10), int64(0)}, {nil, int64(10), int64(1)}},
	})
	result, err := dateTestProvider(db).Pivot(context.Background(), model.PivotSpec{Rows: []string{"business_date@month"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if got := result.Leaf.Rows[0]["business_date@month"]; got != "2026-03-01" {
		t.Fatalf("a month bucket = %#v, want 2026-03-01", got)
	}
}

func TestColumnStatisticsOfADateShowTheRangeAsDates(t *testing.T) {
	first := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	last := time.Date(2026, 12, 31, 0, 0, 0, 0, time.UTC)
	db, _ := fakesql.New(t,
		fakesql.Response{
			Match: "APPROX_COUNT_DISTINCT", Columns: []string{"ROWS", "BLANK", "DISTINCT", "MIN_V", "MAX_V", "MIN_N", "MAX_N", "SUM_V", "AVG_V"},
			Rows: [][]driver.Value{{int64(100), int64(0), int64(365), first, last, float64(first.Unix()), float64(last.Unix()), nil, nil}},
		},
		fakesql.Response{Match: "BUCKET", Columns: []string{"BUCKET", "COUNT"}, Rows: [][]driver.Value{{int64(0), int64(100)}}},
	)
	result, err := dateTestProvider(db).ColumnStatistics(context.Background(), model.ColumnStatisticsSpec{Column: "business_date"})
	if err != nil {
		t.Fatal(err)
	}
	if result.Minimum != "2026-01-01" || result.Maximum != "2026-12-31" {
		t.Fatalf("range = %v to %v, want 2026-01-01 to 2026-12-31", result.Minimum, result.Maximum)
	}
}

func TestADateDimensionStillTreatsATimestampAsATimestamp(t *testing.T) {
	stamp := time.Date(2026, 4, 23, 13, 5, 9, 0, time.UTC)
	if got := normalizeSnowflakeDimensionValue(stamp, ""); got != "2026-04-23T13:05:09Z" {
		t.Fatalf("a timestamp = %#v", got)
	}
	if got := normalizeSnowflakeDimensionValue(int64(7), "date"); got != int64(7) {
		t.Fatalf("a non-time value = %#v", got)
	}
}
