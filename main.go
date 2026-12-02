package main

import (
	"context"
	"embed"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"math"
	"net"
	"net/http"
	"os"
	"os/signal"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"
)

//go:embed web/*
var webFiles embed.FS

const demoRowCount int64 = 1_248_395_172

type Column struct {
	Key        string `json:"key"`
	Label      string `json:"label"`
	Type       string `json:"type"`
	Format     string `json:"format,omitempty"`
	Width      int    `json:"width"`
	Sortable   bool   `json:"sortable"`
	Calculated bool   `json:"calculated,omitempty"`
}

type QuerySpec struct {
	Source            string                 `json:"source"`
	Cursor            string                 `json:"-"`
	Limit             int                    `json:"limit"`
	Sort              string                 `json:"sort"`
	Direction         string                 `json:"direction"`
	Search            string                 `json:"search"`
	Filters           []Filter               `json:"filters"`
	Columns           []string               `json:"columns"`
	CalculatedColumns []CalculatedColumnSpec `json:"calculatedColumns,omitempty"`
}

type Filter struct {
	Column     string `json:"column"`
	Operator   string `json:"operator"`
	Value      string `json:"value"`
	ValueTo    string `json:"valueTo,omitempty"`
	Group      string `json:"group,omitempty"`
	GroupLogic string `json:"groupLogic,omitempty"`
}

type QueryPage struct {
	Columns                   []Column         `json:"columns"`
	AvailableColumns          []Column         `json:"availableColumns"`
	Rows                      []map[string]any `json:"rows"`
	RowIDs                    []string         `json:"rowIds"`
	Source                    DataSource       `json:"source"`
	NextCursor                string           `json:"nextCursor,omitempty"`
	PreviousCursor            string           `json:"previousCursor,omitempty"`
	CurrentCursor             string           `json:"currentCursor,omitempty"`
	StartRow                  int64            `json:"startRow,omitempty"`
	ApproximateRows           int64            `json:"approximateRows"`
	QueryID                   string           `json:"queryId"`
	ElapsedMS                 int64            `json:"elapsedMs"`
	Warehouse                 string           `json:"warehouse"`
	CountMode                 string           `json:"countMode,omitempty"`
	SupportsWarehouseFormulas bool             `json:"supportsWarehouseFormulas"`
}

type DataSource struct {
	Identifier string `json:"identifier"`
	Database   string `json:"database"`
	Schema     string `json:"schema"`
	Table      string `json:"table"`
	Type       string `json:"type,omitempty"`
}

type TableProvider interface {
	Query(context.Context, QuerySpec) (QueryPage, error)
}

type RowPageProvider interface {
	QueryAt(context.Context, QuerySpec, int64) (QueryPage, error)
}

type ExactRowCounter interface {
	ExactRowCount(context.Context, string) (int64, error)
}

type ExactCountStatus struct {
	State        string     `json:"state"`
	Rows         *int64     `json:"rows,omitempty"`
	StartedAt    *time.Time `json:"startedAt,omitempty"`
	CompletedAt  *time.Time `json:"completedAt,omitempty"`
	ExpiresAt    *time.Time `json:"expiresAt,omitempty"`
	RetryAfterMS int        `json:"retryAfterMs,omitempty"`
	Message      string     `json:"message,omitempty"`
}

type AsyncExactRowCounter interface {
	RequestExactRowCount(context.Context, string) (ExactCountStatus, error)
	ExactRowCountStatus(context.Context, string) (ExactCountStatus, error)
}

// DatabaseCatalog is implemented by providers that can browse several
// databases rather than a single configured one.
type DatabaseCatalog interface {
	Databases(context.Context) ([]string, error)
	SourcesIn(context.Context, string) ([]DataSource, error)
}

type SourceCatalog interface {
	Sources(context.Context) ([]DataSource, error)
	SourceColumns(context.Context, string) ([]Column, error)
}

type DemoProvider struct{}

var columns = []Column{
	{Key: "order_id", Label: "Order ID", Type: "text", Width: 144, Sortable: true},
	{Key: "business_date", Label: "Business date", Type: "date", Width: 142, Sortable: true},
	{Key: "region", Label: "Region", Type: "text", Width: 122, Sortable: true},
	{Key: "restaurant", Label: "Restaurant", Type: "text", Width: 150, Sortable: true},
	{Key: "net_sales", Label: "Net sales", Type: "currency", Width: 130, Sortable: true},
	{Key: "transactions", Label: "Transactions", Type: "number", Width: 126, Sortable: true},
	{Key: "labor_pct", Label: "Labor %", Type: "percent", Width: 112, Sortable: true},
	{Key: "status", Label: "Status", Type: "status", Width: 110, Sortable: true},
}

func (DemoProvider) Query(_ context.Context, spec QuerySpec) (QueryPage, error) {
	if spec.Source != "" && spec.Source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return QueryPage{}, errors.New("unknown demo source")
	}
	if spec.Sort == "" {
		spec.Sort = "order_id"
	}
	if !validDemoColumn(spec.Sort) {
		return QueryPage{}, errors.New("unknown sort column")
	}
	for _, filter := range spec.Filters {
		column, ok := demoColumn(filter.Column)
		if !ok {
			return QueryPage{}, fmt.Errorf("unknown filter column %q", filter.Column)
		}
		if err := validateFilter(column, filter); err != nil {
			return QueryPage{}, err
		}
	}
	selectedColumns, err := selectDemoColumns(spec.Columns)
	if err != nil {
		return QueryPage{}, err
	}
	start, err := decodeCursor(spec.Cursor)
	if err != nil {
		return QueryPage{}, err
	}
	if start >= demoRowCount {
		start = max(0, demoRowCount-int64(spec.Limit))
	}

	rows := make([]map[string]any, 0, spec.Limit)
	scan := start
	for scan < demoRowCount && len(rows) < spec.Limit {
		row := demoRow(scan)
		scan++
		if (spec.Search == "" || rowMatches(row, spec.Search)) && rowMatchesFilters(row, spec.Filters) {
			rows = append(rows, row)
		}
	}

	if spec.Sort != "order_id" || spec.Direction == "desc" {
		sort.SliceStable(rows, func(i, j int) bool {
			left, right := fmt.Sprint(rows[i][spec.Sort]), fmt.Sprint(rows[j][spec.Sort])
			if spec.Direction == "desc" {
				return left > right
			}
			return left < right
		})
	}
	projectedRows := make([]map[string]any, len(rows))
	rowIDs := make([]string, len(rows))
	for rowIndex, row := range rows {
		projected := make(map[string]any, len(selectedColumns))
		for _, column := range selectedColumns {
			projected[column.Key] = row[column.Key]
		}
		projectedRows[rowIndex] = projected
		rowIDs[rowIndex] = fmt.Sprint(row["order_id"])
	}

	next := scan
	page := QueryPage{
		Columns: selectedColumns, AvailableColumns: columns, Rows: projectedRows, RowIDs: rowIDs, ApproximateRows: demoRowCount,
		Source:  DataSource{Identifier: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Database: "DEMO", Schema: "PUBLIC", Table: "RESTAURANT_PERFORMANCE", Type: "TABLE"},
		QueryID: fmt.Sprintf("demo-%x", start+int64(spec.Limit)), ElapsedMS: 42,
		Warehouse: "DEMO_WH", CountMode: "exact",
	}
	if next < demoRowCount {
		page.NextCursor = encodeCursor(next)
	}
	if start > 0 {
		page.PreviousCursor = encodeCursor(previousPageStart(start, spec.Limit, spec.Search, spec.Filters))
	}
	return page, nil
}

func (provider DemoProvider) QueryAt(ctx context.Context, spec QuerySpec, offset int64) (QueryPage, error) {
	if offset >= demoRowCount {
		offset = max(int64(0), demoRowCount-int64(spec.Limit))
	}
	spec.Cursor = encodeCursor(offset)
	page, err := provider.Query(ctx, spec)
	if err != nil {
		return QueryPage{}, err
	}
	page.CurrentCursor = spec.Cursor
	page.StartRow = offset + 1
	return page, nil
}

func selectDemoColumns(requested []string) ([]Column, error) {
	if len(requested) == 0 {
		return columns, nil
	}
	selected := make([]Column, 0, len(requested))
	seen := make(map[string]bool, len(requested))
	for _, key := range requested {
		if strings.HasPrefix(key, "__calculated__") {
			continue
		}
		column, ok := demoColumn(key)
		if !ok {
			return nil, fmt.Errorf("unknown projected column %q", key)
		}
		if !seen[key] {
			selected = append(selected, column)
			seen[key] = true
		}
	}
	if len(selected) == 0 {
		return nil, errors.New("at least one column must be visible")
	}
	return selected, nil
}

func (DemoProvider) ExactRowCount(context.Context, string) (int64, error) {
	return demoRowCount, nil
}

func (DemoProvider) Sources(context.Context) ([]DataSource, error) {
	return []DataSource{{Identifier: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Database: "DEMO", Schema: "PUBLIC", Table: "RESTAURANT_PERFORMANCE", Type: "TABLE"}}, nil
}

func (DemoProvider) SourceColumns(_ context.Context, source string) ([]Column, error) {
	if source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return nil, errors.New("unknown demo source")
	}
	return columns, nil
}

func previousPageStart(start int64, limit int, search string, filters []Filter) int64 {
	if search == "" && len(filters) == 0 {
		return max(0, start-int64(limit))
	}
	matches := 0
	for index := start - 1; index >= 0; index-- {
		row := demoRow(index)
		if (search == "" || rowMatches(row, search)) && rowMatchesFilters(row, filters) {
			matches++
			if matches == limit {
				return index
			}
		}
	}
	return 0
}

func rowMatchesFilters(row map[string]any, filters []Filter) bool {
	type groupResult struct {
		logic   string
		matched bool
		seen    bool
	}
	groups := make(map[string]groupResult)
	order := make([]string, 0)
	for _, filter := range filters {
		group := normalizedFilterGroup(filter)
		current, found := groups[group]
		if !found {
			current = groupResult{logic: normalizedFilterGroupLogic(filter), matched: normalizedFilterGroupLogic(filter) == "and"}
			order = append(order, group)
		}
		value, ok := row[filter.Column]
		matched := ok && matchesDemoFilter(value, filter)
		if current.logic == "or" {
			current.matched = current.matched || matched
		} else {
			current.matched = current.matched && matched
		}
		current.seen = true
		groups[group] = current
	}
	for _, group := range order {
		if result := groups[group]; result.seen && !result.matched {
			return false
		}
	}
	return true
}

func matchesDemoFilter(value any, filter Filter) bool {
	if filter.Operator == "is_blank" {
		return value == nil || strings.TrimSpace(fmt.Sprint(value)) == ""
	}
	if filter.Operator == "is_not_blank" {
		return value != nil && strings.TrimSpace(fmt.Sprint(value)) != ""
	}
	left := fmt.Sprint(value)
	switch filter.Operator {
	case "contains":
		return strings.Contains(strings.ToLower(left), strings.ToLower(filter.Value))
	case "not_contains":
		return !strings.Contains(strings.ToLower(left), strings.ToLower(filter.Value))
	case "starts_with":
		return strings.HasPrefix(strings.ToLower(left), strings.ToLower(filter.Value))
	case "ends_with":
		return strings.HasSuffix(strings.ToLower(left), strings.ToLower(filter.Value))
	case "equals":
		return strings.EqualFold(left, filter.Value)
	case "not_equals":
		return !strings.EqualFold(left, filter.Value)
	case "in_list":
		for _, candidate := range splitFilterList(filter.Value) {
			if strings.EqualFold(left, candidate) {
				return true
			}
		}
		return false
	case "greater_than", "after":
		return compareFilterValues(value, filter.Value) > 0
	case "greater_than_or_equal", "on_or_after":
		return compareFilterValues(value, filter.Value) >= 0
	case "less_than", "before":
		return compareFilterValues(value, filter.Value) < 0
	case "less_than_or_equal", "on_or_before":
		return compareFilterValues(value, filter.Value) <= 0
	case "between":
		return compareFilterValues(value, filter.Value) >= 0 && compareFilterValues(value, filter.ValueTo) <= 0
	case "not_between":
		return compareFilterValues(value, filter.Value) < 0 || compareFilterValues(value, filter.ValueTo) > 0
	case "today", "this_week", "last_n_days":
		date, err := time.Parse("2006-01-02", left)
		if err != nil {
			return false
		}
		now := time.Now()
		today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
		date = time.Date(date.Year(), date.Month(), date.Day(), 0, 0, 0, 0, now.Location())
		if filter.Operator == "today" {
			return date.Equal(today)
		}
		if filter.Operator == "this_week" {
			weekday := (int(today.Weekday()) + 6) % 7
			start := today.AddDate(0, 0, -weekday)
			return !date.Before(start) && date.Before(start.AddDate(0, 0, 7))
		}
		days, _ := strconv.Atoi(filter.Value)
		return !date.Before(today.AddDate(0, 0, -days)) && !date.After(today)
	default:
		return false
	}
}

func compareFilterValues(value any, target string) int {
	leftNumber, leftErr := strconv.ParseFloat(fmt.Sprint(value), 64)
	rightNumber, rightErr := strconv.ParseFloat(target, 64)
	if leftErr == nil && rightErr == nil {
		switch {
		case leftNumber < rightNumber:
			return -1
		case leftNumber > rightNumber:
			return 1
		default:
			return 0
		}
	}
	return strings.Compare(fmt.Sprint(value), target)
}

func demoRow(index int64) map[string]any {
	regions := []string{"Central", "Midwest", "Northeast", "Southeast", "Southwest", "West"}
	statuses := []string{"On plan", "Watch", "Strong"}
	date := time.Date(2026, time.October, 27, 0, 0, 0, 0, time.UTC).AddDate(0, 0, -int(index%365))
	sales := 18500 + float64((index*7919)%220000)/10
	transactions := 820 + (index*97)%2400
	labor := 0.205 + float64((index*31)%118)/1000
	return map[string]any{
		"order_id":      fmt.Sprintf("ORD-%010d", index+1),
		"business_date": date.Format("2006-01-02"),
		"region":        regions[index%int64(len(regions))],
		"restaurant":    fmt.Sprintf("R%04d", 1001+(index*37)%9300),
		"net_sales":     math.Round(sales*100) / 100,
		"transactions":  transactions,
		"labor_pct":     math.Round(labor*1000) / 1000,
		"status":        statuses[index%int64(len(statuses))],
	}
}

func rowMatches(row map[string]any, search string) bool {
	needle := strings.ToLower(strings.TrimSpace(search))
	for _, value := range row {
		if strings.Contains(strings.ToLower(fmt.Sprint(value)), needle) {
			return true
		}
	}
	return false
}

func encodeCursor(offset int64) string {
	return base64.RawURLEncoding.EncodeToString([]byte(strconv.FormatInt(offset, 10)))
}

func decodeCursor(cursor string) (int64, error) {
	if cursor == "" {
		return 0, nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return 0, errors.New("invalid cursor")
	}
	offset, err := strconv.ParseInt(string(raw), 10, 64)
	if err != nil || offset < 0 {
		return 0, errors.New("invalid cursor")
	}
	return offset, nil
}

type application struct {
	provider    TableProvider
	connections *connectionManager
	logger      *slog.Logger
	sessions    *querySessionStore
	aggregates  *aggregateResultCache
}

// currentProvider returns the active data provider. When a connection manager
// is present it owns the provider so the browser can switch accounts at runtime.
func (app application) currentProvider() TableProvider {
	if app.connections != nil {
		return app.connections.Provider()
	}
	return app.provider
}

func (app application) routes() http.Handler {
	if app.sessions == nil {
		app.sessions = newQuerySessionStore()
	}
	if app.connections != nil {
		sessions, aggregates := app.sessions, app.aggregates
		app.connections.setOnChange(func() {
			sessions.reset()
			if aggregates != nil {
				aggregates.reset()
			}
		})
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})
	mux.HandleFunc("GET /api/v1/query", app.handleQuery)
	mux.HandleFunc("POST /api/v1/query-sessions", app.handleCreateQuerySession)
	mux.HandleFunc("/api/v1/query-sessions/", app.handleQuerySession)
	mux.HandleFunc("GET /api/v1/count", app.handleCount)
	mux.HandleFunc("GET /api/v1/counts", app.handleCountStatus)
	mux.HandleFunc("POST /api/v1/counts", app.handleCountRequest)
	mux.HandleFunc("GET /api/v1/sources", app.handleSources)
	mux.HandleFunc("GET /api/v1/databases", app.handleDatabases)
	mux.HandleFunc("GET /api/v1/source-columns", app.handleSourceColumns)
	mux.HandleFunc("POST /api/v1/aggregate", app.handleAggregate)
	mux.HandleFunc("POST /api/v1/pivot", app.handlePivot)
	mux.HandleFunc("POST /api/v1/distinct-values", app.handleDistinctValues)
	mux.HandleFunc("/api/v1/connection", app.handleConnection)
	mux.HandleFunc("/api/v1/connection/profiles/", app.handleConnectionProfile)
	content, err := fs.Sub(webFiles, "web")
	if err != nil {
		panic(err)
	}
	mux.Handle("/", http.FileServer(http.FS(content)))
	return app.withMiddleware(mux)
}

func (app application) handleCount(w http.ResponseWriter, r *http.Request) {
	counter, ok := app.currentProvider().(ExactRowCounter)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "exact row count is not enabled"})
		return
	}
	started := time.Now()
	count, err := counter.ExactRowCount(r.Context(), r.URL.Query().Get("source"))
	if err != nil {
		app.writeProviderError(w, "count rows", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"rows": count, "exact": true, "elapsedMs": time.Since(started).Milliseconds()})
}

func (app application) handleCountStatus(w http.ResponseWriter, r *http.Request) {
	counter, ok := app.currentProvider().(AsyncExactRowCounter)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "background exact row counts are not enabled"})
		return
	}
	status, err := counter.ExactRowCountStatus(r.Context(), r.URL.Query().Get("source"))
	if err != nil {
		app.writeProviderError(w, "read row count status", err)
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (app application) handleCountRequest(w http.ResponseWriter, r *http.Request) {
	counter, ok := app.currentProvider().(AsyncExactRowCounter)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "background exact row counts are not enabled"})
		return
	}
	status, err := counter.RequestExactRowCount(r.Context(), r.URL.Query().Get("source"))
	if err != nil {
		app.writeProviderError(w, "request row count", err)
		return
	}
	responseStatus := http.StatusOK
	if status.State == exactCountQueued || status.State == exactCountRunning {
		responseStatus = http.StatusAccepted
	}
	writeJSON(w, responseStatus, status)
}

func (app application) handleSources(w http.ResponseWriter, r *http.Request) {
	catalog, ok := app.currentProvider().(SourceCatalog)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "source selection is not enabled"})
		return
	}
	var sources []DataSource
	var err error
	if database := r.URL.Query().Get("database"); database != "" {
		browser, ok := app.currentProvider().(DatabaseCatalog)
		if !ok {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "database selection is not enabled"})
			return
		}
		sources, err = browser.SourcesIn(r.Context(), database)
	} else {
		sources, err = catalog.Sources(r.Context())
	}
	if err != nil {
		app.writeProviderError(w, "list sources", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"sources": sources})
}

func (app application) handleDatabases(w http.ResponseWriter, r *http.Request) {
	browser, ok := app.currentProvider().(DatabaseCatalog)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "database selection is not enabled"})
		return
	}
	databases, err := browser.Databases(r.Context())
	if err != nil {
		app.writeProviderError(w, "list databases", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"databases": databases})
}

func (app application) handleSourceColumns(w http.ResponseWriter, r *http.Request) {
	catalog, ok := app.currentProvider().(SourceCatalog)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "source selection is not enabled"})
		return
	}
	columns, err := catalog.SourceColumns(r.Context(), r.URL.Query().Get("source"))
	if err != nil {
		app.writeProviderError(w, "discover columns", err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"columns": columns})
}

func (app application) handleQuery(w http.ResponseWriter, r *http.Request) {
	limit := 100
	if requested := r.URL.Query().Get("limit"); requested != "" {
		parsed, err := strconv.Atoi(requested)
		if err != nil || parsed < 25 || parsed > 500 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "limit must be between 25 and 500"})
			return
		}
		limit = parsed
	}
	sortKey := r.URL.Query().Get("sort")
	direction := r.URL.Query().Get("direction")
	if direction == "" {
		direction = "asc"
	}
	if direction != "asc" && direction != "desc" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "direction must be asc or desc"})
		return
	}

	filters, err := parseFilters(r.URL.Query().Get("filters"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	requestedColumns, err := parseRequestedColumns(r.URL.Query().Get("columns"))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}

	page, err := app.currentProvider().Query(r.Context(), QuerySpec{
		Source: r.URL.Query().Get("source"), Cursor: r.URL.Query().Get("cursor"), Limit: limit, Sort: sortKey,
		Direction: direction, Search: r.URL.Query().Get("search"), Filters: filters, Columns: requestedColumns,
	})
	if err != nil {
		app.writeProviderError(w, "query data", err)
		return
	}
	writeJSON(w, http.StatusOK, page)
}

func (app application) writeProviderError(w http.ResponseWriter, operation string, err error) {
	message := err.Error()
	status := http.StatusBadRequest
	app.logger.Error("provider request failed", "operation", operation, "error", err)
	if strings.Contains(strings.ToLower(message), "snowflake") {
		message = "Snowflake request failed; check the server logs for details"
		status = http.StatusBadGateway
	}
	writeJSON(w, status, map[string]string{"error": message})
}

func parseRequestedColumns(raw string) ([]string, error) {
	if raw == "" {
		return nil, nil
	}
	if len(raw) > 16*1024 {
		return nil, errors.New("column projection is too large")
	}
	var requested []string
	if err := json.Unmarshal([]byte(raw), &requested); err != nil {
		return nil, errors.New("columns must be a JSON array")
	}
	if len(requested) == 0 {
		return nil, errors.New("at least one column must be visible")
	}
	if len(requested) > 500 {
		return nil, errors.New("a maximum of 500 projected columns is supported")
	}
	for _, key := range requested {
		if strings.TrimSpace(key) == "" {
			return nil, errors.New("projected column names cannot be empty")
		}
	}
	return requested, nil
}

func parseFilters(raw string) ([]Filter, error) {
	if raw == "" {
		return nil, nil
	}
	if len(raw) > 16*1024 {
		return nil, errors.New("filters are too large")
	}
	var filters []Filter
	if err := json.Unmarshal([]byte(raw), &filters); err != nil {
		return nil, errors.New("filters must be valid JSON")
	}
	if len(filters) > 24 {
		return nil, errors.New("a maximum of 24 filters is supported")
	}
	groupLogics := make(map[string]string)
	for index, filter := range filters {
		if strings.TrimSpace(filter.Column) == "" || strings.TrimSpace(filter.Operator) == "" || (filterRequiresValue(filter.Operator) && strings.TrimSpace(filter.Value) == "") {
			return nil, errors.New("each filter requires a column, operator, and value")
		}
		if filterUsesRange(filter.Operator) && strings.TrimSpace(filter.ValueTo) == "" {
			return nil, errors.New("between filters require two values")
		}
		filter.Group = normalizedFilterGroup(filter)
		filter.GroupLogic = normalizedFilterGroupLogic(filter)
		if filter.GroupLogic != "and" && filter.GroupLogic != "or" {
			return nil, errors.New("filter group logic must be and or or")
		}
		if prior, found := groupLogics[filter.Group]; found && prior != filter.GroupLogic {
			return nil, fmt.Errorf("filters in group %q must use the same logic", filter.Group)
		}
		groupLogics[filter.Group] = filter.GroupLogic
		filters[index] = filter
	}
	return filters, nil
}

func filterRequiresValue(operator string) bool {
	switch operator {
	case "is_blank", "is_not_blank", "today", "this_week":
		return false
	default:
		return true
	}
}

func filterUsesRange(operator string) bool {
	return operator == "between" || operator == "not_between"
}

func normalizedFilterGroup(filter Filter) string {
	group := strings.TrimSpace(filter.Group)
	if group == "" {
		return "group-1"
	}
	return group
}

func normalizedFilterGroupLogic(filter Filter) string {
	logic := strings.ToLower(strings.TrimSpace(filter.GroupLogic))
	if logic == "" {
		return "and"
	}
	return logic
}

func splitFilterList(value string) []string {
	parts := strings.Split(value, ",")
	result := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			result = append(result, trimmed)
		}
	}
	return result
}

func validDemoColumn(key string) bool {
	_, ok := demoColumn(key)
	return ok
}

func demoColumn(key string) (Column, bool) {
	for _, column := range columns {
		if column.Key == key {
			return column, true
		}
	}
	return Column{}, false
}

func validateFilter(column Column, filter Filter) error {
	allowed := map[string]map[string]bool{
		"text":     {"equals": true, "not_equals": true, "contains": true, "not_contains": true, "starts_with": true, "ends_with": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"status":   {"equals": true, "not_equals": true, "contains": true, "not_contains": true, "starts_with": true, "ends_with": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"number":   {"equals": true, "not_equals": true, "greater_than": true, "greater_than_or_equal": true, "less_than": true, "less_than_or_equal": true, "between": true, "not_between": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"currency": {"equals": true, "not_equals": true, "greater_than": true, "greater_than_or_equal": true, "less_than": true, "less_than_or_equal": true, "between": true, "not_between": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"percent":  {"equals": true, "not_equals": true, "greater_than": true, "greater_than_or_equal": true, "less_than": true, "less_than_or_equal": true, "between": true, "not_between": true, "in_list": true, "is_blank": true, "is_not_blank": true},
		"date":     {"equals": true, "not_equals": true, "after": true, "on_or_after": true, "before": true, "on_or_before": true, "between": true, "not_between": true, "today": true, "this_week": true, "last_n_days": true, "is_blank": true, "is_not_blank": true},
	}
	if !allowed[column.Type][filter.Operator] {
		return fmt.Errorf("operator %q is not valid for column %q", filter.Operator, column.Key)
	}
	if !filterRequiresValue(filter.Operator) {
		return nil
	}
	if filter.Operator == "in_list" {
		values := splitFilterList(filter.Value)
		if len(values) < 1 || len(values) > 50 {
			return errors.New("in-list filters require between 1 and 50 comma-separated values")
		}
	}
	if filter.Operator == "last_n_days" {
		days, err := strconv.Atoi(filter.Value)
		if err != nil || days < 1 || days > 3650 {
			return errors.New("last N days must be between 1 and 3650")
		}
		return nil
	}
	if column.Type == "number" || column.Type == "currency" || column.Type == "percent" {
		values := []string{filter.Value}
		if filter.Operator == "in_list" {
			values = splitFilterList(filter.Value)
		}
		for _, value := range values {
			if _, err := strconv.ParseFloat(value, 64); err != nil {
				return fmt.Errorf("filter value for %q must be numeric", column.Key)
			}
		}
		if filterUsesRange(filter.Operator) {
			if _, err := strconv.ParseFloat(filter.ValueTo, 64); err != nil {
				return fmt.Errorf("second filter value for %q must be numeric", column.Key)
			}
		}
	}
	if column.Type == "date" {
		if _, err := time.Parse("2006-01-02", filter.Value); err != nil {
			return fmt.Errorf("filter value for %q must use YYYY-MM-DD", column.Key)
		}
		if filterUsesRange(filter.Operator) {
			if _, err := time.Parse("2006-01-02", filter.ValueTo); err != nil {
				return fmt.Errorf("second filter value for %q must use YYYY-MM-DD", column.Key)
			}
		}
	}
	return nil
}

func (app application) withMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		started := time.Now()
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("X-Frame-Options", "DENY")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'")
		next.ServeHTTP(w, r)
		app.logger.Info("request", "method", r.Method, "path", r.URL.Path, "duration", time.Since(started))
	})
}

func writeJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

// gridlineRuntime is everything a front end (the local web server or the
// desktop window) needs to serve the application.
type gridlineRuntime struct {
	handler http.Handler
	manager *connectionManager
	logger  *slog.Logger
	mode    string
	managed bool
}

// desktopRunner is set by desktop.go in builds made with the desktop tag. It
// shows the application in a native window instead of listening on a port.
var desktopRunner func(gridlineRuntime) error

func newRuntime(logger *slog.Logger) (gridlineRuntime, error) {
	provider, mode, err := providerFromEnvironment()
	if err != nil {
		return gridlineRuntime{}, err
	}
	if configurable, ok := provider.(interface{ SetLogger(*slog.Logger) }); ok {
		configurable.SetLogger(logger)
	}
	// Environment-configured Snowflake deployments (for example Snowpark
	// Container Services) are managed: their connection is fixed. Everything
	// else is local-first and lets the browser connect to any Snowflake account.
	managed := mode == "snowflake"
	info := connectionInfo{State: "demo", Managed: managed}
	if managed {
		info.State = "connected"
	}
	var profiles *profileStore
	if !managed {
		profiles = openProfileStore(logger)
	}
	manager := newConnectionManager(provider, info, profiles)
	app := application{connections: manager, logger: logger, aggregates: newAggregateResultCache()}
	return gridlineRuntime{handler: app.routes(), manager: manager, logger: logger, mode: mode, managed: managed}, nil
}

func main() {
	if handleVersionFlag(os.Args[1:]) {
		return
	}
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	runtime, err := newRuntime(logger)
	if err != nil {
		logger.Error("data provider configuration failed", "error", err)
		os.Exit(1)
	}
	if desktopRunner != nil {
		if err := desktopRunner(runtime); err != nil {
			logger.Error("desktop window failed", "error", err)
			os.Exit(1)
		}
		closeProvider(runtime.manager.Provider())
		return
	}
	manager, mode, managed := runtime.manager, runtime.mode, runtime.managed

	address := listenAddress(managed)
	handler := runtime.handler
	if isLoopbackListen(address) {
		handler = localGuard(strings.Split(os.Getenv("GRIDLINE_ALLOWED_HOSTS"), ","), handler)
	}
	server := &http.Server{
		Addr:              address,
		Handler:           handler,
		ReadTimeout:       30 * time.Second,
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      6 * time.Minute,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}
	listener, err := net.Listen("tcp", address)
	if err != nil {
		logger.Error("could not listen", "address", address, "error", err)
		os.Exit(1)
	}
	logger.Info("Gridline starting", "version", version, "address", address, "data_mode", mode, "managed", managed)
	serverErrors := make(chan error, 1)
	go func() {
		serverErrors <- server.Serve(listener)
	}()
	if !managed && isLoopbackListen(address) && envOr("GRIDLINE_OPEN_BROWSER", "true") != "false" {
		openBrowser("http://" + browserHost(listener.Addr()))
	}

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	select {
	case err := <-serverErrors:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("server stopped", "error", err)
			os.Exit(1)
		}
	case received := <-stop:
		logger.Info("shutdown requested", "signal", received.String())
		shutdownContext, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := server.Shutdown(shutdownContext); err != nil {
			logger.Error("graceful shutdown failed", "error", err)
		}
	}
	closeProvider(manager.Provider())
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
