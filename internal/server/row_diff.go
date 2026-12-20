package server

import (
	"encoding/json"
	"net/http"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

type rowDiffRequest struct {
	Source string   `json:"source"`
	Since  string   `json:"since"`
	Keys   []string `json:"keys"`
}

// handleRowDiff answers "which rows changed since I last looked": rows added,
// removed and changed between an earlier time and now, matched on the columns
// the person says identify a row. It reads the whole source twice inside the
// warehouse, so the browser asks only when the person chooses to.
func (app application) handleRowDiff(w http.ResponseWriter, r *http.Request) {
	var request rowDiffRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&request); err != nil || request.Source == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "name a source, the columns that identify a row, and the time you last looked"})
		return
	}
	if err := model.ValidateRowDiffKeys(request.Keys); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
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
	differ, ok := provider.(model.RowDiffer)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "this data source cannot compare rows over time"})
		return
	}
	diff, err := differ.CompareRows(r.Context(), request.Source, since, request.Keys)
	if err != nil {
		app.writeProviderError(w, "compare rows", err)
		return
	}
	writeJSON(w, http.StatusOK, diff)
}
