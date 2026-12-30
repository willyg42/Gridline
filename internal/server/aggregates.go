package server

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

const aggregateCacheTTL = 5 * time.Minute

const maximumAggregateCacheEntries = 64

// maximumAggregateCacheValues bounds what the cache holds in all, in values
// (each answer's rows times its columns): a pivot of 100,000 cells is some
// 400,000 to 1,100,000, a hundred MB or so at most, and the oldest answers
// make room for it.
const maximumAggregateCacheValues = 2_000_000

type aggregateCacheEntry struct {
	result model.AggregateResult
	// ranked is a whole pivot under a Top N or value filter, in place of result.
	ranked    *model.PivotResult
	createdAt time.Time
	expiresAt time.Time
	values    int
}

type aggregateResultCache struct {
	mu        sync.Mutex
	entries   map[[32]byte]aggregateCacheEntry
	ttl       time.Duration
	limit     int
	maxValues int
}

func newAggregateResultCache() *aggregateResultCache {
	return &aggregateResultCache{entries: make(map[[32]byte]aggregateCacheEntry), ttl: aggregateCacheTTL, limit: maximumAggregateCacheEntries, maxValues: maximumAggregateCacheValues}
}

func (cache *aggregateResultCache) reset() {
	cache.mu.Lock()
	cache.entries = make(map[[32]byte]aggregateCacheEntry)
	cache.mu.Unlock()
}

// aggregateCacheKey identifies a cached aggregate by who asked and what was
// asked. The person is part of the key because Snowflake row-access and masking
// policies can make the same query return different rows to different people.
func aggregateCacheKey(principal Principal, spec model.AggregateSpec) ([32]byte, error) {
	encoded, err := json.Marshal(struct {
		Principal string
		Spec      model.AggregateSpec
	}{principal.ID, spec})
	if err != nil {
		return [32]byte{}, err
	}
	return sha256.Sum256(encoded), nil
}

func (cache *aggregateResultCache) get(key [32]byte, now time.Time) (model.AggregateResult, bool) {
	if cache == nil {
		return model.AggregateResult{}, false
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	entry, found := cache.entries[key]
	if !found || !now.Before(entry.expiresAt) {
		delete(cache.entries, key)
		return model.AggregateResult{}, false
	}
	result := entry.result
	// Callers reorder and filter rows (a pivot's ranking), so each gets its own
	// list; the cached one keeps the warehouse's order.
	result.Rows = slices.Clone(result.Rows)
	result.Cached = true
	result.AgeMS, result.ReadAt = max(0, now.Sub(entry.createdAt).Milliseconds()), entry.createdAt
	return result, true
}

func (cache *aggregateResultCache) put(key [32]byte, result model.AggregateResult, now time.Time) {
	size := len(result.Rows) * max(1, len(result.Columns))
	result.Cached, result.AgeMS, result.ReadAt = false, 0, time.Time{}
	cache.keep(key, aggregateCacheEntry{result: result, values: size}, now)
}

// keep holds an entry, making room for it among the oldest.
func (cache *aggregateResultCache) keep(key [32]byte, kept aggregateCacheEntry, now time.Time) {
	if cache == nil {
		return
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	for existingKey, entry := range cache.entries {
		if !now.Before(entry.expiresAt) {
			delete(cache.entries, existingKey)
		}
	}
	delete(cache.entries, key)
	if kept.values > cache.maxValues {
		return
	}
	held := kept.values
	for _, entry := range cache.entries {
		held += entry.values
	}
	for len(cache.entries) > 0 && (len(cache.entries) >= cache.limit || held > cache.maxValues) {
		var oldestKey [32]byte
		var oldestTime time.Time
		for existingKey, entry := range cache.entries {
			if oldestTime.IsZero() || entry.createdAt.Before(oldestTime) {
				oldestKey, oldestTime = existingKey, entry.createdAt
			}
		}
		held -= cache.entries[oldestKey].values
		delete(cache.entries, oldestKey)
	}
	kept.createdAt, kept.expiresAt = now, now.Add(cache.ttl)
	cache.entries[key] = kept
}

// rankedPivotKey identifies a pivot under a Top N or value filter by who asked
// and all it asked for: its parts depend on the rule, so they are not held as
// the grouped queries they came from.
func rankedPivotKey(owner string, spec model.PivotSpec) ([32]byte, error) {
	encoded, err := json.Marshal(struct {
		Principal string
		Ranked    model.PivotSpec
	}{owner, spec})
	if err != nil {
		return [32]byte{}, err
	}
	return sha256.Sum256(encoded), nil
}

func pivotParts(result *model.PivotResult) []*model.AggregateResult {
	return []*model.AggregateResult{&result.Leaf, &result.RowTotals, &result.ColumnTotals, &result.GrandTotal}
}

// keepRanked holds such a pivot, for the page to show again after a reload
// without running it.
func (cache *aggregateResultCache) keepRanked(owner string, spec model.PivotSpec, result model.PivotResult, now time.Time) {
	key, err := rankedPivotKey(owner, spec)
	if err != nil {
		return
	}
	size := 0
	for _, part := range pivotParts(&result) {
		size += len(part.Rows) * max(1, len(part.Columns))
		part.Rows = slices.Clone(part.Rows)
	}
	cache.keep(key, aggregateCacheEntry{ranked: &result, values: size}, now)
}

func (cache *aggregateResultCache) heldRanked(owner string, spec model.PivotSpec, now time.Time) (model.PivotResult, bool) {
	key, err := rankedPivotKey(owner, spec)
	if cache == nil || err != nil {
		return model.PivotResult{}, false
	}
	cache.mu.Lock()
	defer cache.mu.Unlock()
	entry, found := cache.entries[key]
	if !found || entry.ranked == nil || !now.Before(entry.expiresAt) {
		return model.PivotResult{}, false
	}
	result := *entry.ranked
	for _, part := range pivotParts(&result) {
		part.Rows = slices.Clone(part.Rows)
		part.Cached, part.AgeMS, part.ReadAt = true, max(0, now.Sub(entry.createdAt).Milliseconds()), entry.createdAt
	}
	return result, true
}

// cachedAggregate is the aggregate this server already holds for spec, if it
// has one; it never asks the provider to run anything. It answers only while
// a provider is connected, as aggregate does.
func (app application) cachedAggregate(ctx context.Context, spec model.AggregateSpec) (model.AggregateResult, bool, error) {
	if _, err := app.providerFor(ctx); err != nil {
		return model.AggregateResult{}, false, err
	}
	spec.Dimensions, spec.Measures, spec.Filters = slices.Clone(spec.Dimensions), slices.Clone(spec.Measures), slices.Clone(spec.Filters)
	spec.SearchColumns, spec.CalculatedColumns = slices.Clone(spec.SearchColumns), slices.Clone(spec.CalculatedColumns)
	if err := model.ValidateAggregateSpec(&spec); err != nil {
		return model.AggregateResult{}, false, err
	}
	key, err := aggregateCacheKey(Principal{ID: app.cacheOwner(ctx)}, spec)
	if err != nil {
		return model.AggregateResult{}, false, err
	}
	result, found := app.aggregates.get(key, time.Now())
	return result, found, nil
}

func (app application) aggregate(ctx context.Context, spec model.AggregateSpec) (model.AggregateResult, error) {
	return app.aggregateWith(ctx, spec, true)
}

type readSinceKey struct{}

// readingAgain marks a request that asked for a new read (Refresh): an answer
// held from before it is not good enough. One read for this same request is,
// so a grouping the pivot needs twice still runs once.
func readingAgain(ctx context.Context, since time.Time) context.Context {
	return context.WithValue(ctx, readSinceKey{}, since)
}

type heldOnlyKey struct{}

// errNotHeld answers a request that takes only what is held (heldOnly) when
// something it needs is not.
var errNotHeld = errors.New("no recent answer is held")

// heldOnly marks a request that may run nothing: a pivot waiting for the
// person's Update comes back from what is held, or not at all.
func heldOnly(ctx context.Context) context.Context {
	return context.WithValue(ctx, heldOnlyKey{}, true)
}

func takesHeldOnly(ctx context.Context) bool {
	held, _ := ctx.Value(heldOnlyKey{}).(bool)
	return held
}

// recentAggregate is the held answer to key, unless the request asked for a
// newer read than it.
func (app application) recentAggregate(ctx context.Context, key [32]byte, now time.Time) (model.AggregateResult, bool) {
	result, found := app.aggregates.get(key, now)
	if since, again := ctx.Value(readSinceKey{}).(time.Time); found && again && now.Add(-time.Duration(result.AgeMS)*time.Millisecond).Before(since) {
		return model.AggregateResult{}, false
	}
	return result, found
}

// aggregateWith runs an aggregate; useCache false asks the warehouse again
// even when a recent answer is held, as Recount does, and keeps the new one.
func (app application) aggregateWith(ctx context.Context, spec model.AggregateSpec, useCache bool) (model.AggregateResult, error) {
	provider, err := app.providerFor(ctx)
	if err != nil {
		return model.AggregateResult{}, err
	}
	aggregator, ok := provider.(model.TableAggregator)
	if !ok {
		return model.AggregateResult{}, errors.New("aggregation is not enabled for this data provider")
	}
	// Validation tidies the spec's lists in place; copies keep the caller's
	// lists, which requests running together may share, untouched.
	spec.Dimensions, spec.Measures, spec.Filters = slices.Clone(spec.Dimensions), slices.Clone(spec.Measures), slices.Clone(spec.Filters)
	spec.SearchColumns, spec.CalculatedColumns = slices.Clone(spec.SearchColumns), slices.Clone(spec.CalculatedColumns)
	if err := model.ValidateAggregateSpec(&spec); err != nil {
		return model.AggregateResult{}, err
	}
	key, err := aggregateCacheKey(Principal{ID: app.cacheOwner(ctx)}, spec)
	if err != nil {
		return model.AggregateResult{}, err
	}
	now := time.Now()
	if result, found := app.recentAggregate(ctx, key, now); found && useCache {
		return result, nil
	}
	if takesHeldOnly(ctx) {
		return model.AggregateResult{}, errNotHeld
	}
	result, err := aggregator.Aggregate(ctx, spec)
	if err != nil {
		return model.AggregateResult{}, err
	}
	app.aggregates.put(key, result, now)
	return result, nil
}

func (app application) handlePivot(w http.ResponseWriter, r *http.Request) {
	// fresh asks Snowflake again even when a recent answer is held; heldOnly
	// takes a recent answer and never asks Snowflake.
	var request struct {
		model.PivotSpec
		Fresh    bool `json:"fresh"`
		HeldOnly bool `json:"heldOnly"`
		// SpansOnly asks for the dates the pivot's rows cover and no figure: a
		// pivot that hides small groups must not have them over other dates too.
		SpansOnly bool `json:"spansOnly"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024))
	if err := decoder.Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "pivot table requires a valid JSON specification"})
		return
	}
	spec, ctx := request.PivotSpec, r.Context()
	if err := model.ValidatePivotSpec(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	asked := time.Now()
	if request.HeldOnly {
		ctx = heldOnly(ctx)
	} else if request.Fresh {
		ctx = readingAgain(ctx, asked)
	}
	if request.SpansOnly {
		result, err := app.pivotDates(ctx, spec)
		if errors.Is(err, errNotHeld) {
			writeJSON(w, http.StatusOK, map[string]bool{"notHeld": true})
			return
		}
		if err != nil {
			app.writeProviderError(w, "find the pivot's dates", err)
			return
		}
		writeJSON(w, http.StatusOK, result)
		return
	}
	// A pivot of values close to one row's also counts its small groups, for
	// the page to offer to hide them.
	counted, rowsKey := withSmallGroups(spec)
	result, err := app.pivot(ctx, counted)
	var levels []model.PivotLevelTotals
	if err == nil {
		levels, err = app.pivotLevelTotals(ctx, spec)
	}
	if errors.Is(err, errNotHeld) {
		writeJSON(w, http.StatusOK, map[string]bool{"notHeld": true})
		return
	}
	if err != nil {
		app.writeProviderError(w, "build pivot table", err)
		return
	}
	result.LevelTotals = levels
	if _, narrowed := model.CoverageSpec(spec); narrowed && len(model.PivotSpans(spec)) > 0 {
		dates, err := app.pivotDates(ctx, spec)
		if errors.Is(err, errNotHeld) {
			writeJSON(w, http.StatusOK, map[string]bool{"notHeld": true})
			return
		}
		if err != nil {
			app.writeProviderError(w, "find the pivot's dates", err)
			return
		}
		result.Coverage = dates.GrandTotal.Spans
	}
	if rowsKey != "" {
		withoutSupport(&result, spec, rowsKey)
	}
	if spec.HideSmall != nil {
		result.Hidden = countHidden(result, spec.HideSmall.Below)
	}
	settlePivotAges(&result, asked, time.Now())
	writeJSON(w, http.StatusOK, result)
}

// pivotDates is a pivot's result with the dates the data covers under its date
// filters (model.CoverageSpec) and nothing else, not even how many rows there
// are.
func (app application) pivotDates(ctx context.Context, spec model.PivotSpec) (model.PivotResult, error) {
	result := model.PivotResult{Rows: spec.Rows, Columns: spec.Columns}
	spans := model.PivotSpans(spec)
	if len(spans) == 0 {
		return result, nil
	}
	spec, _ = model.CoverageSpec(spec)
	read, err := app.aggregate(ctx, model.AggregateSpec{
		Source: spec.Source, Search: spec.Search, SearchColumns: spec.SearchColumns, Filters: spec.Filters, CalculatedColumns: spec.CalculatedColumns,
		Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 1, Spans: spans,
	})
	result.GrandTotal = model.AggregateResult{Spans: read.Spans}
	return result, err
}

// settlePivotAges says how old each reused part of a pivot is as its answer
// is sent. A part read for this same request (a pivot without column fields
// has its rows for its row totals) is not an older figure, so it has no age.
func settlePivotAges(result *model.PivotResult, asked, now time.Time) {
	parts := []*model.AggregateResult{&result.Leaf, &result.RowTotals, &result.ColumnTotals, &result.GrandTotal}
	for index := range result.LevelTotals {
		parts = append(parts, &result.LevelTotals[index].Rows, &result.LevelTotals[index].Cells)
	}
	for _, part := range parts {
		switch {
		case part.ReadAt.IsZero():
		case !part.ReadAt.Before(asked):
			part.AgeMS = 0
		default:
			part.AgeMS = max(1, now.Sub(part.ReadAt).Milliseconds())
		}
	}
}

// pivot is the pivot's cells and totals: remembered, run as one query by a
// provider that can, or built from separate grouped queries.
func (app application) pivot(ctx context.Context, spec model.PivotSpec) (model.PivotResult, error) {
	if spec.HideSmall != nil {
		return app.smallGroupsPivot(ctx, spec)
	}
	requests := model.PivotAggregateRequests(spec)
	if spec.RowRule == nil {
		if result, found := app.cachedPivot(ctx, requests, spec); found {
			return result, nil
		}
	}
	if takesHeldOnly(ctx) {
		if held, found := app.aggregates.heldRanked(app.cacheOwner(ctx), spec, time.Now()); found && spec.RowRule != nil {
			return held, nil
		}
		return model.PivotResult{}, errNotHeld
	}
	asked := time.Now()
	provider, err := app.providerFor(ctx)
	if err != nil {
		return model.PivotResult{}, err
	}
	if pivoter, ok := provider.(model.TablePivoter); ok {
		result, err := pivoter.Pivot(ctx, spec)
		if err != nil {
			return model.PivotResult{}, err
		}
		if spec.RowRule == nil {
			app.cachePivot(ctx, requests, result, asked)
		} else {
			app.aggregates.keepRanked(app.cacheOwner(ctx), spec, result, asked)
		}
		return result, nil
	}
	result, err := app.pivotFromAggregates(ctx, spec)
	if err == nil && spec.RowRule != nil {
		app.aggregates.keepRanked(app.cacheOwner(ctx), spec, result, asked)
	}
	return result, err
}

// pivotLevelTotals are the subtotals of the pivot's outer row fields, one
// grouped query each (remembered like any other), for exact parent rows.
func (app application) pivotLevelTotals(ctx context.Context, spec model.PivotSpec) ([]model.PivotLevelTotals, error) {
	if spec.HideSmall != nil {
		return app.smallGroupsLevels(ctx, spec)
	}
	requests := model.PivotLevelRequests(spec)
	if len(spec.Columns) == 0 {
		// Without column fields the cells are the rows: one query a level.
		kept := requests[:0]
		for index := 0; index < len(requests); index += 2 {
			kept = append(kept, requests[index])
		}
		requests = kept
	}
	// The queries run together; there are two for each outer row field, so
	// few. The first failure cancels the rest.
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	results := make([]model.AggregateResult, len(requests))
	failures := make([]error, len(requests))
	var group sync.WaitGroup
	for index, request := range requests {
		group.Add(1)
		go func() {
			defer group.Done()
			// A fault here would end the program: nothing above can catch it.
			if !app.survives("", func() { results[index], failures[index] = app.aggregate(ctx, request) }) {
				failures[index] = errors.New("the figures could not be worked out")
			}
			if failures[index] != nil {
				cancel()
			}
		}()
	}
	group.Wait()
	// The error to report is the one that cancelled the others.
	var failed error
	for _, err := range failures {
		if err != nil && (failed == nil || errors.Is(failed, context.Canceled)) {
			failed = err
		}
	}
	if failed != nil {
		return nil, failed
	}
	step := 2
	if len(spec.Columns) == 0 {
		step = 1
	}
	levels := make([]model.PivotLevelTotals, 0, len(requests)/step)
	for index := 0; index < len(requests); index += step {
		levels = append(levels, model.PivotLevelTotals{Depth: len(requests[index].Dimensions), Rows: results[index], Cells: results[index+step-1]})
	}
	return levels, nil
}

// rankedGroupsCap bounds the groups a pivot built from grouped queries reads
// to rank its rows (a Top 10 of 8,000 restaurants): enough to rank them all
// in the demo, and bounded so a rule never reads an unbounded result.
const rankedGroupsCap = model.MaximumRankedGroups

// aggregateToRank is a grouped query whose groups a row rule ranks: checked
// like any other, then read up to rankedGroupsCap groups, or the pivot's cell
// limit when that is higher, and not remembered (the ranked result is what is kept).
func (app application) aggregateToRank(ctx context.Context, spec model.AggregateSpec) (model.AggregateResult, error) {
	provider, err := app.providerFor(ctx)
	if err != nil {
		return model.AggregateResult{}, err
	}
	aggregator, ok := provider.(model.TableAggregator)
	if !ok {
		return model.AggregateResult{}, errors.New("aggregation is not enabled for this data provider")
	}
	spec.Dimensions, spec.Measures, spec.Filters = slices.Clone(spec.Dimensions), slices.Clone(spec.Measures), slices.Clone(spec.Filters)
	spec.SearchColumns, spec.CalculatedColumns = slices.Clone(spec.SearchColumns), slices.Clone(spec.CalculatedColumns)
	spec.Limit = max(rankedGroupsCap, spec.Limit)
	if err := model.ValidateAggregateSpec(&spec); err != nil {
		return model.AggregateResult{}, err
	}
	return aggregator.Aggregate(ctx, spec)
}

// pivotFromAggregates builds a pivot from separate grouped queries, for a
// provider that cannot run the pivot as one query, then applies its row rule.
// With a rule the cells and row totals are read in full (up to
// rankedGroupsCap), so the rule ranks every row rather than the first
// cell-limit's worth, and the pivot is cut only if what it keeps is. The
// cells are read last, and under a rule only for the rows it keeps where the
// row fields allow (PivotRankNarrowing), so a Top 10 of thousands of rows
// is not cut short by the cells of rows it leaves out.
func (app application) pivotFromAggregates(ctx context.Context, spec model.PivotSpec) (model.PivotResult, error) {
	requests := model.PivotAggregateRequests(spec)
	results := make([]model.AggregateResult, len(requests))
	for _, index := range []int{1, 2, 3} {
		read := app.aggregate
		if spec.RowRule != nil && index == 1 {
			read = app.aggregateToRank
		}
		result, err := read(ctx, requests[index])
		if err != nil {
			return model.PivotResult{}, err
		}
		results[index] = result
	}
	var levelTotals []map[string]any
	rankedInFull := !results[1].Truncated
	if request, needed := model.PivotRankRequest(spec); needed {
		subtotals, err := app.aggregateToRank(ctx, request)
		if err != nil {
			return model.PivotResult{}, err
		}
		levelTotals = subtotals.Rows
		rankedInFull = rankedInFull && !subtotals.Truncated
	}
	leafRequest, read := requests[0], app.aggregate
	if spec.RowRule != nil {
		read = app.aggregateToRank
		if rankedInFull {
			kept := model.PivotResult{RowTotals: results[1]}
			model.ApplyPivotRowRule(&kept, spec, levelTotals)
			narrowing := model.PivotRankNarrowing(spec, kept.RowTotals.Rows, results[1].Columns)
			leafRequest.Filters = append(slices.Clone(leafRequest.Filters), narrowing...)
		}
	}
	leaf, err := read(ctx, leafRequest)
	if err != nil {
		return model.PivotResult{}, err
	}
	results[0] = leaf
	rankedInFull = rankedInFull && !leaf.Truncated
	result := model.PivotResult{Leaf: results[0], RowTotals: results[1], ColumnTotals: results[2], GrandTotal: results[3], Rows: spec.Rows, Columns: spec.Columns}
	model.ApplyPivotRowRule(&result, spec, levelTotals)
	if spec.RowRule != nil {
		limit := spec.Limit
		if limit <= 0 {
			limit = model.MaximumAggregateRows
		}
		// Cut to the cell limit only what the rule keeps; a rule over more
		// groups than could be read stays marked as cut.
		result.Leaf.Truncated = !rankedInFull || len(result.Leaf.Rows) > limit
		result.Leaf.Groups = nil
		if len(result.Leaf.Rows) > limit && rankedInFull {
			kept := int64(len(result.Leaf.Rows))
			result.Leaf.Groups = &kept
		}
		if len(result.Leaf.Rows) > limit {
			result.Leaf.Rows = result.Leaf.Rows[:limit]
		}
		result.RowTotals.Truncated = !rankedInFull
	}
	return result, nil
}

func (app application) cachedPivot(ctx context.Context, requests []model.AggregateSpec, spec model.PivotSpec) (model.PivotResult, bool) {
	if app.aggregates == nil {
		return model.PivotResult{}, false
	}
	results := make([]model.AggregateResult, len(requests))
	for index, request := range requests {
		key, err := aggregateCacheKey(Principal{ID: app.cacheOwner(ctx)}, request)
		if err != nil {
			return model.PivotResult{}, false
		}
		result, found := app.recentAggregate(ctx, key, time.Now())
		if !found {
			return model.PivotResult{}, false
		}
		results[index] = result
	}
	return model.PivotResult{Leaf: results[0], RowTotals: results[1], ColumnTotals: results[2], GrandTotal: results[3], Rows: spec.Rows, Columns: spec.Columns}, true
}

func (app application) cachePivot(ctx context.Context, requests []model.AggregateSpec, result model.PivotResult, now time.Time) {
	if app.aggregates == nil {
		return
	}
	results := []model.AggregateResult{result.Leaf, result.RowTotals, result.ColumnTotals, result.GrandTotal}
	for index, request := range requests {
		key, err := aggregateCacheKey(Principal{ID: app.cacheOwner(ctx)}, request)
		if err == nil {
			app.aggregates.put(key, results[index], now)
		}
	}
}
