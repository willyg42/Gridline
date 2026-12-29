package snowflake

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"reflect"
	"strings"
	"sync"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

var pivotContract = struct {
	sync.Mutex
	columns []string
	rows    [][]driver.Value
	query   string
	args    []driver.NamedValue
}{}

func init() {
	sql.Register("gridline-pivot-contract", pivotContractDriver{})
}

type pivotContractDriver struct{}

func (pivotContractDriver) Open(string) (driver.Conn, error) { return pivotContractConnection{}, nil }

type pivotContractConnection struct{}

func (pivotContractConnection) Prepare(string) (driver.Stmt, error) {
	return nil, errors.New("not supported")
}

func (pivotContractConnection) Close() error { return nil }

func (pivotContractConnection) Begin() (driver.Tx, error) { return nil, errors.New("not supported") }

func (pivotContractConnection) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	pivotContract.Lock()
	defer pivotContract.Unlock()
	pivotContract.query = query
	pivotContract.args = append([]driver.NamedValue(nil), args...)
	rows := make([][]driver.Value, len(pivotContract.rows))
	for index := range pivotContract.rows {
		rows[index] = append([]driver.Value(nil), pivotContract.rows[index]...)
	}
	return &pivotContractRows{columns: append([]string(nil), pivotContract.columns...), rows: rows}, nil
}

type pivotContractRows struct {
	columns []string
	rows    [][]driver.Value
	index   int
}

func (rows *pivotContractRows) Columns() []string { return rows.columns }

func (rows *pivotContractRows) Close() error { return nil }

func (rows *pivotContractRows) Next(destination []driver.Value) error {
	if rows.index >= len(rows.rows) {
		return io.EOF
	}
	copy(destination, rows.rows[rows.index])
	rows.index++
	return nil
}

func pivotTestProvider(db *sql.DB) *Provider {
	return &Provider{
		db: db, source: `"DB"."PUBLIC"."SALES"`, warehouse: "TEST_WH",
		sourceMetadata: model.DataSource{Identifier: "DB.PUBLIC.SALES", Database: "DB", Schema: "PUBLIC", Table: "SALES"},
		columns: []snowflakeColumn{
			{name: "REGION", databaseType: "TEXT", ui: model.Column{Key: "region", Label: "Region", Type: "text"}},
			{name: "STATUS", databaseType: "TEXT", ui: model.Column{Key: "status", Label: "Status", Type: "text"}},
			{name: "NET_SALES", databaseType: "NUMBER", ui: model.Column{Key: "net_sales", Label: "Net sales", Type: "currency"}},
		},
	}
}

func TestBuildPivotQueryPlanUsesOneBoundedGroupingSetsQuery(t *testing.T) {
	provider := pivotTestProvider(nil)
	spec := model.PivotSpec{Rows: []string{"region"}, Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 100}
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{"GROUP BY GROUPING SETS", `("REGION", "STATUS")`, `("REGION")`, `("STATUS")`, "()", "QUALIFY ROW_NUMBER()"} {
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("pivot query missing %q:\n%s", expected, plan.SQL)
		}
	}
	if strings.Count(plan.SQL, "FROM \"DB\".\"PUBLIC\".\"SALES\"") != 1 {
		t.Fatalf("pivot query should scan the source once:\n%s", plan.SQL)
	}
	if plan.LeafMask != 0 || plan.RowTotalMask != 1 || plan.ColumnTotalMask != 2 || plan.GrandTotalMask != 3 {
		t.Fatalf("unexpected grouping masks: %#v", plan)
	}
	if got := plan.Args[len(plan.Args)-1]; got != model.MaximumAggregateRows+1 {
		t.Fatalf("per-level bound = %v", got)
	}
}

func TestBuildPivotQueryPlanRanksAndFiltersEligibleRowsInSnowflake(t *testing.T) {
	provider := pivotTestProvider(nil)
	spec := model.PivotSpec{
		Rows: []string{"region"}, Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 100,
		RowRule: &model.PivotRowRule{MeasureIndex: 0, Direction: "desc", Limit: 10, Operator: "greater_than", Value: 50000},
	}
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{"eligible_rows AS", `"__measure_0" > ?`, `ORDER BY "__measure_0" DESC NULLS LAST`, `EQUAL_NULL(p."REGION", e."REGION")`} {
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("ranked pivot query missing %q:\n%s", expected, plan.SQL)
		}
	}
	if got := plan.Args[len(plan.Args)-3:]; !reflect.DeepEqual(got, []any{float64(50000), 10, model.MaximumAggregateRows + 1}) {
		t.Fatalf("ranked pivot args = %#v", got)
	}
}

func TestBuildPivotQueryPlanRanksARowFieldWithinItsParents(t *testing.T) {
	provider := pivotTestProvider(nil)
	// Rows region → status, columns: none; rank region (the outer field).
	spec := model.PivotSpec{
		Rows: []string{"region", "status"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 100,
		RowRule: &model.PivotRowRule{MeasureIndex: 0, Direction: "desc", Limit: 3, Field: "region"},
	}
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{`("REGION")`, `WHERE "__grouping_id" = 1`, `ROW_NUMBER() OVER (ORDER BY "__measure_0" DESC NULLS LAST, "REGION")`, `ON EQUAL_NULL(p."REGION", e."REGION")
WHERE`, `AND p."__grouping_id" <> 1`} {
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("outer-field ranking query missing %q:\n%s", expected, plan.SQL)
		}
	}

	// Rank status (the inner field) within each region: no extra grouping set.
	spec.RowRule.Field = "status"
	plan, err = provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{`ROW_NUMBER() OVER (PARTITION BY "REGION" ORDER BY "__measure_0" DESC NULLS LAST, "REGION", "STATUS")`, `ORDER BY p."__grouping_id", p."REGION", COALESCE(e."__row_rank", 0)`} {
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("inner-field ranking query missing %q:\n%s", expected, plan.SQL)
		}
	}
	if strings.Contains(plan.SQL, `<> `) {
		t.Fatalf("ranking the innermost field needs no extra grouping set:\n%s", plan.SQL)
	}

	spec.RowRule.Field = "restaurant"
	if _, err := provider.buildPivotQueryPlan(spec); err == nil {
		t.Fatal("a ranked field that is not a row field must be refused")
	}
}

func TestExecutePivotQueryPlanMapsLeafAndTotals(t *testing.T) {
	db, err := sql.Open("gridline-pivot-contract", "")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	pivotContract.Lock()
	pivotContract.columns = []string{"REGION", "STATUS", "__measure_0", "__groups", "__grouping_id"}
	pivotContract.rows = [][]driver.Value{
		{"Central", "Strong", int64(10), int64(9), int64(0)},
		{"Central", nil, int64(10), int64(9), int64(1)},
		{nil, "Strong", int64(10), int64(9), int64(2)},
		{nil, nil, int64(10), int64(9), int64(3)},
	}
	pivotContract.query = ""
	pivotContract.args = nil
	pivotContract.Unlock()
	provider := pivotTestProvider(db)
	spec := model.PivotSpec{Rows: []string{"region"}, Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 100}
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	result, err := provider.executePivotQueryPlan(context.Background(), spec, plan)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Leaf.Rows) != 1 || len(result.RowTotals.Rows) != 1 || len(result.ColumnTotals.Rows) != 1 || len(result.GrandTotal.Rows) != 1 {
		t.Fatalf("unexpected pivot levels: %#v", result)
	}
	if result.Leaf.Rows[0]["region"] != "Central" || result.Leaf.Rows[0]["__aggregate__count__rows"] != int64(10) {
		t.Fatalf("unexpected leaf row: %#v", result.Leaf.Rows[0])
	}
	if result.GrandTotal.Rows[0]["__aggregate__count__rows"] != int64(10) {
		t.Fatalf("unexpected grand total: %#v", result.GrandTotal.Rows[0])
	}
	pivotContract.Lock()
	query := pivotContract.query
	pivotContract.Unlock()
	if !strings.Contains(query, "GROUP BY GROUPING SETS") {
		t.Fatalf("unexpected executed query: %s", query)
	}
}

func TestPivotExportReturnsOnlyLeafCellsUpToTheLimit(t *testing.T) {
	provider := pivotTestProvider(nil)
	spec := model.PivotSpec{Rows: []string{"region"}, Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 100}
	plan, err := provider.pivotQueryPlanFor(spec, true, 1_000_001)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(plan.SQL, `WHERE "__grouping_id" = 0`) || plan.Args[len(plan.Args)-1] != 1_000_001 {
		t.Fatalf("a pivot export reads only leaf cells, bounded by the export limit:\n%s\n%v", plan.SQL, plan.Args)
	}
	spec.RowRule = &model.PivotRowRule{MeasureIndex: 0, Direction: "desc", Limit: 3}
	if plan, err = provider.pivotQueryPlanFor(spec, true, 11); err != nil || !strings.Contains(plan.SQL, `AND p."__grouping_id" = 0`) || !strings.Contains(plan.SQL, "eligible_rows AS") {
		t.Fatalf("a ranked pivot export still ranks the row totals but returns leaf cells: %v\n%s", err, plan.SQL)
	}

	db, err := sql.Open("gridline-pivot-contract", "")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	pivotContract.Lock()
	pivotContract.columns = []string{"REGION", "STATUS", "__measure_0", "__grouping_id"}
	pivotContract.rows = [][]driver.Value{
		{"Central", "Strong", float64(10), int64(0)},
		{"Central", "Watch", float64(20), int64(0)},
		{"West", "Strong", float64(30), int64(0)},
	}
	pivotContract.Unlock()
	stream, err := pivotTestProvider(db).OpenPivotExport(context.Background(), model.PivotSpec{Rows: []string{"region"}, Columns: []string{"status"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 100}, 2)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	var headers []string
	for _, column := range stream.Columns() {
		headers = append(headers, column.Header)
	}
	if strings.Join(headers, "|") != "Region|Status|Sum of Net sales" {
		t.Fatalf("headers: %v", headers)
	}
	var rows [][]any
	for {
		row, ok, err := stream.Next()
		if err != nil {
			t.Fatal(err)
		}
		if !ok {
			break
		}
		rows = append(rows, row)
	}
	if len(rows) != 2 || !stream.Truncated() || rows[1][1] != "Watch" || rows[1][2] != float64(20) {
		t.Fatalf("expected two cells and a cut-short export, got %v (truncated %v)", rows, stream.Truncated())
	}
	if _, counted := stream.(model.OtherCounter).OtherGroups(); counted {
		t.Fatal("an export with no Top N counts nothing left out")
	}
}

// first-time (round 25): a file's Other row said only "Other". A ranked
// export counts the rows its Top N leaves out in the same query, as the
// pivot does, so the file can say "Other (N items)".
func TestARankedPivotExportCountsTheRowsItLeavesOut(t *testing.T) {
	spec := model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 100, RowRule: &model.PivotRowRule{MeasureIndex: 0, Direction: "desc", Limit: 2}}
	plan, err := pivotTestProvider(nil).pivotQueryPlanFor(spec, true, 11)
	if err != nil || !plan.OtherGroups || !plan.TiedPastLimit || !strings.Contains(plan.SQL, `AS "__tied_past_limit", p."__grouping_id"`) {
		t.Fatalf("a ranked export reads the count of rows left out: %v\n%s", err, plan.SQL)
	}
	db, err := sql.Open("gridline-pivot-contract", "")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	pivotContract.Lock()
	pivotContract.columns = []string{"REGION", "__measure_0", "__other_groups", "__tied_past_limit", "__grouping_id"}
	pivotContract.rows = [][]driver.Value{
		{"West", float64(30), int64(9290), int64(3), int64(0)},
		{"Central", float64(20), int64(9290), int64(3), int64(0)},
	}
	pivotContract.Unlock()
	stream, err := pivotTestProvider(db).OpenPivotExport(context.Background(), spec, 10)
	if err != nil {
		t.Fatal(err)
	}
	defer stream.Close()
	var rows [][]any
	for {
		row, ok, err := stream.Next()
		if err != nil {
			t.Fatal(err)
		}
		if !ok {
			break
		}
		rows = append(rows, row)
	}
	if len(rows) != 2 || len(rows[0]) != 2 || rows[0][0] != "West" || rows[0][1] != float64(30) {
		t.Fatalf("the cells, without the count: %v", rows)
	}
	if count, counted := stream.(model.OtherCounter).OtherGroups(); !counted || count != 9290 {
		t.Fatalf("rows left out = %d (%v), want 9290", count, counted)
	}
	if count, counted := stream.(model.TieCounter).TiedPastLimit(); !counted || count != 3 {
		t.Fatalf("ties left out = %d (%v), want 3", count, counted)
	}
}

func TestBuildOffsetQueryPlanBindsProjectionFiltersAndPaging(t *testing.T) {
	provider := pivotTestProvider(nil)
	provider.cursorColumns = []snowflakeColumn{provider.columns[0]}
	spec := model.QuerySpec{Limit: 250, Sort: "region", Direction: "desc", Columns: []string{"region", "net_sales"}, Filters: []model.Filter{{Column: "net_sales", Operator: "greater_than", Value: "100"}}}
	plan, err := provider.buildOffsetQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{`SELECT "REGION", "NET_SALES"`, `"NET_SALES" > TO_DOUBLE(?)`, `ORDER BY "REGION" DESC NULLS LAST`, "LIMIT ? OFFSET ?"} {
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("offset query missing %q:\n%s", expected, plan.SQL)
		}
	}
	if len(plan.Projections) != 2 || len(plan.Args) != 4 {
		t.Fatalf("unexpected query plan: %#v", plan)
	}
	if plan.Args[1] != "100" || plan.Args[2] != 251 || plan.Args[3] != int64(0) {
		t.Fatalf("unexpected bound values: %#v", plan.Args)
	}
}

func TestAggregateQueryPlanAndExecutionContract(t *testing.T) {
	db, err := sql.Open("gridline-pivot-contract", "")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	provider := pivotTestProvider(db)
	spec := model.AggregateSpec{Dimensions: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "count", Column: "net_sales"}}, Limit: 10}
	plan, err := provider.buildAggregateQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{`COUNT("NET_SALES")`, `GROUP BY "REGION"`, "LIMIT ?"} {
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("aggregate query missing %q:\n%s", expected, plan.SQL)
		}
	}
	if got := plan.ResultColumns[1].Type; got != "number" {
		t.Fatalf("count output type = %q, want number", got)
	}
	pivotContract.Lock()
	pivotContract.columns = []string{"REGION", "__measure_0"}
	pivotContract.rows = [][]driver.Value{{"Central", int64(7)}}
	pivotContract.Unlock()
	result, err := provider.executeAggregateQueryPlan(context.Background(), spec, plan)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Rows) != 1 || result.Rows[0]["region"] != "Central" || result.Rows[0]["__aggregate__count__net_sales"] != int64(7) {
		t.Fatalf("unexpected aggregate result: %#v", result)
	}
}

func TestOffsetQueryExecutionMapsRowsAndBoundedCursors(t *testing.T) {
	db, err := sql.Open("gridline-pivot-contract", "")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	provider := pivotTestProvider(db)
	pivotContract.Lock()
	pivotContract.columns = []string{"REGION", "NET_SALES"}
	pivotContract.rows = [][]driver.Value{
		{"Central", float64(100)},
		{"Midwest", float64(200)},
		{"West", float64(300)},
	}
	pivotContract.Unlock()
	page, err := provider.queryOffsetCurrent(context.Background(), model.QuerySpec{Limit: 2, Sort: "region", Direction: "asc", Columns: []string{"region", "net_sales"}})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Rows) != 2 || page.Rows[0]["REGION"] != "Central" || page.Rows[1]["NET_SALES"] != float64(200) {
		t.Fatalf("unexpected page rows: %#v", page.Rows)
	}
	if page.NextCursor == "" || page.PreviousCursor != "" || len(page.RowIDs) != 2 {
		t.Fatalf("unexpected page cursors: %#v", page)
	}
}

func TestPivotDistinctCountAndMedian(t *testing.T) {
	provider := pivotTestProvider(nil)
	spec := model.PivotSpec{
		Rows: []string{"region"}, Limit: 100,
		Measures: []model.AggregateMeasure{
			{Function: "distinct", Column: "status"},
			{Function: "median", Column: "net_sales"},
			{Function: "distinct", Column: "status", When: &model.Filter{Column: "net_sales", Operator: "greater_than", Value: "100"}},
		},
	}
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{
		`COUNT(DISTINCT "STATUS") AS "__measure_0"`,
		`MEDIAN(TO_DOUBLE("NET_SALES")) AS "__measure_1"`,
		`COUNT(DISTINCT CASE WHEN "NET_SALES" > TO_DOUBLE(?) THEN "STATUS" END) AS "__measure_2"`,
	} {
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("pivot query missing %q:\n%s", expected, plan.SQL)
		}
	}
}

func TestPivotMeasureConditionIsAnAggregateOfACaseExpression(t *testing.T) {
	provider := pivotTestProvider(nil)
	spec := model.PivotSpec{
		Rows: []string{"region"}, Search: "", Limit: 100,
		Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}},
		Measures: []model.AggregateMeasure{
			{Function: "sum", Column: "net_sales", When: &model.Filter{Column: "status", Operator: "equals", Value: "Open"}},
			{Function: "count", When: &model.Filter{Column: "net_sales", Operator: "greater_than", Value: "100"}},
			{Function: "sum", Column: "net_sales"},
		},
	}
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{
		`SUM(CASE WHEN TO_VARCHAR("STATUS") ILIKE (?) ESCAPE '!' THEN TO_DOUBLE("NET_SALES") END) AS "__measure_0"`,
		`COUNT(CASE WHEN "NET_SALES" > TO_DOUBLE(?) THEN 1 END) AS "__measure_1"`,
		`SUM(TO_DOUBLE("NET_SALES")) AS "__measure_2"`,
	} {
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("pivot query missing %q:\n%s", expected, plan.SQL)
		}
	}
	// The measures come first in the text, then the search, the filters and the bound.
	want := []any{"Open", "100", "", "West", model.MaximumAggregateRows + 1}
	if len(plan.Args) != len(want) {
		t.Fatalf("args = %#v", plan.Args)
	}
	for index := range want {
		if fmt.Sprint(plan.Args[index]) != fmt.Sprint(want[index]) {
			t.Fatalf("arg %d = %#v, want %#v (all %#v)", index, plan.Args[index], want[index], plan.Args)
		}
	}
	for name, when := range map[string]*model.Filter{
		"an unknown column": {Column: "nope", Operator: "equals", Value: "x"},
		"a bad operator":    {Column: "status", Operator: "greater_than", Value: "1"},
	} {
		bad := model.PivotSpec{Rows: []string{"region"}, Limit: 100, Measures: []model.AggregateMeasure{{Function: "count", When: when}}}
		if _, err := provider.buildPivotQueryPlan(bad); err == nil {
			t.Fatalf("%s: expected an error", name)
		}
	}
}

func TestPivotPercentilesAreContinuousAndKeepTheirCondition(t *testing.T) {
	provider := pivotTestProvider(nil)
	spec := model.PivotSpec{
		Rows: []string{"region"}, Limit: 100,
		Measures: []model.AggregateMeasure{
			{Function: "p25", Column: "net_sales"},
			{Function: "p90", Column: "net_sales", When: &model.Filter{Column: "net_sales", Operator: "greater_than", Value: "100"}},
		},
	}
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{
		`PERCENTILE_CONT(0.25) WITHIN GROUP (ORDER BY TO_DOUBLE("NET_SALES")) AS "__measure_0"`,
		`PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY CASE WHEN "NET_SALES" > TO_DOUBLE(?) THEN TO_DOUBLE("NET_SALES") END) AS "__measure_1"`,
	} {
		if !strings.Contains(plan.SQL, expected) {
			t.Fatalf("pivot query missing %q:\n%s", expected, plan.SQL)
		}
	}
	if label := model.AggregateColumnLabel(spec.Measures[1], model.Column{Label: "Pay"}); !strings.HasPrefix(label, "90th percentile of Pay") {
		t.Fatalf("named for the percentile: %q", label)
	}
}

// scale (round 26): a Top N whose last place tied with rows it left out broke
// the tie by label without saying so. The pivot counts those ties in the same
// query, after the Other count.
func TestARankedPivotCountsTheTiesItLeavesOut(t *testing.T) {
	spec := model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 100, RowRule: &model.PivotRowRule{MeasureIndex: 0, Direction: "desc", Limit: 1}}
	provider := pivotTestProvider(nil)
	plan, err := provider.buildPivotQueryPlan(spec)
	if err != nil || !plan.OtherGroups || !plan.TiedPastLimit || !strings.Contains(plan.SQL, `AS "__other_groups", (SELECT COUNT(*) FROM pivot_groups WHERE "__grouping_id" = 0 AND "__measure_0" = (SELECT MAX_BY("__measure_0", "__row_rank") FROM eligible_rows))`) {
		t.Fatalf("a ranked pivot reads the ties it leaves out: %v\n%s", err, plan.SQL)
	}
	if exported, err := provider.pivotQueryPlanFor(spec, true, 11); err != nil || !exported.TiedPastLimit || !strings.Contains(exported.SQL, "__tied_past_limit") {
		t.Fatalf("an export counts them too, for its record: %v\n%s", err, exported.SQL)
	}
	db, err := sql.Open("gridline-pivot-contract", "")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	pivotContract.Lock()
	pivotContract.columns = []string{"REGION", "__measure_0", "__other_groups", "__tied_past_limit", "__groups", "__grouping_id"}
	pivotContract.rows = [][]driver.Value{
		{"West", float64(30), int64(4), int64(2), int64(9), int64(0)},
		{nil, float64(90), int64(4), int64(2), int64(9), int64(1)},
	}
	pivotContract.Unlock()
	result, err := pivotTestProvider(db).executePivotQueryPlan(context.Background(), spec, plan)
	if err != nil {
		t.Fatal(err)
	}
	if result.OtherGroups == nil || *result.OtherGroups != 4 || result.TiedPastLimit == nil || *result.TiedPastLimit != 2 {
		t.Fatalf("other %v, ties %v; want 4 and 2", result.OtherGroups, result.TiedPastLimit)
	}
}
