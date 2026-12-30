package snowflake

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"
	"github.com/willyg42/gridline/internal/model"
)

// snowflakeQueryTimeout bounds each warehouse query for a page, a count of
// matching rows, a pivot or a column statistic. A large sort on a small
// warehouse can need longer, so GRIDLINE_QUERY_TIMEOUT_SECONDS raises it.
var snowflakeQueryTimeout = queryTimeoutFrom(os.Getenv("GRIDLINE_QUERY_TIMEOUT_SECONDS"))

const (
	defaultQueryTimeout = 60 * time.Second
	minimumQueryTimeout = 10 * time.Second
	maximumQueryTimeout = 30 * time.Minute
)

// queryTimeoutFrom reads a number of seconds. A missing, unreadable or
// out-of-range value (under 10 seconds or over 30 minutes) means the default.
func queryTimeoutFrom(value string) time.Duration {
	seconds, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil {
		return defaultQueryTimeout
	}
	timeout := time.Duration(seconds) * time.Second
	if timeout < minimumQueryTimeout || timeout > maximumQueryTimeout {
		return defaultQueryTimeout
	}
	return timeout
}

const snowflakeCountTimeout = 5 * time.Minute

// snowflakeStatementTimeout is the longest Snowflake itself lets any one
// Gridline statement run, as a backstop on warehouse spend: the warehouse
// stops the statement even if Gridline has gone away and could not cancel
// it. Snowflake keeps the lower of this and a warehouse's own limit, so it
// only ever tightens one. GRIDLINE_STATEMENT_TIMEOUT_SECONDS sets it; left
// unset it is an hour, or longer if GRIDLINE_EXPORT_MAX_MINUTES lets an
// export run longer, so the backstop never cuts short a run Gridline allows.
var snowflakeStatementTimeout = defaultedStatementTimeout(os.Getenv("GRIDLINE_STATEMENT_TIMEOUT_SECONDS"), os.Getenv("GRIDLINE_EXPORT_MAX_MINUTES"))

func defaultedStatementTimeout(statement, exportMinutes string) time.Duration {
	if strings.TrimSpace(statement) != "" {
		return statementTimeoutFrom(statement)
	}
	timeout := defaultStatementTimeout
	if minutes, err := strconv.Atoi(strings.TrimSpace(exportMinutes)); err == nil && minutes > 0 {
		timeout = max(timeout, min(time.Duration(minutes)*time.Minute+time.Minute, maximumStatementTimeout))
	}
	return timeout
}

const (
	defaultStatementTimeout = time.Hour
	minimumStatementTimeout = time.Minute
	maximumStatementTimeout = 48 * time.Hour
)

// statementTimeoutFrom reads a number of seconds. A missing, unreadable or
// out-of-range value (under 60 seconds or over 48 hours) means an hour.
func statementTimeoutFrom(value string) time.Duration {
	seconds, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil {
		return defaultStatementTimeout
	}
	timeout := time.Duration(seconds) * time.Second
	if timeout < minimumStatementTimeout || timeout > maximumStatementTimeout {
		return defaultStatementTimeout
	}
	return timeout
}

// gridlineQueryTag marks every statement Gridline runs, so an administrator
// can find its queries and their cost in the account's query history.
const gridlineQueryTag = "gridline"

// warehouseSessionParameters are set on every Gridline connection.
func warehouseSessionParameters() map[string]*string {
	timeout := strconv.Itoa(int(snowflakeStatementTimeout / time.Second))
	tag := gridlineQueryTag
	return map[string]*string{"STATEMENT_TIMEOUT_IN_SECONDS": &timeout, "QUERY_TAG": &tag}
}

var snowflakeIdentifierPart = `(?:[A-Za-z_][A-Za-z0-9_$]*|"(?:[^"]|"")+")`

var qualifiedIdentifier = regexp.MustCompile(`^` + snowflakeIdentifierPart + `(\.` + snowflakeIdentifierPart + `){0,2}$`)

type Provider struct {
	db               *sql.DB
	source           string
	sourceMetadata   model.DataSource
	approximateRows  int64
	warehouse        string
	columns          []snowflakeColumn
	cursorColumns    []snowflakeColumn
	searchColumns    []snowflakeColumn
	countMode        string
	countMu          sync.Mutex
	exactCount       *int64
	exactCountQuery  string
	countCoordinator *exactCountCoordinator
	// personCounts is set when the provider belongs to one person of a hosted
	// caller's-rights deployment and the count coordinator is shared.
	personCounts    *personCounts
	database        string
	schema          string
	cursorConfig    string
	searchConfig    string
	sourcesMu       sync.Mutex
	scopedProviders map[string]*Provider
	// asOfProviders are this source read at a pinned time, by time.
	asOfProviders map[string]*Provider
	// asOf is set on a provider that reads at a pinned time.
	asOf           time.Time
	catalogs       map[string]cachedCatalog
	columnsMu      sync.Mutex
	columnCatalogs map[string]cachedColumnNames
	infoCache      sourceInfoCache
	// queries runs staged-export statements in the background; nil uses the
	// driver (tests replace it).
	queries backgroundQueries
	// saved holds the sorted results kept for query sessions (saved_results.go).
	saved savedResults
	// lookupInfoFor replaces the warehouse check of a lookup table (tests).
	lookupInfoFor func(source string, keyColumns []string, returnColumn string) (lookupInfo, error)
	// runSaved runs a saved-result query and returns its query id; nil uses
	// the driver (tests replace it, since the scripted database has no query ids).
	runSaved func(ctx context.Context, query string, args []any) (string, error)
	// grouped is set on a provider that reads unique rows (unique_rows.go): its
	// source is a grouping query, whose values sourceArgs binds ahead of every
	// other value after the select list.
	grouped    bool
	sourceArgs []any
	// identity is who the warehouse says this connection runs as (identity.go).
	identity  warehouseIdentityCache
	available []model.Column // the grouped table's columns, as its pages list them
	// wholeColumns are the whole-column calls this provider's source works out
	// (whole_columns.go), by the call's key, naming the column of each.
	wholeColumns map[string]string
	// rules are the table rules reads keep to (table_rules.go). ruled are the
	// views of this table without its restricted columns, and withholding
	// is set on such a view.
	rules       ruleRef
	ruled       map[string]*Provider
	withholding model.Withholding
}

type snowflakeColumn struct {
	name         string
	databaseType string
	ui           model.Column
}

func (provider *Provider) ExactRowCount(parent context.Context, source string) (int64, error) {
	count, err := provider.DescribedRowCount(parent, source)
	return count.Rows, err
}

// DescribedRowCount is the exact count with the query that counted it, or
// that it was counted earlier in this session by that query.
func (provider *Provider) DescribedRowCount(parent context.Context, source string) (model.ExactRowCount, error) {
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return model.ExactRowCount{}, err
	}
	return scoped.exactRowCount(parent)
}

func (provider *Provider) RequestExactRowCount(parent context.Context, source string) (model.ExactCountStatus, error) {
	if provider.countMode != "async" || provider.countCoordinator == nil {
		return model.ExactCountStatus{}, errors.New("background exact row count is disabled; set SNOWFLAKE_COUNT_MODE=async")
	}
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return model.ExactCountStatus{}, err
	}
	if !scoped.asOf.IsZero() {
		return scoped.pinnedCount(parent)
	}
	if provider.personCounts != nil {
		return provider.countCoordinator.requestWith(parent, provider.personCounts.key(scoped.source), provider.personCounts.prepare(scoped))
	}
	return provider.countCoordinator.Request(parent, scoped.source)
}

func (provider *Provider) ExactRowCountStatus(parent context.Context, source string) (model.ExactCountStatus, error) {
	if provider.countMode != "async" || provider.countCoordinator == nil {
		return model.ExactCountStatus{}, errors.New("background exact row count is disabled; set SNOWFLAKE_COUNT_MODE=async")
	}
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return model.ExactCountStatus{}, err
	}
	if !scoped.asOf.IsZero() {
		return scoped.pinnedCount(parent)
	}
	if provider.personCounts != nil {
		return provider.countCoordinator.Status(parent, provider.personCounts.key(scoped.source))
	}
	return provider.countCoordinator.Status(parent, scoped.source)
}

func (provider *Provider) SetLogger(logger *slog.Logger) {
	if provider.countCoordinator != nil && provider.personCounts == nil {
		provider.countCoordinator.SetLogger(logger)
	}
}

func (provider *Provider) Close() error {
	// A shared coordinator belongs to the deployment, not to this person.
	if provider.countCoordinator != nil && provider.personCounts == nil {
		provider.countCoordinator.Close()
	}
	return provider.db.Close()
}

func (provider *Provider) exactRowCount(parent context.Context) (model.ExactRowCount, error) {
	if provider.countMode != "exact" {
		return model.ExactRowCount{}, errors.New("exact row count is disabled; set SNOWFLAKE_COUNT_MODE=exact")
	}
	provider.countMu.Lock()
	defer provider.countMu.Unlock()
	if provider.exactCount != nil {
		return model.ExactRowCount{Rows: *provider.exactCount, QueryID: provider.exactCountQuery, Basis: model.CountFromEarlier}, nil
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeCountTimeout)
	defer cancel()
	queryIDs := make(chan string, 1)
	var count int64
	if err := provider.db.QueryRowContext(gosnowflake.WithQueryIDChan(ctx, queryIDs), fmt.Sprintf("SELECT COUNT(*) FROM %s", provider.source)).Scan(&count); err != nil {
		return model.ExactRowCount{}, fmt.Errorf("count Snowflake source rows: %w", err)
	}
	provider.exactCount = &count
	provider.exactCountQuery = receivedQueryID(queryIDs)
	return model.ExactRowCount{Rows: count, QueryID: provider.exactCountQuery, Basis: model.CountFromQuery}, nil
}
