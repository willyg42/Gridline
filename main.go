package main

import (
	"context"
	"errors"
	"io"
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

// supportLogs keeps recent log lines for the support bundle.
var supportLogs *server.LogBuffer

func newRuntime(logger *slog.Logger) (server.Runtime, error) {
	caller, err := callerIdentityFromEnv()
	if err != nil {
		return server.Runtime{}, err
	}
	if demoHosted() {
		return newDemoHostedRuntime(logger)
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
		return server.NewCallerRuntime(access, logger, append(options, server.WithVersion(version))...), nil
	}
	options = append(options, server.WithVersion(version))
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
	if !managed {
		if path, err := server.DefaultSpendPath(); err != nil {
			logger.Warn("spend tracking is kept in this browser only: no user config directory", "error", err)
		} else {
			options = append(options, server.WithSpendLedger(path))
		}
		if path, err := server.DefaultHistoryPath(); err != nil {
			logger.Warn("the query history clears when the page closes: no user config directory", "error", err)
		} else {
			options = append(options, server.WithQueryHistory(path))
		}
		if path, folder, err := server.DefaultSchedulePaths(); err != nil {
			logger.Warn("scheduled exports are off: no user config directory", "error", err)
		} else {
			options = append(options, server.WithExportSchedules(path, folder))
			if mailPath, err := server.DefaultMailPath(); err == nil {
				options = append(options, server.WithMailServer(mailPath, profiles))
			}
		}
	}
	if !managed && supportLogs != nil {
		logDir := ""
		if dir, err := server.DefaultLogDir(); err == nil {
			if runLog, err := server.OpenRunLog(dir); err != nil {
				logger.Warn("the run log file could not be opened; logs stay in memory", "error", err)
			} else {
				supportLogs.Tee(runLog)
				logDir = dir
			}
		}
		options = append(options, server.WithSupportBundle(version, supportLogs, logDir))
	}
	return server.NewRuntime(provider, mode, managed, profiles, logger, options...), nil
}

func main() {
	if handleVersionFlag(os.Args[1:]) {
		return
	}
	supportLogs = server.NewLogBuffer(0)
	// The buffer comes first so a failing console never stops the lines being kept.
	logger := slog.New(slog.NewJSONHandler(io.MultiWriter(supportLogs, os.Stdout), nil))
	runtime, err := newRuntime(logger)
	if err != nil {
		logger.Error("data provider configuration failed", "error", err)
		os.Exit(1)
	}
	if err := runtime.RecordStart(version); err != nil {
		logger.Error("startup stopped", "error", err)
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
	// The hosted demo is for this computer only, so it listens and asks for its
	// token as a local run does.
	mode, managed := runtime.Mode, runtime.Managed && !demoHosted()

	address := listenAddress(managed)
	if demoHosted() && !server.IsLoopbackListen(address) {
		logger.Error("GRIDLINE_DEMO_HOSTED lets anyone choose who to be, so it runs only on this computer: listen on 127.0.0.1", "address", address)
		os.Exit(1)
	}
	handler := runtime.Handler
	// A local server acts as the person who signed in, so it asks for their
	// access token. Deployments with a fixed connection keep their own access
	// layer, and the desktop window above opens no port.
	var access *server.AccessGuard
	tokenFile := ""
	if wantsAccessToken(managed, server.IsLoopbackListen(address), os.Getenv("GRIDLINE_ACCESS_TOKEN")) {
		token, path, err := loadAccessToken(logger)
		if err != nil {
			logger.Error("could not create the access token", "error", err)
			os.Exit(1)
		}
		access, tokenFile = server.NewAccessGuard(token), path
		handler = access.Wrap(handler)
	}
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
	if access != nil {
		base := "http://" + browserHost(listener.Addr())
		announceAccess(os.Stderr, isTerminal(os.Stderr), access, base, tokenFile)
		// A deployment with a fixed connection opens no browser of its own.
		if !managed && envOr("GRIDLINE_OPEN_BROWSER", "true") != "false" {
			link, err := access.LaunchLink(base)
			if err != nil {
				logger.Error("could not open the browser", "error", err)
			} else {
				openBrowser(link)
			}
		}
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
