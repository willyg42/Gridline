package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// A matching-row count answers "how many rows does this search and filter
// select?". It is one COUNT in the warehouse over the same validated
// definition the grid uses, never a number derived from the current page, and
// it is a separate figure from the full-table count: a response carries only
// the count of the definition it was asked about.

type matchingCountRequest struct {
	Source            string                       `json:"source"`
	Search            string                       `json:"search"`
	SearchColumns     []string                     `json:"searchColumns,omitempty"`
	Filters           []model.Filter               `json:"filters"`
	CalculatedColumns []model.CalculatedColumnSpec `json:"calculatedColumns,omitempty"`
	// CachedOnly answers from counts this server already holds and never
	// reaches the warehouse, so a reopened worksheet can show the count it had
	// without running it again. Not found is answered with found false.
	CachedOnly bool `json:"cachedOnly,omitempty"`
	// Fresh asks the warehouse again even when a recent count is held: the
	// tile's Recount.
	Fresh bool `json:"fresh,omitempty"`
}

type matchingCountResponse struct {
	Rows      int64 `json:"rows"`
	Exact     bool  `json:"exact"`
	Cached    bool  `json:"cached,omitempty"`
	ElapsedMS int64 `json:"elapsedMs"`
	// Found is false only for a cachedOnly request the cache could not answer.
	Found *bool `json:"found,omitempty"`
}

func (app application) handleMatchingCount(w http.ResponseWriter, r *http.Request) {
	var request matchingCountRequest
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024))
	if err := decoder.Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "a matching count requires a valid JSON specification"})
		return
	}
	// With nothing applied the answer would be the table count, which has its own
	// explicit, separately cached request.
	if request.Search == "" && len(request.Filters) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "apply a search or a filter to count matching rows"})
		return
	}
	started := time.Now()
	measure := model.AggregateMeasure{Function: "count"}
	spec := model.AggregateSpec{
		Source: request.Source, Search: request.Search, SearchColumns: request.SearchColumns, Filters: request.Filters, CalculatedColumns: request.CalculatedColumns,
		Measures: []model.AggregateMeasure{measure}, Limit: 1,
	}
	if request.CachedOnly {
		result, found, err := app.cachedAggregate(r.Context(), spec)
		if err != nil {
			app.writeProviderError(w, "count matching rows", err)
			return
		}
		if !found {
			writeJSON(w, http.StatusOK, matchingCountResponse{Found: new(false)})
			return
		}
		rows, err := matchingRowsFrom(result, measure)
		if err != nil {
			app.writeProviderError(w, "count matching rows", err)
			return
		}
		writeJSON(w, http.StatusOK, matchingCountResponse{Rows: rows, Exact: true, Cached: true, ElapsedMS: time.Since(started).Milliseconds(), Found: new(true)})
		return
	}
	result, err := app.aggregateWith(r.Context(), spec, !request.Fresh)
	if err != nil {
		app.writeProviderError(w, "count matching rows", err)
		return
	}
	rows, err := matchingRowsFrom(result, measure)
	if err != nil {
		app.writeProviderError(w, "count matching rows", err)
		return
	}
	writeJSON(w, http.StatusOK, matchingCountResponse{Rows: rows, Exact: true, Cached: result.Cached, ElapsedMS: time.Since(started).Milliseconds()})
}

// matchingRowsFrom reads the single count out of an aggregate with no
// dimensions. A provider that returns no row means nothing matched.
func matchingRowsFrom(result model.AggregateResult, measure model.AggregateMeasure) (int64, error) {
	if len(result.Rows) == 0 {
		return 0, nil
	}
	value, present := result.Rows[0][model.AggregateColumnKey(measure)]
	if !present {
		return 0, errors.New("the count was missing from the warehouse response")
	}
	switch typed := value.(type) {
	case int64:
		return typed, nil
	case int:
		return int64(typed), nil
	case float64:
		return int64(typed), nil
	default:
		parsed, err := strconv.ParseFloat(fmt.Sprint(typed), 64)
		if err != nil {
			return 0, errors.New("the count was not a number")
		}
		return int64(parsed), nil
	}
}
