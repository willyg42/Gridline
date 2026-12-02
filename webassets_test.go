package main

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"testing/fstest"
)

const testIndex = `<!doctype html><html><head>
<link rel="stylesheet" href="/styles.css?v=old">
<script src="/app.js" defer></script>
<script src="/missing.js?v=keep" defer></script>
<a href="/not-an-asset.html">x</a>
</head></html>`

func testFiles(css, js string) fstest.MapFS {
	return fstest.MapFS{
		"index.html": {Data: []byte(testIndex)},
		"styles.css": {Data: []byte(css)},
		"app.js":     {Data: []byte(js)},
	}
}

func fetchIndex(t *testing.T, handler http.Handler) string {
	t.Helper()
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/", nil))
	if recorder.Code != 200 {
		t.Fatalf("status = %d", recorder.Code)
	}
	if got := recorder.Header().Get("Cache-Control"); got != "no-cache" {
		t.Fatalf("index.html must always be revalidated, got %q", got)
	}
	return recorder.Body.String()
}

func TestIndexAssetsCarryContentHashes(t *testing.T) {
	first := fetchIndex(t, newWebHandler(testFiles("a{}", "one"), false))
	hashed := regexp.MustCompile(`(styles\.css|app\.js)\?v=[0-9a-f]{10}"`)
	if len(hashed.FindAllString(first, -1)) != 2 {
		t.Fatalf("scripts and styles must be versioned by content hash:\n%s", first)
	}
	if strings.Contains(first, "v=old") {
		t.Fatal("hand-written version strings must be replaced")
	}
	if !strings.Contains(first, `/missing.js?v=keep`) || !strings.Contains(first, `/not-an-asset.html"`) {
		t.Fatalf("references that cannot be hashed must be left alone:\n%s", first)
	}

	again := fetchIndex(t, newWebHandler(testFiles("a{}", "one"), false))
	if first != again {
		t.Fatal("identical content must produce identical URLs")
	}
	changed := fetchIndex(t, newWebHandler(testFiles("a{}", "two"), false))
	if first == changed {
		t.Fatal("changed content must produce a new URL")
	}
}

func TestVersionedAssetsAreImmutableAndUnversionedAreNot(t *testing.T) {
	handler := newWebHandler(testFiles("a{}", "one"), false)
	versioned := httptest.NewRecorder()
	handler.ServeHTTP(versioned, httptest.NewRequest(http.MethodGet, "/app.js?v=abc", nil))
	if versioned.Code != 200 || versioned.Header().Get("Cache-Control") != "public, max-age=31536000, immutable" {
		t.Fatalf("status=%d cache=%q", versioned.Code, versioned.Header().Get("Cache-Control"))
	}
	plain := httptest.NewRecorder()
	handler.ServeHTTP(plain, httptest.NewRequest(http.MethodGet, "/app.js", nil))
	if plain.Code != 200 || plain.Header().Get("Cache-Control") != "" {
		t.Fatalf("status=%d cache=%q", plain.Code, plain.Header().Get("Cache-Control"))
	}
	missing := httptest.NewRecorder()
	handler.ServeHTTP(missing, httptest.NewRequest(http.MethodGet, "/nope.js", nil))
	if missing.Code != http.StatusNotFound {
		t.Fatalf("missing file status = %d", missing.Code)
	}
}

func TestDevelopmentModeNeverCachesAndRehashes(t *testing.T) {
	dir := t.TempDir()
	write := func(name, content string) {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write("index.html", `<script src="/app.js"></script>`)
	write("app.js", "one")
	handler := newWebHandler(os.DirFS(dir), true)

	index := func() string {
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/", nil))
		if got := recorder.Header().Get("Cache-Control"); got != "no-store" {
			t.Fatalf("development index cache = %q", got)
		}
		return recorder.Body.String()
	}
	before := index()
	write("app.js", "two")
	if after := index(); after == before {
		t.Fatal("editing a file in development must change its URL without a restart")
	}
	asset := httptest.NewRecorder()
	handler.ServeHTTP(asset, httptest.NewRequest(http.MethodGet, "/app.js?v=whatever", nil))
	if asset.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("development assets must not be cached, got %q", asset.Header().Get("Cache-Control"))
	}
}

func TestEmbeddedIndexReferencesOnlyExistingHashedFiles(t *testing.T) {
	t.Setenv("GRIDLINE_WEB_DIR", "")
	handler := webHandler()
	html := fetchIndex(t, handler)
	references := assetReference.FindAllStringSubmatch(html, -1)
	if len(references) < 10 {
		t.Fatalf("expected the page's scripts and stylesheet, found %d", len(references))
	}
	for _, reference := range references {
		if !strings.Contains(reference[0], "?v=") {
			t.Errorf("%s is not versioned (does the file exist?)", reference[0])
		}
	}
	// Fetch one of the versioned URLs the way a browser would.
	url := strings.Trim(strings.TrimPrefix(references[0][0], references[0][1]+"="), `"`)
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, url, nil))
	if recorder.Code != 200 {
		t.Fatalf("GET %s = %d", url, recorder.Code)
	}
}
