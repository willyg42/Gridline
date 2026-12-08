package server

import (
	"encoding/json"
	"net/http"

	"github.com/willyg42/gridline/internal/model"
)

func (app application) handleColumnStatistics(w http.ResponseWriter, r *http.Request) {
	base, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	provider, ok := base.(model.TableColumnStatistician)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "column statistics are not enabled for this data provider"})
		return
	}
	var spec model.ColumnStatisticsSpec
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024))
	if err := decoder.Decode(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "column statistics require a valid JSON specification"})
		return
	}
	if err := model.ValidateColumnStatisticsSpec(&spec); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	result, err := provider.ColumnStatistics(r.Context(), spec)
	if err != nil {
		app.writeProviderError(w, "compute column statistics", err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}
