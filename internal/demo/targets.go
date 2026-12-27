package demo

import (
	"errors"
	"fmt"
	"math"
	"sort"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// The demo's second table: a monthly sales and transactions target for each
// region, the kind of small governed table (a budget, a quota) that a pivot of
// the large table is compared with. It has one row per region and month the
// restaurant data covers, and is read whole.

var restaurantSource = model.DataSource{Identifier: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Database: "DEMO", Schema: "PUBLIC", Table: "RESTAURANT_PERFORMANCE", Type: "TABLE"}

var targetsSource = model.DataSource{Identifier: "DEMO.PUBLIC.SALES_TARGETS", Database: "DEMO", Schema: "PUBLIC", Table: "SALES_TARGETS", Type: "TABLE"}

// TargetColumns are the targets table's columns. Region and Month match the
// restaurant table's Region and Business date (by month).
var TargetColumns = []model.Column{
	{Key: "region", Label: "Region", Type: "text", Width: 122, Sortable: true, SourceType: "VARCHAR(32)"},
	{Key: "month", Label: "Month", Type: "date", Width: 130, Sortable: true, SourceType: "DATE"},
	{Key: "target_sales", Label: "Target sales", Type: "currency", Width: 150, Sortable: true, SourceType: "NUMBER(18,2)"},
	{Key: "target_transactions", Label: "Target transactions", Type: "number", Width: 160, Sortable: true, SourceType: "NUMBER(12,0)"},
}

var (
	targetsOnce sync.Once
	targets     table
)

// targetsTable is the targets table, worked out once.
func targetsTable() table {
	targetsOnce.Do(func() {
		targets = table{columns: TargetColumns, source: targetsSource, fixed: targetRows()}
	})
	return targets
}

// targetRows sets each region's monthly target near what it sold: the month's
// sales at a full month's pace (a month the data covers only in part is scaled
// up to all of its days), a few percent above or below, rounded as a planner
// would. Some regions beat their target in a month and others miss it.
func targetRows() []map[string]any {
	type monthKey struct{ region, month string }
	type actual struct {
		sales, transactions float64
		days                map[string]bool
	}
	actuals := make(map[monthKey]*actual)
	_ = plainTable.visitCycle(false, func(_ int64, row map[string]any, weight int64) error {
		date := fmt.Sprint(row["business_date"])
		key := monthKey{fmt.Sprint(row["region"]), date[:7] + "-01"}
		entry := actuals[key]
		if entry == nil {
			entry = &actual{days: map[string]bool{}}
			actuals[key] = entry
		}
		entry.sales += row["net_sales"].(float64) * float64(weight)
		entry.transactions += float64(row["transactions"].(int64) * weight)
		entry.days[date] = true
		return nil
	})
	keys := make([]monthKey, 0, len(actuals))
	for key := range actuals {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].region != keys[j].region {
			return keys[i].region < keys[j].region
		}
		return keys[i].month < keys[j].month
	})
	regionIndex := map[string]int{}
	rows := make([]map[string]any, 0, len(keys))
	for _, key := range keys {
		entry := actuals[key]
		first, _ := time.Parse("2006-01-02", key.month)
		days := float64(first.AddDate(0, 1, -1).Day())
		pace := days / float64(len(entry.days))
		if _, seen := regionIndex[key.region]; !seen {
			regionIndex[key.region] = len(regionIndex)
		}
		// Between 4% under and 4% over the month's pace, varying by region and month.
		factor := 1 + 0.02*float64((regionIndex[key.region]*7+int(first.Month())*3)%5-2)
		rows = append(rows, map[string]any{
			"region":              key.region,
			"month":               key.month,
			"target_sales":        significant(entry.sales*pace*factor, 3),
			"target_transactions": int64(significant(entry.transactions*pace*factor, 3)),
		})
	}
	return rows
}

// significant rounds a positive amount to its first `digits` significant digits.
func significant(value float64, digits int) float64 {
	if value <= 0 {
		return 0
	}
	scale := math.Pow(10, math.Floor(math.Log10(value))-float64(digits-1))
	return math.Round(value/scale) * scale
}

// errSmallTable is the answer from a demo read that only the large table has.
var errSmallTable = errors.New("This is not available on the Sales targets demo table")

// fixedQuery is a page of a small table: every matching row, sorted, from the
// cursor's position. With a handful of rows it is exact, unlike the large
// table's pages, which sort what they read. Its calculated columns are worked
// out with each row, so they sort, filter and group like its own.
func (t table) fixedQuery(spec model.QuerySpec) (model.QueryPage, error) {
	if spec.Unique {
		return model.QueryPage{}, errSmallTable
	}
	keys := []model.SortKey{}
	if spec.Sort != "" {
		keys = append(keys, model.SortKey{Column: spec.Sort, Direction: spec.Direction})
	}
	keys = append(keys, spec.ThenBy...)
	for _, key := range keys {
		if !t.has(key.Column) {
			return model.QueryPage{}, errors.New("unknown sort column")
		}
	}
	for _, filter := range spec.Filters {
		column, ok := t.column(filter.Column)
		if !ok {
			return model.QueryPage{}, fmt.Errorf("unknown filter column %q", filter.Column)
		}
		if err := model.ValidateFilter(column, filter); err != nil {
			return model.QueryPage{}, err
		}
	}
	selected, err := t.selectColumns(spec.Columns)
	if err != nil {
		return model.QueryPage{}, err
	}
	start, err := decodeCursor(spec.Cursor)
	if err != nil {
		return model.QueryPage{}, err
	}
	matching := t.fixedMatching(spec)
	total := int64(len(matching))
	limit := int64(max(1, spec.Limit))
	if start >= total {
		start = max(0, total-limit)
	}
	end := min(total, start+limit)
	page := model.QueryPage{
		Columns: selected, AvailableColumns: t.columns, ApproximateRows: t.rowCount(), Source: t.source,
		QueryID: fmt.Sprintf("demo-targets-%x", start), ElapsedMS: 12, Warehouse: "DEMO_WH", CountMode: "exact", SupportsWarehouseFormulas: true,
		StartRow: start + 1, DefaultSearchColumns: t.columnKeys(),
		Rows: make([]map[string]any, 0, end-start), RowIDs: make([]string, 0, end-start),
	}
	for _, entry := range matching[start:end] {
		projected := make(map[string]any, len(selected))
		for _, column := range selected {
			projected[column.Key] = entry.row[column.Key]
		}
		page.Rows = append(page.Rows, projected)
		page.RowIDs = append(page.RowIDs, fmt.Sprint(entry.index+1))
	}
	if end < total {
		page.NextCursor = encodeCursor(end)
	}
	if start > 0 {
		page.PreviousCursor = encodeCursor(max(0, start-limit))
	}
	return page, nil
}

// numberedRow is a small table's row and its place in the table, from 0.
type numberedRow struct {
	index int64
	row   map[string]any
}

// fixedMatching is a small table's rows that the view's search and filters
// keep, in its order.
func (t table) fixedMatching(spec model.QuerySpec) []numberedRow {
	keys := []model.SortKey{}
	if spec.Sort != "" {
		keys = append(keys, model.SortKey{Column: spec.Sort, Direction: spec.Direction})
	}
	keys = append(keys, spec.ThenBy...)
	matching := []numberedRow{}
	for index := int64(0); index < t.rowCount(); index++ {
		row := t.row(index)
		if (spec.Search == "" || rowMatches(row, spec.Search, spec.SearchColumns)) && RowMatchesFilters(row, spec.Filters) {
			matching = append(matching, numberedRow{index, row})
		}
	}
	if len(keys) > 0 {
		sort.SliceStable(matching, func(i, j int) bool {
			for _, key := range keys {
				if order := compareValues(matching[i].row[key.Column], matching[j].row[key.Column]); order != 0 {
					return (order < 0) == (key.Direction != "desc")
				}
			}
			return false
		})
	}
	return matching
}

// isSmallTable says whether a demo source is one of the small tables, which
// the reads written for the generated table (finding, looking up,
// ranking, data edges) do not cover; err is set for a source the demo lacks.
func isSmallTable(source string) (bool, error) {
	t, err := tableIn(source, nil)
	if err != nil {
		return false, err
	}
	return t.fixed != nil, nil
}

// smallTableError is the error to give for isSmallTable's answer.
func smallTableError(err error) error {
	if err != nil {
		return err
	}
	return errSmallTable
}
