package model

import (
	"context"
	"time"
)

// Shared request, response, and provider types.

type Column struct {
	Key        string `json:"key"`
	Label      string `json:"label"`
	Type       string `json:"type"`
	Format     string `json:"format,omitempty"`
	Width      int    `json:"width"`
	Sortable   bool   `json:"sortable"`
	Calculated bool   `json:"calculated,omitempty"`
	// SourceType is the column's type as the warehouse declares it, such as
	// NUMBER(18,2), for a reviewer tracing a field to the table it is read
	// from; Key is its name there. Empty for a calculated column.
	SourceType string `json:"sourceType,omitempty"`
}

type QuerySpec struct {
	Source    string `json:"source"`
	Cursor    string `json:"-"`
	Limit     int    `json:"limit"`
	Sort      string `json:"sort"`
	Direction string `json:"direction"`
	// ThenBy lists further sort keys applied, in order, to rows that tie on
	// Sort. It needs a primary Sort and is limited to MaximumThenBy keys.
	ThenBy []SortKey `json:"thenBy,omitempty"`
	// SortOrders are the custom orders of columns that are sorted by.
	SortOrders []ValueOrder `json:"sortOrders,omitempty"`
	Search     string       `json:"search"`
	// SearchColumns narrows the search to these columns; empty uses the
	// table's default search columns.
	SearchColumns     []string               `json:"searchColumns,omitempty"`
	Filters           []Filter               `json:"filters"`
	Columns           []string               `json:"columns"`
	CalculatedColumns []CalculatedColumnSpec `json:"calculatedColumns,omitempty"`
	// Unique shows each combination of the visible columns once, with the
	// number of rows it stands for in the UniqueRowsColumn column. The search
	// and filters select rows before they are grouped, except filters on that
	// column, which select the combinations.
	Unique bool `json:"unique,omitempty"`
}

// UniqueRowsColumn is the column of a unique-rows view that counts the rows
// each combination stands for.
const UniqueRowsColumn = "GRIDLINE_ROWS"

// SortKey is one further ordering column and its direction ("asc" or "desc").
type SortKey struct {
	Column    string `json:"column"`
	Direction string `json:"direction"`
}

// MaximumThenBy is how many sort keys may follow the primary one.
const MaximumThenBy = 3

type Filter struct {
	Column   string `json:"column"`
	Operator string `json:"operator"`
	Value    string `json:"value"`
	// Values holds the ticked values of an "in_list" filter, each kept whole.
	// An empty entry stands for blank cells. Without it Value is split on commas.
	Values     []string `json:"values,omitempty"`
	ValueTo    string   `json:"valueTo,omitempty"`
	Group      string   `json:"group,omitempty"`
	GroupLogic string   `json:"groupLogic,omitempty"`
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
	SQL                       string           `json:"sql,omitempty"`
	ElapsedMS                 int64            `json:"elapsedMs"`
	Warehouse                 string           `json:"warehouse"`
	CountMode                 string           `json:"countMode,omitempty"`
	SupportsWarehouseFormulas bool             `json:"supportsWarehouseFormulas"`
	// UniqueKey names the columns, verified by the operator as the table's
	// key, whose values together differ on every row: a view that shows
	// them all is already one row per combination. Empty when none is known.
	UniqueKey []string `json:"uniqueKey,omitempty"`
	// UnfixedOrder says nothing settles which row is at which position (no
	// sort, search, filter or known key), so another query over "rows 500 to
	// 900" need not read the rows this page would show there.
	UnfixedOrder bool `json:"unfixedOrder,omitempty"`
	// DefaultSearchColumns are the columns a search reads when the request
	// names none, by key, so the page can say what its search covers.
	DefaultSearchColumns []string `json:"defaultSearchColumns,omitempty"`
	// Restricted are the keys of the columns the table's rules keep out of this
	// view: the restricted ones and the calculated columns built from them.
	Restricted []string `json:"restricted,omitempty"`
}

type DataSource struct {
	Identifier string `json:"identifier"`
	Database   string `json:"database"`
	Schema     string `json:"schema"`
	Table      string `json:"table"`
	Type       string `json:"type,omitempty"`
	// RowCount and LastAltered come from the catalog's own metadata, so they
	// cost nothing to read; they are absent for views and when not reported.
	RowCount    *int64 `json:"rowCount,omitempty"`
	LastAltered string `json:"lastAltered,omitempty"` // RFC 3339
	// MatchedColumns names the columns a search matched when the table itself
	// was found through them rather than through its name.
	MatchedColumns []string `json:"matchedColumns,omitempty"`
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

// Where an exact count came from, for the Query history.
const (
	// CountFromQuery: a query ran for it; QueryID names it.
	CountFromQuery = "query"
	// CountFromEarlier: an earlier count of this session, by QueryID.
	CountFromEarlier = "earlier"
	// CountFromMetadata: the table's metadata, with no query.
	CountFromMetadata = "metadata"
)

// ExactRowCount is a count with where it came from.
type ExactRowCount struct {
	Rows    int64
	QueryID string
	Basis   string
}

// DescribedRowCounter is an ExactRowCounter that can also say where the count
// came from; providers that cannot are listed without it.
type DescribedRowCounter interface {
	DescribedRowCount(context.Context, string) (ExactRowCount, error)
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

type freshCatalogKey struct{}

// WithFreshCatalog asks a catalog to list from the warehouse instead of from
// any list it kept earlier.
func WithFreshCatalog(ctx context.Context) context.Context {
	return context.WithValue(ctx, freshCatalogKey{}, true)
}

// FreshCatalog reports whether the caller asked for an uncached list.
func FreshCatalog(ctx context.Context) bool {
	fresh, _ := ctx.Value(freshCatalogKey{}).(bool)
	return fresh
}

// ColumnCatalog is implemented by providers that can list the column names of
// every table in a database in one call, so a search can find a table by the
// columns it has. The map is keyed by the table's identifier.
type ColumnCatalog interface {
	ColumnNamesIn(context.Context, string) (map[string][]string, error)
}

type SourceCatalog interface {
	Sources(context.Context) ([]DataSource, error)
	SourceColumns(context.Context, string) ([]Column, error)
}
