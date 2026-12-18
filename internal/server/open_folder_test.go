package server

import (
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestFolderCommandPerSystem(t *testing.T) {
	for goos, want := range map[string]string{"windows": "explorer", "darwin": "open", "linux": "xdg-open"} {
		if name, args := folderCommand(goos, "/logs"); name != want || len(args) != 1 || args[0] != "/logs" {
			t.Errorf("%s: %s %v", goos, name, args)
		}
	}
}

func TestOpenLogFolderEndpoint(t *testing.T) {
	app := application{logger: slog.New(slog.NewTextHandler(io.Discard, nil)), supportMode: "demo"}
	post := func() int {
		rec := httptest.NewRecorder()
		app.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/open-log-folder", nil))
		return rec.Code
	}
	if code := post(); code != http.StatusNotFound {
		t.Fatalf("without local logging it must be off, got %d", code)
	}

	dir := t.TempDir()
	var opened []string
	app.support = &supportInfo{logDir: dir, openFolder: func(path string) error { opened = append(opened, path); return nil }}
	if code := post(); code != http.StatusNoContent || len(opened) != 1 || opened[0] != dir {
		t.Fatalf("code %d, opened %v", code, opened)
	}

	app.support.openFolder = func(string) error { return errors.New("no file manager") }
	if code := post(); code != http.StatusInternalServerError {
		t.Fatalf("a failure to open must be reported, got %d", code)
	}

	app.support = &supportInfo{logDir: dir + "-missing", openFolder: func(string) error { t.Fatal("must not open a missing folder"); return nil }}
	if code := post(); code != http.StatusNotFound {
		t.Fatalf("a missing folder is a 404, got %d", code)
	}

	app.support = &supportInfo{openFolder: func(string) error { t.Fatal("no folder, no open"); return nil }}
	if code := post(); code != http.StatusNotFound {
		t.Fatalf("no log folder is a 404, got %d", code)
	}

	// The page cannot choose the folder: a request body or query is ignored.
	opened = nil
	app.support = &supportInfo{logDir: dir, openFolder: func(path string) error { opened = append(opened, path); return nil }}
	rec := httptest.NewRecorder()
	app.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/open-log-folder?dir=C:/Windows", nil))
	if len(opened) != 1 || opened[0] != dir {
		t.Fatalf("opened %v", opened)
	}
}
