package main

import (
	"fmt"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"runtime"

	"github.com/willyg42/gridline/internal/server"
)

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

func openProfileStore(logger *slog.Logger) *server.ProfileStore {
	path, err := server.DefaultProfilePath()
	if err != nil {
		logger.Warn("saved connections disabled: no user config directory", "error", err)
		return nil
	}
	secrets, err := server.OpenOSKeyring()
	if err != nil {
		logger.Warn("this computer has no password store Gridline can use; connection secrets will not be saved", "error", err)
		secrets = nil
	}
	return server.NewProfileStore(path, secrets)
}
