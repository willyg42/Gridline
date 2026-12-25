package main

import (
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/willyg42/gridline/internal/server"
)

// wantsAccessToken says whether the server asks for an access token: always
// on a local server on this computer, and on a deployment with a fixed
// connection when GRIDLINE_ACCESS_TOKEN is set, as a script running one on
// this computer would set it. Otherwise a deployment keeps its own access
// layer.
func wantsAccessToken(managed, loopback bool, explicit string) bool {
	if strings.TrimSpace(explicit) != "" {
		return true
	}
	return !managed && loopback
}

// minimumAccessToken is the shortest token GRIDLINE_ACCESS_TOKEN may set.
const minimumAccessToken = 16

// loadAccessToken returns the local server's access token and, when it is kept
// on disk, the file holding it. GRIDLINE_ACCESS_TOKEN sets one for scripts.
// Otherwise it is created once in the person's configuration folder, so a
// browser that was let in stays in after a restart.
func loadAccessToken(logger *slog.Logger) (string, string, error) {
	if token := strings.TrimSpace(os.Getenv("GRIDLINE_ACCESS_TOKEN")); token != "" {
		if len(token) < minimumAccessToken {
			return "", "", fmt.Errorf("GRIDLINE_ACCESS_TOKEN must be at least %d characters", minimumAccessToken)
		}
		return token, "", nil
	}
	path := ""
	if profiles, err := server.DefaultProfilePath(); err == nil {
		path = filepath.Join(filepath.Dir(profiles), "access-token")
		if saved, err := os.ReadFile(path); err == nil && len(strings.TrimSpace(string(saved))) >= minimumAccessToken {
			return strings.TrimSpace(string(saved)), path, nil
		}
	}
	token, err := server.NewAccessToken()
	if err != nil {
		return "", "", err
	}
	if path != "" {
		if err := writePrivateFile(path, token); err != nil {
			// The server still works; browsers are asked again after a restart.
			logger.Warn("could not save the access token", "error", err)
			path = ""
		}
	}
	return token, path, nil
}

func writePrivateFile(path, content string) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	// Remove first so an existing file cannot keep wider permissions.
	if err := os.Remove(path); err != nil && !os.IsNotExist(err) {
		return err
	}
	return os.WriteFile(path, []byte(content+"\n"), 0o600)
}

// announceAccess tells the person who started the server how to get in. The
// link holds the token, so it goes to a console and never into a log file.
func announceAccess(console io.Writer, interactive bool, guard *server.AccessGuard, base, tokenFile string) {
	switch {
	case interactive:
		fmt.Fprintf(console, "\nOpen Gridline: %s\n\n", guard.Link(base))
	case tokenFile != "":
		fmt.Fprintf(console, "Open %s/?token= followed by the contents of %s\n", base, tokenFile)
	default:
		fmt.Fprintf(console, "Open %s through the link Gridline opens in your browser\n", base)
	}
}

func isTerminal(file *os.File) bool {
	info, err := file.Stat()
	return err == nil && info.Mode()&os.ModeCharDevice != 0
}
