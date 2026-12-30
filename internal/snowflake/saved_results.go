package snowflake

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/snowflakedb/gosnowflake/v2"

	"github.com/willyg42/gridline/internal/model"
)

// A sorted result is expensive: Snowflake sorts every row before it can return
// any offset, so each first read of a deep page costs a full sort (7 to 13 s on
// five million rows). Reuse keeps that sort: the first deep read of a sorted
// query session runs the ordered query once with a stored row number, asynchronously
// and without fetching its rows, and remembers only the Snowflake query id.
// Every later page of the session is then read from that saved result by row
// number (about a second at any depth).
//
// The row number is required. Reading a saved result by position does not keep
// the sort order (checked on a real 5,000,000-row table), but a stored number
// returns the same rows as the direct ordered query. See docs/deep-jump-design.md.
//
// Nothing about the rows is held here, only the id. The ids live in this
// process (a replaceable single-instance adapter: another instance misses and
// reads the ordinary way) and are tied to the query session: they are dropped
// when it is closed, cancelled or expires, and are bounded and time limited.
// A saved result that cannot be read (expired, or the scan fails) is dropped
// and the page is read the ordinary way, so a failure costs time, not rows.
const (
	savedResultMinOffset = minimumReversedOffset // first read this deep creates the result
	savedResultMaxRows   = 20_000_000            // larger results are not saved
	savedResultTTL       = 30 * time.Minute
	savedResultMaxKept   = 16
)

// reuseSortedResults is on unless GRIDLINE_SORTED_RESULT_REUSE=off.
var reuseSortedResults = !strings.EqualFold(strings.TrimSpace(os.Getenv("GRIDLINE_SORTED_RESULT_REUSE")), "off")

type savedResultKey struct{}

// withoutSavedResult makes a read skip saved results (after one failed).
func withoutSavedResult(ctx context.Context) context.Context {
	return context.WithValue(ctx, savedResultKey{}, true)
}

type savedEntry struct {
	session string
	queryID string
	ready   chan struct{} // closed when the result exists or creation failed
	usable  bool
	expires time.Time
	used    time.Time
}

// savedResults is a provider's saved sorted results, by session and query.
type savedResults struct {
	mu      sync.Mutex
	entries map[string]*savedEntry
}

// ReleaseQuerySession drops what is saved for a closed or cancelled session.
func (provider *Provider) ReleaseQuerySession(id string) {
	provider.saved.mu.Lock()
	defer provider.saved.mu.Unlock()
	for key, entry := range provider.saved.entries {
		if entry.session == id {
			delete(provider.saved.entries, key)
		}
	}
}

// savedResultKeyFor identifies one sorted query within one session: the same
// projection, filters, search and order, whatever page or page size.
func savedResultKeyFor(session string, plan offsetQueryPlan, ties []string) string {
	sum := sha256.Sum256([]byte(strings.Join([]string{plan.selectSQL, plan.baseSQL, plan.windowOrder, strings.Join(ties, ","), fmt.Sprint(plan.projectionArgs), fmt.Sprint(plan.whereArgs), fmt.Sprint(plan.windowArgs)}, "\x00")))
	return session + ":" + hex.EncodeToString(sum[:12])
}

// savedResultFor returns the saved result a page can be read from, creating it
// on the first deep read of a sorted session. ok is false when the page should
// be read the ordinary way.
func (provider *Provider) savedResultFor(ctx context.Context, plan offsetQueryPlan, spec model.QuerySpec) (string, string, bool) {
	if !reuseSortedResults || ctx.Value(savedResultKey{}) != nil {
		return "", "", false
	}
	session, inSession := model.QuerySessionFrom(ctx)
	// A grouped source is made afresh for each request, so nothing would own a saved result of it.
	if !inSession || provider.grouped || len(plan.orderTerms) == 0 || len(spec.CalculatedColumns) > 0 || plan.baseSQL == "" {
		return "", "", false
	}
	ties := provider.stableTieTerms(spec)
	key := savedResultKeyFor(session.ID, plan, ties)
	now := time.Now()

	provider.saved.mu.Lock()
	entry := provider.saved.entries[key]
	if entry != nil && now.After(entry.expires) {
		delete(provider.saved.entries, key)
		entry = nil
	}
	if entry == nil {
		if plan.Cursor.Offset < savedResultMinOffset {
			provider.saved.mu.Unlock()
			return "", "", false
		}
		entry = &savedEntry{session: session.ID, ready: make(chan struct{}), used: now, expires: savedExpiry(now, session)}
		provider.saved.add(key, entry, now)
		provider.saved.mu.Unlock()
		queryID, err := provider.createSavedResult(ctx, plan, ties)
		provider.saved.mu.Lock()
		if err != nil || queryID == "" {
			delete(provider.saved.entries, key)
		} else {
			entry.queryID, entry.usable = queryID, true
		}
		close(entry.ready)
		provider.saved.mu.Unlock()
		if err != nil || queryID == "" {
			return "", "", false
		}
		return key, queryID, true
	}
	entry.used = now
	provider.saved.mu.Unlock()
	select {
	case <-entry.ready:
	case <-ctx.Done():
		return "", "", false
	}
	if !entry.usable {
		return "", "", false
	}
	return key, entry.queryID, true
}

func savedExpiry(now time.Time, session model.QuerySessionContext) time.Time {
	expires := now.Add(savedResultTTL)
	if !session.Expires.IsZero() && session.Expires.Before(expires) {
		expires = session.Expires
	}
	return expires
}

// add stores an entry, first dropping expired ones and then the least recently
// used while over the limit. The caller holds the lock.
func (saved *savedResults) add(key string, entry *savedEntry, now time.Time) {
	if saved.entries == nil {
		saved.entries = map[string]*savedEntry{}
	}
	for existing, candidate := range saved.entries {
		if now.After(candidate.expires) {
			delete(saved.entries, existing)
		}
	}
	for len(saved.entries) >= savedResultMaxKept {
		keys := make([]string, 0, len(saved.entries))
		for existing := range saved.entries {
			keys = append(keys, existing)
		}
		sort.Slice(keys, func(a, b int) bool { return saved.entries[keys[a]].used.Before(saved.entries[keys[b]].used) })
		delete(saved.entries, keys[0])
	}
	saved.entries[key] = entry
}

// dropSavedResult forgets a result that could not be read.
func (provider *Provider) dropSavedResult(key string) {
	provider.saved.mu.Lock()
	delete(provider.saved.entries, key)
	provider.saved.mu.Unlock()
}

// savedResultQuery is the sorted query with a row number stored in its order,
// bounded so a huge result is never kept. It is run without reading its rows.
func savedResultQuery(plan offsetQueryPlan, ties []string) (string, []any) {
	order := plan.windowOrder
	if len(ties) > 0 {
		order += ", " + strings.Join(ties, ", ")
	}
	selectSQL := plan.selectSQL + ", ROW_NUMBER() OVER (ORDER BY " + order + ") AS " + quoteSnowflakeIdentifier(stagedRowNumber)
	args := append([]any{}, plan.projectionArgs...)
	args = append(args, plan.windowArgs...)
	args = append(args, plan.whereArgs...)
	args = append(args, int64(savedResultMaxRows)+1)
	return "SELECT " + selectSQL + "\n" + plan.baseSQL + "\nLIMIT ?", args
}

var errSavedResultTooLarge = errors.New("the sorted result is too large to keep")

// createSavedResult runs the numbered, sorted query and returns its query id.
func (provider *Provider) createSavedResult(parent context.Context, plan offsetQueryPlan, ties []string) (string, error) {
	query, args := savedResultQuery(plan, ties)
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	run := provider.runSaved
	if run == nil {
		run = provider.runSavedQuery
	}
	queryID, err := run(ctx, query, args)
	if err != nil {
		return "", err
	}
	if !stagedQueryID.MatchString(queryID) {
		return "", errors.New("Snowflake did not report a query id")
	}
	status, err := provider.background().state(ctx, provider.db, queryID)
	if err != nil {
		return "", err
	}
	if status.Rows > savedResultMaxRows {
		return "", errSavedResultTooLarge
	}
	return queryID, nil
}

// runSavedQuery runs the statement to completion on the driver and returns its
// query id. Its rows are not fetched; they stay in Snowflake. Cancelling ctx
// cancels the statement, so a stopped request stops spending warehouse time.
func (provider *Provider) runSavedQuery(ctx context.Context, query string, args []any) (string, error) {
	queryIDs := make(chan string, 1)
	rows, err := provider.db.QueryContext(gosnowflake.WithQueryIDChan(ctx, queryIDs), query, args...)
	if err != nil {
		return "", err
	}
	_ = rows.Close()
	return receivedQueryID(queryIDs), nil
}

// savedPageQuery reads one page, and a look-ahead row, of a saved result by
// row number. Both numbers and the id are generated here, never taken from a
// request, so they are written into the statement.
func savedPageQuery(queryID string, offset int64, limit int) string {
	number := quoteSnowflakeIdentifier(stagedRowNumber)
	return fmt.Sprintf("SELECT * EXCLUDE (%[1]s) FROM TABLE(RESULT_SCAN('%[2]s')) WHERE %[1]s > %[3]d AND %[1]s <= %[4]d ORDER BY %[1]s",
		number, queryID, offset, offset+int64(limit)+1)
}
