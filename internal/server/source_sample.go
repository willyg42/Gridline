package server

import (
	"net/http"

	"github.com/willyg42/gridline/internal/model"
)

// handleSourceSample answers with one example value per column of a table, for
// the picker. A provider that cannot sample, or a failed sample, gives an empty
// map: the picker works the same without it.
func (app application) handleSourceSample(w http.ResponseWriter, r *http.Request) {
	samples := map[string]string{}
	if provider, err := app.providerFor(r.Context()); err == nil {
		if sampler, ok := provider.(model.SourceSampleProvider); ok {
			if listed, err := sampler.SourceSample(r.Context(), r.URL.Query().Get("source")); err == nil {
				samples = listed
			} else {
				app.logger.Warn("sample values unavailable", "error", err)
			}
		}
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"samples": samples})
}
