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

// maximumMatchedColumns is how many matching column names one result lists.
const maximumMatchedColumns = 5

// rankByColumns finds tables whose column names match the words of the query
// where their own names did not: every word must appear in the table's path or
// in one of its columns, and at least one in a column. Tables in skip (already
// found by name) are left out. The matching columns are listed on the result.
func rankByColumns(sources []model.DataSource, columns map[string][]string, query string, skip map[string]bool, limit int) []model.DataSource {
	words := strings.Fields(strings.ToLower(query))
	if len(words) == 0 || limit <= 0 || len(columns) == 0 {
		return nil
	}
	var found []model.DataSource
	for _, source := range sources {
		if skip[source.Identifier] {
			continue
		}
		path := strings.ToLower(source.Database + "." + source.Schema + "." + source.Table)
		matched := map[string]bool{}
		ok, viaColumn := true, false
		for _, word := range words {
			if strings.Contains(path, word) {
				continue
			}
			hit := false
			for _, column := range columns[source.Identifier] {
				if strings.Contains(strings.ToLower(column), word) {
					matched[column], hit, viaColumn = true, true, true
				}
			}
			if !hit {
				ok = false
				break
			}
		}
		if !ok || !viaColumn {
			continue
		}
		names := make([]string, 0, len(matched))
		for _, column := range columns[source.Identifier] {
			if matched[column] {
				names = append(names, column)
			}
		}
		if len(names) > maximumMatchedColumns {
			names = names[:maximumMatchedColumns]
		}
		source.MatchedColumns = names
		found = append(found, source)
	}
	sort.SliceStable(found, func(i, j int) bool {
		if len(found[i].Table) != len(found[j].Table) {
			return len(found[i].Table) < len(found[j].Table)
		}
		return found[i].Identifier < found[j].Identifier
	})
	if len(found) > limit {
		found = found[:limit]
	}
	return found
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
	// Room left over after the name matches goes to tables found by their columns.
	if lister, ok := provider.(model.ColumnCatalog); ok && len(response.Sources) < limit && ctx.Err() == nil {
		skip := make(map[string]bool, len(response.Sources))
		for _, source := range response.Sources {
			skip[source.Identifier] = true
		}
		byColumn := map[string][]string{}
		for _, database := range databases {
			if names, err := lister.ColumnNamesIn(ctx, database); err == nil {
				for identifier, columns := range names {
					byColumn[identifier] = columns
				}
			}
		}
		response.Sources = append(response.Sources, rankByColumns(all, byColumn, query, skip, limit-len(response.Sources))...)
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, response)
}
