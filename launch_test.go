package main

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
	webHandler().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/index.html", nil))
	if recorder.Code != http.StatusOK && recorder.Code != http.StatusMovedPermanently {
		t.Fatalf("status = %d", recorder.Code)
	}
	if got := recorder.Header().Get("Cache-Control"); got != "" {
		t.Fatalf("embedded assets must not set no-store, got %q", got)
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

func TestVersionFlag(t *testing.T) {
	if !handleVersionFlag([]string{"--version"}) || handleVersionFlag([]string{"--other"}) {
		t.Fatal("version flag detection is wrong")
	}
}

func TestBrowserHost(t *testing.T) {
	cases := map[string]string{"127.0.0.1:8080": "127.0.0.1:8080", "[::]:9000": "127.0.0.1:9000", "0.0.0.0:80": "127.0.0.1:80"}
	for input, want := range cases {
		listener := fakeAddr(input)
		if got := browserHost(listener); got != want {
			t.Errorf("browserHost(%q) = %q; want %q", input, got, want)
		}
	}
}

type fakeAddr string

func (addr fakeAddr) Network() string { return "tcp" }
func (addr fakeAddr) String() string  { return string(addr) }
