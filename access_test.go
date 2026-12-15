package main

import (
	"bytes"
	"io"
	"log/slog"
	"os"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/server"
)

func TestLoadAccessTokenIsKeptBetweenRuns(t *testing.T) {
	folder := t.TempDir()
	for _, name := range []string{"APPDATA", "XDG_CONFIG_HOME", "HOME"} {
		t.Setenv(name, folder)
	}
	t.Setenv("GRIDLINE_ACCESS_TOKEN", "")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	first, path, err := loadAccessToken(logger)
	if err != nil || len(first) < minimumAccessToken || !strings.HasPrefix(path, folder) {
		t.Fatalf("token %q path %q error %v", first, path, err)
	}
	if second, _, err := loadAccessToken(logger); err != nil || second != first {
		t.Fatalf("a restart changed the token: %v", err)
	}
	if info, err := os.Stat(path); err != nil || info.Size() == 0 {
		t.Fatalf("token file: %v", err)
	}
	t.Setenv("GRIDLINE_ACCESS_TOKEN", "short")
	if _, _, err := loadAccessToken(logger); err == nil {
		t.Fatal("a short token must be refused")
	}
}

func TestAnnounceAccessKeepsTheTokenOutOfLogs(t *testing.T) {
	guard := server.NewAccessGuard("secret-token-value")
	var console, redirected bytes.Buffer
	announceAccess(&console, true, guard, "http://127.0.0.1:8080", "file")
	announceAccess(&redirected, false, guard, "http://127.0.0.1:8080", "file")
	if !strings.Contains(console.String(), "secret-token-value") || strings.Contains(redirected.String(), "secret-token-value") {
		t.Fatalf("console %q redirected %q", console.String(), redirected.String())
	}
}
