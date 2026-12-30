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

	"github.com/willyg42/gridline/internal/instance"
	"github.com/willyg42/gridline/internal/server"
	"github.com/willyg42/gridline/internal/snowflake"
)

// desktopRunner is set by main_desktop.go in builds made with the desktop tag. It
// shows the application in a native window instead of listening on a port.
// ready is called once a second launch would reach the window.
var desktopRunner func(app server.Runtime, minimised bool, ready func()) error

// desktopHandOver, set with it, hands this launch, and the workbook file it
// names, to the window that is already open.
var desktopHandOver func() error

// supportLogs keeps recent log lines for the support bundle.
var supportLogs *server.LogBuffer

// newRuntime builds the application; local options are for a local run only.
func newRuntime(logger *slog.Logger, local ...server.RuntimeOption) (server.Runtime, error) {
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
		options = append(options, local...)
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
		if path, err := server.DefaultTableRulesPath(); err != nil {
			logger.Warn("table rules are off: no user config directory", "error", err)
		} else {
			options = append(options, server.WithLocalTableRules(path))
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
	background := wantsBackground(os.Args[1:])
	if background {
		leaveConsole()
	}
	supportLogs = server.NewLogBuffer(0)
	// The buffer comes first so a failing console never stops the lines being kept.
	logger := slog.New(slog.NewJSONHandler(io.MultiWriter(supportLogs, os.Stdout), nil))
	// Before anything of the person's is opened: a second Gridline would run
	// their schedules twice.
	var lock *instance.Lock
	if localRun() && os.Getenv("GRIDLINE_DESKTOP_SELF_TEST") != "1" {
		var err error
		if lock, err = takeInstance(logger); err != nil {
			os.Exit(goToRunning(logger, os.Stderr, background))
		}
	}
	quit := make(chan struct{}, 1)
	var local []server.RuntimeOption
	var listener net.Listener
	switch {
	case !localRun():
	case desktopRunner != nil:
		local = append(local, signInStartOption(logger, background, true, nil))
	default:
		// The port first: with it taken, a due schedule would run and be cut short.
		address := listenAddress(false)
		var err error
		if listener, err = net.Listen("tcp", address); err != nil {
			logger.Error("could not listen", "address", address, "error", err)
			os.Exit(1)
		}
		if server.IsLoopbackListen(address) {
			local = append(local, signInStartOption(logger, background, false, func() {
				select {
				case quit <- struct{}{}:
				default:
				}
			}))
		}
	}
	runtime, err := newRuntime(logger, local...)
	if err != nil {
		logger.Error("data provider configuration failed", "error", err)
		os.Exit(1)
	}
	if err := runtime.RecordStart(version); err != nil {
		logger.Error("startup stopped", "error", err)
		os.Exit(1)
	}
	if desktopRunner != nil {
		ready := func() { announce(logger, lock, instance.Running{Window: true}) }
		if err := desktopRunner(runtime, background, ready); err != nil {
			logger.Error("desktop window failed", "error", err)
			os.Exit(1)
		}
		runtime.Close()
		releaseInstance(lock)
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
	if listener == nil {
		if listener, err = net.Listen("tcp", address); err != nil {
			logger.Error("could not listen", "address", address, "error", err)
			os.Exit(1)
		}
	}
	logger.Info("Gridline starting", "version", version, "address", address, "data_mode", mode, "managed", managed)
	serverErrors := make(chan error, 1)
	go func() {
		serverErrors <- httpServer.Serve(listener)
	}()
	base := "http://" + browserHost(listener.Addr())
	announce(logger, lock, instance.Running{Address: base})
	if access != nil && !background {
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
	shutDown := func() {
		shutdownContext, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		if err := httpServer.Shutdown(shutdownContext); err != nil {
			logger.Error("graceful shutdown failed", "error", err)
		}
	}
	select {
	case err := <-serverErrors:
		if err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("server stopped", "error", err)
			os.Exit(1)
		}
	case received := <-stop:
		logger.Info("shutdown requested", "signal", received.String())
		shutDown()
	case <-quit:
		logger.Info("shutdown requested", "from", "the page")
		shutDown()
	}
	runtime.Close()
	releaseInstance(lock)
}

func envOr(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}
