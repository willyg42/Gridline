package server

import (
	"net/http"

	"github.com/willyg42/gridline/internal/model"
)

// handleConnectionChoices lists the warehouses and roles the connected person
// can use, for the connect form's suggestions. With nothing connected, or a
// provider that cannot list them, it answers with empty lists.
func (app application) handleConnectionChoices(w http.ResponseWriter, r *http.Request) {
	choices := model.ConnectionChoices{Warehouses: []string{}, Roles: []string{}}
	// A hosted deployment's connection cannot be changed from the browser, so its
	// warehouse and role names are not offered to it.
	managed := app.connections != nil && app.connections.Info().Managed
	if managed {
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, choices)
		return
	}
	if provider, err := app.providerFor(r.Context()); err == nil {
		if lister, ok := provider.(model.ConnectionChoicesProvider); ok {
			if listed, err := lister.ConnectionChoices(r.Context()); err == nil {
				choices = listed
			}
		}
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, choices)
}
