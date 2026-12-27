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
		Match: "GROUPING SETS", Columns: []string{"BUSINESS_DATE", "__measure_0", "__groups", "__grouping_id"},
		Rows: [][]driver.Value{{day, int64(10), int64(9), int64(0)}, {nil, int64(10), int64(9), int64(1)}},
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
		Match: "GROUPING SETS", Columns: []string{"__dimension_0", "__measure_0", "__first_0", "__last_0", "__monthly_0", "__groups", "__grouping_id"},
		Rows: [][]driver.Value{{month, int64(10), "2026-03-04", "2026-03-28", false, int64(9), int64(0)}, {nil, int64(10), "2026-03-04", "2026-03-28", false, int64(9), int64(1)}},
	})
	result, err := dateTestProvider(db).Pivot(context.Background(), model.PivotSpec{Rows: []string{"business_date@month"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100})
	if err != nil {
		t.Fatal(err)
	}
	if got := result.Leaf.Rows[0]["business_date@month"]; got != "2026-03-01" {
		t.Fatalf("a month bucket = %#v, want 2026-03-01", got)
	}
	// The grand total says which days the months cover, for partial periods.
	if got := result.GrandTotal.Spans; len(got) != 1 || got[0] != (model.DateSpan{Column: "business_date", First: "2026-03-04", Last: "2026-03-28"}) {
		t.Fatalf("the date span = %#v", got)
	}
}

func TestColumnStatisticsOfADateShowTheRangeAsDates(t *testing.T) {
	first := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	last := time.Date(2026, 12, 31, 0, 0, 0, 0, time.UTC)
	db, _ := fakesql.New(t,
		fakesql.Response{
			Match: "APPROX_COUNT_DISTINCT", Columns: []string{"ROWS", "BLANK", "DISTINCT", "MIN_V", "MAX_V", "MIN_N", "MAX_N", "SUM_V", "AVG_V", "MEDIAN_N", "P25", "P75"},
			Rows: [][]driver.Value{{int64(100), int64(0), int64(365), first, last, float64(first.Unix()), float64(last.Unix()), nil, nil, nil, nil, nil}},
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

func TestAPivotByWeekReportsItsFirstAndLastDateButAnExportDoesNot(t *testing.T) {
	provider := dateTestProvider(nil)
	spec := model.PivotSpec{Rows: []string{"business_date@week"}, Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100}
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.SQL, `TO_CHAR(TO_DATE(MIN("BUSINESS_DATE")), 'YYYY-MM-DD') AS "__first_0"`) || !strings.Contains(plan.SQL, `TO_CHAR(TO_DATE(MAX("BUSINESS_DATE")), 'YYYY-MM-DD') AS "__last_0"`) || len(plan.Spans) != 1 {
		t.Fatalf("a pivot by week reads the dates' span in the same query:\n%s", plan.SQL)
	}
	ranked := spec
	ranked.RowRule = &model.PivotRowRule{MeasureIndex: 0, Direction: "desc", Limit: 5}
	if plan, err = provider.buildPivotQueryPlan(ranked); err != nil || !strings.Contains(plan.SQL, `p."__first_0", p."__last_0", p."__monthly_0", (SELECT COUNT(*) FROM pivot_groups WHERE "__grouping_id" = 1) - (SELECT COUNT(*) FROM eligible_rows) AS "__other_groups", `) || !strings.Contains(plan.SQL, `AS "__tied_past_limit", COUNT(*) OVER (PARTITION BY p."__grouping_id") AS "__groups", p."__grouping_id"`) || !plan.OtherGroups {
		t.Fatalf("a ranked pivot carries the span through its ranking: %v\n%s", err, plan.SQL)
	}
	if plan, err = provider.pivotQueryPlanFor(spec, true, 101); err != nil || strings.Contains(plan.SQL, "__first_") || len(plan.Spans) != 0 {
		t.Fatalf("an export reads only cells: %v\n%s", err, plan.SQL)
	}
	daily := model.PivotSpec{Rows: []string{"business_date@day"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100}
	if plan, err = provider.buildPivotQueryPlan(daily); err != nil || strings.Contains(plan.SQL, "__first_") {
		t.Fatalf("a day cannot be partial: %v\n%s", err, plan.SQL)
	}
}

func TestATotalAggregateReportsTheFirstAndLastDateOfTheRowsItKeeps(t *testing.T) {
	db, _ := fakesql.New(t, fakesql.Response{
		Match: "__first_0", Columns: []string{"__measure_0", "__first_0", "__last_0", "__monthly_0"},
		Rows: [][]driver.Value{{int64(10), "2026-03-04", "2026-03-28", false}},
	})
	provider := dateTestProvider(db)
	spec := model.AggregateSpec{Measures: []model.AggregateMeasure{{Function: "count"}}, Spans: []string{"business_date"}, Limit: 1}
	result, err := provider.Aggregate(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Spans) != 1 || result.Spans[0] != (model.DateSpan{Column: "business_date", First: "2026-03-04", Last: "2026-03-28"}) {
		t.Fatalf("spans = %#v", result.Spans)
	}
	if result.Rows[0][model.AggregateColumnKey(spec.Measures[0])] != int64(10) {
		t.Fatalf("the total = %#v", result.Rows[0])
	}
	grouped := spec
	grouped.Dimensions = []string{"status"}
	if _, err := provider.buildAggregateQueryPlan(grouped); err == nil {
		t.Fatal("spans come only with a total")
	}
	notDate := spec
	notDate.Spans = []string{"status"}
	if _, err := provider.buildAggregateQueryPlan(notDate); err == nil || !strings.Contains(err.Error(), "not a date") {
		t.Fatalf("a span is of a date column: %v", err)
	}
}

func TestASpanOfMonthStartsSaysSo(t *testing.T) {
	if got := monthStartsSQL(`"PERIOD"`); got != `COALESCE(BOOLAND_AGG(DAYOFMONTH(TO_DATE("PERIOD")) = 1), FALSE)` {
		t.Fatalf("month starts SQL = %s", got)
	}
	for _, value := range []any{true, "true", "TRUE", int64(1)} {
		if span := readSpan("period", []any{"2025-11-01", "2026-10-01", value}); !span.MonthStarts || span.Last != "2026-10-01" {
			t.Fatalf("%#v reads as %+v", value, span)
		}
	}
	for _, value := range []any{false, nil, "false", int64(0)} {
		if span := readSpan("period", []any{"2025-11-01", "2026-10-01", value}); span.MonthStarts {
			t.Fatalf("%#v reads as month starts", value)
		}
	}
}
