package server

import (
	"net/http"

	"github.com/willyg42/gridline/internal/model"
)

func (app application) handleSourceInfo(w http.ResponseWriter, r *http.Request) {
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	describer, ok := provider.(model.SourceInfoProvider)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "source information is not enabled"})
		return
	}
	info, err := describer.SourceInfo(r.Context(), r.URL.Query().Get("source"))
	if err != nil {
		app.writeProviderError(w, "describe source", err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, info)
}
