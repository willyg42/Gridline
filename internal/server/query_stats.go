package server

import (
	"errors"
	"net/http"

	"github.com/willyg42/gridline/internal/model"
)

// handleQueryStats reports how much data one of the person's recent queries
// read, for the query dialog.
func (app application) handleQueryStats(w http.ResponseWriter, r *http.Request) {
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	reader, ok := provider.(model.QueryStatsProvider)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "query statistics are not available for this data source"})
		return
	}
	stats, err := reader.QueryStats(r.Context(), r.URL.Query().Get("source"), r.URL.Query().Get("queryId"))
	if errors.Is(err, model.ErrQueryStatsUnavailable) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": err.Error()})
		return
	}
	if err != nil {
		app.writeProviderError(w, "read query statistics", err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, stats)
}
