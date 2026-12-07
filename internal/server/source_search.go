package server

import (
	"context"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// Searching every table and view a person can see, across databases. The
// catalog of each database is listed once (and cached by the provider), then
// searched in memory, so typing is cheap after the first search.

const (
	sourceSearchMaxDatabases = 40
	sourceSearchConcurrency  = 4
	sourceSearchTimeout      = 25 * time.Second
	sourceSearchDefaultLimit = 30
	sourceSearchMaxLimit     = 100
)

type sourceSearchResponse struct {
	Sources []model.DataSource `json:"sources"`
	// Databases is how many were searched, Total how many exist, so the screen
	// can say when the search did not cover everything.
	Databases int  `json:"databases"`
	Total     int  `json:"totalDatabases"`
	Partial   bool `json:"partial,omitempty"`
}

// rankSources returns the sources whose database, schema or table names contain
// every word of the query, best match first: an exact table name, then a table
// name that starts with a word, then any table-name match, then schema or
// database matches. Ties go to the shorter, then alphabetical, name.
func rankSources(sources []model.DataSource, query string, limit int) []model.DataSource {
	words := strings.Fields(strings.ToLower(query))
	if len(words) == 0 || limit <= 0 {
		return nil
	}
	type scored struct {
		source model.DataSource
		score  int
	}
	var matches []scored
	for _, source := range sources {
		table := strings.ToLower(source.Table)
		full := strings.ToLower(source.Database + "." + source.Schema + "." + source.Table)
		score, ok := 0, true
		for _, word := range words {
			switch {
			case table == word:
				score += 100
			case strings.HasPrefix(table, word):
				score += 60
			case strings.Contains(table, word):
				score += 40
			case strings.Contains(full, word):
				score += 10
			default:
				ok = false
			}
			if !ok {
				break
			}
		}
		if ok {
			matches = append(matches, scored{source, score})
		}
	}
	sort.SliceStable(matches, func(i, j int) bool {
		a, b := matches[i], matches[j]
		if a.score != b.score {
			return a.score > b.score
		}
		if len(a.source.Table) != len(b.source.Table) {
			return len(a.source.Table) < len(b.source.Table)
		}
		return a.source.Identifier < b.source.Identifier
	})
	if len(matches) > limit {
		matches = matches[:limit]
	}
	out := make([]model.DataSource, len(matches))
	for index, match := range matches {
		out[index] = match.source
	}
	return out
}

func (app application) handleSourceSearch(w http.ResponseWriter, r *http.Request) {
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	catalog, ok := provider.(model.DatabaseCatalog)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "source search is not enabled"})
		return
	}
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	if len(query) < 2 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "type at least two characters to search"})
		return
	}
	limit := sourceSearchDefaultLimit
	if value, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && value > 0 {
		limit = min(value, sourceSearchMaxLimit)
	}
	ctx, cancel := context.WithTimeout(r.Context(), sourceSearchTimeout)
	defer cancel()
	databases, err := catalog.Databases(ctx)
	if err != nil {
		app.writeProviderError(w, "list databases", err)
		return
	}
	response := sourceSearchResponse{Total: len(databases)}
	if len(databases) > sourceSearchMaxDatabases {
		databases, response.Partial = databases[:sourceSearchMaxDatabases], true
	}
	var (
		mu      sync.Mutex
		all     []model.DataSource
		covered int
		wg      sync.WaitGroup
		gate    = make(chan struct{}, sourceSearchConcurrency)
	)
	for _, database := range databases {
		wg.Add(1)
		gate <- struct{}{}
		go func(database string) {
			defer wg.Done()
			defer func() { <-gate }()
			// A database this person cannot list is skipped, not an error for the search.
			sources, err := catalog.SourcesIn(ctx, database)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				return
			}
			covered++
			all = append(all, sources...)
		}(database)
	}
	wg.Wait()
	response.Databases = covered
	if ctx.Err() != nil {
		response.Partial = true
	}
	response.Sources = rankSources(all, query, limit)
	if response.Sources == nil {
		response.Sources = []model.DataSource{}
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, response)
}
