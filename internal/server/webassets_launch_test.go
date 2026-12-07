package server

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWebHandlerServesEmbeddedFilesByDefault(t *testing.T) {
	t.Setenv("GRIDLINE_WEB_DIR", "")
	recorder := httptest.NewRecorder()
	webHandler().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/app.js", nil))
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d", recorder.Code)
	}
	if got := recorder.Header().Get("Cache-Control"); got == "no-store" {
		t.Fatalf("embedded assets must be cacheable (with revalidation), got %q", got)
	}
}

func TestWebHandlerServesFromDiskInDevelopment(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "probe.txt"), []byte("from disk"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("GRIDLINE_WEB_DIR", dir)
	recorder := httptest.NewRecorder()
	webHandler().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/probe.txt", nil))
	body, _ := io.ReadAll(recorder.Result().Body)
	if recorder.Code != http.StatusOK || !strings.Contains(string(body), "from disk") {
		t.Fatalf("status=%d body=%q", recorder.Code, body)
	}
	if got := recorder.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("development assets must not be cached, got %q", got)
	}
}
