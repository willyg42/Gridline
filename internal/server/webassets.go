package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"html"
	"io/fs"
	"net/http"
	"os"
	"path"
	"regexp"
	"sync"

	"github.com/willyg42/gridline/web"
)

// webFileSystem returns the frontend files. By default they are the copies
// embedded in the binary. Setting GRIDLINE_WEB_DIR serves them from disk
// instead, so editing web/ takes effect on a browser refresh with no rebuild.
func webFileSystem() fs.FS {
	if dir := os.Getenv("GRIDLINE_WEB_DIR"); dir != "" {
		return os.DirFS(dir)
	}
	return web.Files
}

func webHandler() http.Handler {
	return newWebHandler(webFileSystem(), os.Getenv("GRIDLINE_WEB_DIR") != "")
}

// assetReference matches a local script or stylesheet reference in index.html,
// with or without a version query string.
var assetReference = regexp.MustCompile(`(src|href)="(/[A-Za-z0-9._-]+\.(?:js|css))(?:\?v=[^"]*)?"`)

// webAssets serves the frontend. index.html is rewritten on the fly so every
// script and stylesheet URL carries a hash of that file's content. A changed
// file therefore gets a new URL and can be cached forever; nothing has to be
// versioned by hand.
type webAssets struct {
	files   fs.FS
	server  http.Handler
	develop bool

	mu     sync.Mutex
	hashes map[string]string
}

func newWebHandler(files fs.FS, develop bool) http.Handler {
	return &webAssets{files: files, server: http.FileServer(http.FS(files)), develop: develop, hashes: make(map[string]string)}
}

// hash returns a short content hash for a served file. In development the
// files change under the server, so nothing is remembered.
func (assets *webAssets) hash(name string) string {
	if !assets.develop {
		assets.mu.Lock()
		cached, ok := assets.hashes[name]
		assets.mu.Unlock()
		if ok {
			return cached
		}
	}
	data, err := fs.ReadFile(assets.files, name[1:])
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(data)
	short := hex.EncodeToString(sum[:])[:10]
	if !assets.develop {
		assets.mu.Lock()
		assets.hashes[name] = short
		assets.mu.Unlock()
	}
	return short
}

func (assets *webAssets) versionedIndex() ([]byte, error) {
	index, err := fs.ReadFile(assets.files, "index.html")
	if err != nil {
		return nil, err
	}
	return assetReference.ReplaceAllFunc(index, func(match []byte) []byte {
		parts := assetReference.FindSubmatch(match)
		attribute, name := string(parts[1]), string(parts[2])
		version := assets.hash(name)
		if version == "" {
			return match
		}
		return []byte(attribute + `="` + name + `?v=` + version + `"`)
	}), nil
}

// pageHead is where the page's own facts go, before anything that reads them.
var pageHead = []byte("<head>")

// personInPage names the person the page is for, so the browser keeps what it
// remembers apart for each one (web/browser-scope.js). A page for everybody, as
// a local run or a deployment with one identity serves, names nobody.
func personInPage(index []byte, person string) []byte {
	if person == "" || person == localPrincipalID {
		return index
	}
	meta := `<head><meta name="gridline-person" content="` + html.EscapeString(person) + `">`
	return bytes.Replace(index, pageHead, []byte(meta), 1)
}

func (assets *webAssets) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	cleaned := path.Clean(r.URL.Path)
	if cleaned == "/" || cleaned == "/index.html" {
		index, err := assets.versionedIndex()
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		// The page must always be revalidated: it is what points at the current
		// asset hashes.
		w.Header().Set("Cache-Control", "no-cache")
		person := principalFrom(r.Context()).ID
		index = personInPage(index, person)
		if assets.develop || person != localPrincipalID {
			// One person's page is never kept to be shown to the next.
			w.Header().Set("Cache-Control", "no-store")
		}
		if r.Method != http.MethodHead {
			_, _ = w.Write(index)
		}
		return
	}
	switch {
	case assets.develop:
		// Development: never let the browser cache a stale script or stylesheet.
		w.Header().Set("Cache-Control", "no-store")
	case r.URL.Query().Get("v") != "":
		// The URL changes whenever the content does, so this copy is immutable.
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
	default:
		// Files that other scripts import by relative path (the ES modules under
		// app/) cannot carry a hash in their URL. Let the browser keep a copy but
		// make it revalidate every time, so an upgrade is never served stale.
		// The embedded files have no modification time, so supply the validator.
		if version := assets.hash(cleaned); version != "" {
			etag := `"` + version + `"`
			w.Header().Set("ETag", etag)
			w.Header().Set("Cache-Control", "no-cache")
			if r.Header.Get("If-None-Match") == etag {
				w.WriteHeader(http.StatusNotModified)
				return
			}
		}
	}
	assets.server.ServeHTTP(w, r)
}
