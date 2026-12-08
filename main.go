package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/willyg42/gridline/internal/server"
	"github.com/willyg42/gridline/internal/snowflake"
)

// desktopRunner is set by main_desktop.go in builds made with the desktop tag. It
// shows the application in a native window instead of listening on a port.
var desktopRunner func(server.Runtime) error

func newRuntime(logger *slog.Logger) (server.Runtime, error) {
	caller, err := callerIdentityFromEnv()
	if err != nil {
		return server.Runtime{}, err
	}
	options, err := sharedStateOptionsFromEnv(caller)
	if err != nil {
		return server.Runtime{}, err
	}
	if caller {
		// Hosted caller's rights: no shared connection; each person's queries
		// run under their own Snowflake identity.
		settings, err := snowflakeSettingsFromEnv()
		if err != nil {
			return server.Runtime{}, err
		}
		access, err := snowflake.NewCallerAccess(settings)
		if err != nil {
			return server.Runtime{}, err
		}
		return server.NewCallerRuntime(access, logger, options...), nil
	}
	provider, mode, err := providerFromEnvironment()
	if err != nil {
		return server.Runtime{}, err
	}
	// Environment-configured Snowflake deployments (for example Snowpark
	// Container Services) are managed: their connection is fixed. Everything
	// else is local-first and lets the browser connect to any Snowflake account.
	managed := mode == "snowflake"
	var profiles *server.ProfileStore
	if !managed {
		profiles = openProfileStore(logger)
	}
	return server.NewRuntime(provider, mode, managed, profiles, logger, options...), nil
}

func main() {
	if handleVersionFlag(os.Args[1:]) {
		return
	}
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	runtime, err := newRuntime(logger)
	if err != nil {
		logger.Error("data provider configuration failed", "error", err)
		os.Exit(1)
	}
	if desktopRunner != nil {
		if err := desktopRunner(runtime); err != nil {
			logger.Error("desktop window failed", "error", err)
			os.Exit(1)
		}
		runtime.Close()
		return
	}
	mode, managed := runtime.Mode, runtime.Managed

	address := listenAddress(managed)
	handler := runtime.Handler
	if server.IsLoopbackListen(address) {
		handler = server.LocalGuard(strings.Split(os.Getenv("GRIDLINE_ALLOWED_HOSTS"), ","), handler)
	}
	httpServer := &http.Server{
		Addr:              address,
		Handler:           handler,
		ReadTimeout:       30 * time.Second,
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      6 * time.Minute,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}
	listener, err := net.Listen("tcp", address)
	if err != nil {
		logger.Error("could not listen", "address", address, "error", err)
		os.Exit(1)
	}
	logger.Info("Gridline starting", "version", version, "address", address, "data_mode", mode, "managed", managed)
	serverErrors := make(chan error, 1)
	go func() {
		serverErrors <- httpServer.Serve(listener)
	}()
	if !managed && server.IsLoopbackListen(address) && envOr("GRIDLINE_OPEN_BROWSER", "true") != "false" {
		openBrowser("http://" + browserHost(listener.Addr()))
	}

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	select {
	case err := <-serverErrors:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("server stopped", "error", err)
			os.Exit(1)
		}
	case received := <-stop:
		logger.Info("shutdown requested", "signal", received.String())
		shutdownContext, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(shutdownContext); err != nil {
			logger.Error("graceful shutdown failed", "error", err)
		}
	}
	runtime.Close()
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
