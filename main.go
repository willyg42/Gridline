package main

import (
	"context"
	"embed"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"
)

//go:embed web/*
var webFiles embed.FS

// gridlineRuntime is everything a front end (the local web server or the
// desktop window) needs to serve the application.
type gridlineRuntime struct {
	handler http.Handler
	manager *connectionManager
	logger  *slog.Logger
	mode    string
	managed bool
}

// desktopRunner is set by desktop.go in builds made with the desktop tag. It
// shows the application in a native window instead of listening on a port.
var desktopRunner func(gridlineRuntime) error

func newRuntime(logger *slog.Logger) (gridlineRuntime, error) {
	provider, mode, err := providerFromEnvironment()
	if err != nil {
		return gridlineRuntime{}, err
	}
	if configurable, ok := provider.(interface{ SetLogger(*slog.Logger) }); ok {
		configurable.SetLogger(logger)
	}
	// Environment-configured Snowflake deployments (for example Snowpark
	// Container Services) are managed: their connection is fixed. Everything
	// else is local-first and lets the browser connect to any Snowflake account.
	managed := mode == "snowflake"
	info := connectionInfo{State: "demo", Managed: managed}
	if managed {
		info.State = "connected"
	}
	var profiles *profileStore
	if !managed {
		profiles = openProfileStore(logger)
	}
	manager := newConnectionManager(provider, info, profiles)
	app := application{connections: manager, logger: logger, aggregates: newAggregateResultCache()}
	return gridlineRuntime{handler: app.routes(), manager: manager, logger: logger, mode: mode, managed: managed}, nil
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
		closeProvider(runtime.manager.Provider())
		return
	}
	manager, mode, managed := runtime.manager, runtime.mode, runtime.managed

	address := listenAddress(managed)
	handler := runtime.handler
	if isLoopbackListen(address) {
		handler = localGuard(strings.Split(os.Getenv("GRIDLINE_ALLOWED_HOSTS"), ","), handler)
	}
	server := &http.Server{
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
		serverErrors <- server.Serve(listener)
	}()
	if !managed && isLoopbackListen(address) && envOr("GRIDLINE_OPEN_BROWSER", "true") != "false" {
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
		if err := server.Shutdown(shutdownContext); err != nil {
			logger.Error("graceful shutdown failed", "error", err)
		}
	}
	closeProvider(manager.Provider())
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
