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
	close   func()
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

// NewCallerRuntime builds a hosted application that runs every query as the
// person who sent it (caller's rights). There is no shared service provider:
// each verified person gets their own, opened on first use.
func NewCallerRuntime(source CallerSource, logger *slog.Logger) Runtime {
	if logger == nil {
		logger = slog.Default()
	}
	if configurable, ok := source.(interface{ SetLogger(*slog.Logger) }); ok {
		configurable.SetLogger(logger)
	}
	callers := newCallerIdentity(source, logger)
	people := newPersonProviders(callers.connector())
	manager := newConnectionManager(nil, connectionInfo{State: "connected", Managed: true}, nil)
	app := application{
		connections: manager, logger: logger, aggregates: newAggregateResultCache(),
		identify: callers.resolve, people: people, callers: callers,
	}
	return Runtime{Handler: app.routes(), Manager: manager, Logger: logger, Mode: "snowflake", Managed: true, close: func() {
		people.Close()
		if closer, ok := source.(interface{ Close() error }); ok {
			_ = closer.Close()
		}
	}}
}

// Close releases the runtime's connections.
func (runtime Runtime) Close() {
	if runtime.close != nil {
		runtime.close()
	}
	if runtime.Manager != nil {
		CloseProvider(runtime.Manager.Provider())
	}
}
