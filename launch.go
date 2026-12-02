package main

import (
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"runtime"
)

// webFileSystem returns the frontend files. By default they are the copies
// embedded in the binary. Setting GRIDLINE_WEB_DIR serves them from disk
// instead, so editing web/ takes effect on a browser refresh with no rebuild.
func webFileSystem() fs.FS {
	if dir := os.Getenv("GRIDLINE_WEB_DIR"); dir != "" {
		return os.DirFS(dir)
	}
	content, err := fs.Sub(webFiles, "web")
	if err != nil {
		panic(err)
	}
	return content
}

func webHandler() http.Handler {
	files := http.FileServer(http.FS(webFileSystem()))
	if os.Getenv("GRIDLINE_WEB_DIR") == "" {
		return files
	}
	// Development: never let the browser cache a stale script or stylesheet.
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		files.ServeHTTP(w, r)
	})
}

// version is set at build time: -ldflags "-X main.version=v0.1.0".
var version = "dev"

// wantsVersion reports whether the arguments ask for the version.
func wantsVersion(args []string) bool {
	for _, arg := range args {
		if arg == "--version" || arg == "-version" || arg == "version" {
			return true
		}
	}
	return false
}

// handleVersionFlag prints the version and reports whether the process should exit.
func handleVersionFlag(args []string) bool {
	if !wantsVersion(args) {
		return false
	}
	fmt.Println("gridline", version)
	return true
}

// listenAddress picks where to listen. Local-first runs bind to the loopback
// interface only, so credentials typed into the connection form are never
// reachable from the network. GRIDLINE_LISTEN_ADDR overrides this (containers
// set it to 0.0.0.0:8080); environment-managed deployments keep the historical
// ":PORT" behavior.
func listenAddress(managed bool) string {
	if address := os.Getenv("GRIDLINE_LISTEN_ADDR"); address != "" {
		return address
	}
	port := envOr("PORT", "8080")
	if managed {
		return ":" + port
	}
	return "127.0.0.1:" + port
}

func browserHost(address net.Addr) string {
	host, port, err := net.SplitHostPort(address.String())
	if err != nil {
		return address.String()
	}
	if host == "" || host == "::" || host == "0.0.0.0" || host == "::1" {
		host = "127.0.0.1"
	}
	return net.JoinHostPort(host, port)
}

func openBrowser(url string) {
	var command *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		command = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	case "darwin":
		command = exec.Command("open", url)
	default:
		command = exec.Command("xdg-open", url)
	}
	_ = command.Start()
}

func openProfileStore(logger *slog.Logger) *profileStore {
	path, err := defaultProfilePath()
	if err != nil {
		logger.Warn("saved connections disabled: no user config directory", "error", err)
		return nil
	}
	secrets, err := openOSKeyring()
	if err != nil {
		logger.Warn("no operating-system credential store; connection secrets will not be saved", "error", err)
		secrets = nil
	}
	return newProfileStore(path, secrets)
}
