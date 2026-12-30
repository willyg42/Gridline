package snowflake

import (
	"context"
	"fmt"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// Reading a source as of a time uses Snowflake time travel: the source in
// every query becomes `<table> AT(TIMESTAMP => '<time>')`. Because all the
// query builders take the source from the provider, pages, counts, filters,
// statistics, pivots and exports read the same moment without each knowing it.

// maxAsOfProviders bounds the pinned-time providers kept per source.
const maxAsOfProviders = 8

// SupportsAsOf says this provider can read a source as of an earlier time.
func (provider *Provider) SupportsAsOf() bool { return true }

// asOfSource is the source expression for a time. The time is a number of
// seconds since 1970, so it means the same moment whatever time zone the
// session uses (a timestamp written as text would be read in the session's
// zone), and it cannot carry SQL.
func asOfSource(source string, at time.Time) string {
	return fmt.Sprintf("%s AT(TIMESTAMP => TO_TIMESTAMP_LTZ(%d))", source, at.Unix())
}

// asOfProvider returns this source's provider reading at the given time. It
// shares the schema already discovered; a column that did not exist then fails
// the query with Snowflake's own message. It keeps its own exact count.
func (provider *Provider) asOfProvider(at time.Time) *Provider {
	at = at.UTC().Truncate(time.Second)
	key := at.Format(time.RFC3339)
	provider.sourcesMu.Lock()
	defer provider.sourcesMu.Unlock()
	if existing := provider.asOfProviders[key]; existing != nil {
		return existing
	}
	pinned := &Provider{
		db: provider.db, source: asOfSource(provider.source, at), sourceMetadata: provider.sourceMetadata, asOf: at,
		approximateRows: provider.approximateRows, warehouse: provider.warehouse, countMode: provider.countMode,
		database: provider.database, schema: provider.schema, cursorConfig: provider.cursorConfig, searchConfig: provider.searchConfig,
		columns: provider.columns, cursorColumns: provider.cursorColumns, searchColumns: provider.searchColumns,
		queries: provider.queries, withholding: provider.withholding,
	}
	provider.inherit(pinned)
	if provider.asOfProviders == nil || len(provider.asOfProviders) >= maxAsOfProviders {
		provider.asOfProviders = map[string]*Provider{}
	}
	provider.asOfProviders[key] = pinned
	return pinned
}

// countSource counts a source on the spot, without the shared count cache.
func (provider *Provider) countSource(parent context.Context) (int64, error) {
	ctx, cancel := context.WithTimeout(parent, snowflakeCountTimeout)
	defer cancel()
	var count int64
	if err := provider.db.QueryRowContext(ctx, fmt.Sprintf("SELECT COUNT(*) FROM %s", provider.source)).Scan(&count); err != nil {
		return 0, fmt.Errorf("count Snowflake source rows: %w", err)
	}
	return count, nil
}

// pinnedCount counts a pinned source on the spot. Background counts are shared
// and cached by source name, so a pinned time never goes through them.
func (provider *Provider) pinnedCount(parent context.Context) (model.ExactCountStatus, error) {
	provider.countMu.Lock()
	defer provider.countMu.Unlock()
	if provider.exactCount == nil {
		count, err := provider.countSource(parent)
		if err != nil {
			return model.ExactCountStatus{}, err
		}
		provider.exactCount = &count
	}
	rows := *provider.exactCount
	now := time.Now().UTC()
	return model.ExactCountStatus{State: model.ExactCountReady, Rows: &rows, CompletedAt: &now}, nil
}

// CompareRowCounts counts the source as it was at since and as it is now.
func (provider *Provider) CompareRowCounts(parent context.Context, source string, since time.Time) (model.RowCountChange, error) {
	scoped, err := provider.liveProviderForSource(parent, source)
	if err != nil {
		return model.RowCountChange{}, err
	}
	then, err := scoped.asOfProvider(since).countSource(parent)
	if err != nil {
		return model.RowCountChange{}, err
	}
	now, err := scoped.countSource(parent)
	if err != nil {
		return model.RowCountChange{}, err
	}
	return model.RowCountChange{Source: scoped.sourceMetadata.Identifier, Since: since.UTC(), Then: then, Now: now}, nil
}
