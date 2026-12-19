package server

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

type sourceChangesRequest struct {
	Source string `json:"source"`
	Since  string `json:"since"`
}

// handleSourceChanges answers "what changed since I last looked": the table's
// row count then and now. It runs two counts, so the browser asks only when the
// person chooses to.
func (app application) handleSourceChanges(w http.ResponseWriter, r *http.Request) {
	var request sourceChangesRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&request); err != nil || request.Source == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name a source and the time you last looked"})
		return
	}
	since, err := model.ParseAsOf(request.Since, time.Now())
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	comparer, ok := provider.(model.RowCountComparer)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "this data source cannot compare row counts over time"})
		return
	}
	change, err := comparer.CompareRowCounts(r.Context(), request.Source, since)
	if err != nil {
		app.writeProviderError(w, "compare row counts", err)
		return
	}
	writeJSON(w, http.StatusOK, change)
}
