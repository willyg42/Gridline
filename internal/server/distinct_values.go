package server

import (
	"encoding/json"
	"net/http"

	"github.com/willyg42/gridline/internal/model"
)

func (app application) handleDistinctValues(w http.ResponseWriter, r *http.Request) {
	base, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	provider, ok := base.(model.TableDistinctValuer)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "filter value discovery is not enabled for this data provider"})
		return
	}
	var spec model.DistinctValueSpec
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024))
	if err := decoder.Decode(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "filter value discovery requires a valid JSON specification"})
		return
	}
	if err := model.ValidateDistinctValueSpec(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	result, err := provider.DistinctValues(r.Context(), spec)
	if err != nil {
		app.writeProviderError(w, "discover filter values", err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}
