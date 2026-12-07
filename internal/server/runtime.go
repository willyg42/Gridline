package server

import (
	"log/slog"
	"net/http"

	"github.com/willyg42/gridline/internal/model"
)

// Runtime is everything a front end (the local web server or the
// desktop window) needs to serve the application.
type Runtime struct {
	Handler http.Handler
	Manager *connectionManager
	Logger  *slog.Logger
	Mode    string
	Managed bool
}

// NewRuntime builds the HTTP application around a data provider.
func NewRuntime(provider model.TableProvider, mode string, managed bool, profiles *ProfileStore, logger *slog.Logger) Runtime {
	if configurable, ok := provider.(interface{ SetLogger(*slog.Logger) }); ok {
		configurable.SetLogger(logger)
	}
	info := connectionInfo{State: "demo", Managed: managed}
	if managed {
		info.State = "connected"
	}
	manager := newConnectionManager(provider, info, profiles)
	app := application{connections: manager, logger: logger, aggregates: newAggregateResultCache()}
	return Runtime{Handler: app.routes(), Manager: manager, Logger: logger, Mode: mode, Managed: managed}
}
