package server

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

// launchCodeLifetime is how long the link used to open a browser stays valid.
const launchCodeLifetime = 2 * time.Minute

// AccessGuard requires an access token on a local server. LocalGuard stops
// other web sites; this stops other people and programs on the same computer,
// which can reach a loopback port but cannot read this person's files.
//
// A browser gets in once through a link and keeps a cookie afterwards. Scripts
// may send the token as a bearer token instead.
type AccessGuard struct {
	token string
	now   func() time.Time

	mu    sync.Mutex
	codes map[string]time.Time // single-use launch codes and when they expire
}

// NewAccessGuard guards a server with token.
func NewAccessGuard(token string) *AccessGuard {
	return &AccessGuard{token: token, now: time.Now, codes: map[string]time.Time{}}
}

// NewAccessToken returns a random token.
func NewAccessToken() (string, error) {
	value := make([]byte, 32)
	if _, err := rand.Read(value); err != nil {
		return "", err
	}
	return hex.EncodeToString(value), nil
}

// Link is the lasting address that lets a browser in, for showing to the person
// who started the server.
func (guard *AccessGuard) Link(base string) string { return base + "/?token=" + guard.token }

// LaunchLink is an address that lets a browser in once. A command line can be
// visible to other users, so the browser is opened with this and not the token.
func (guard *AccessGuard) LaunchLink(base string) (string, error) {
	code, err := NewAccessToken()
	if err != nil {
		return "", err
	}
	guard.mu.Lock()
	defer guard.mu.Unlock()
	guard.codes[code] = guard.now().Add(launchCodeLifetime)
	return base + "/?start=" + code, nil
}

func (guard *AccessGuard) redeem(code string) bool {
	guard.mu.Lock()
	defer guard.mu.Unlock()
	expires, found := guard.codes[code]
	delete(guard.codes, code)
	return found && guard.now().Before(expires)
}

func (guard *AccessGuard) matches(value string) bool {
	return guard.token != "" && subtle.ConstantTimeCompare([]byte(value), []byte(guard.token)) == 1
}

// LaunchPath is where a second start asks the server that runs for a link to
// open the browser with. It needs the token itself: a browser's cookie will not do.
const LaunchPath = "/api/v1/launch-link"

func bearerToken(r *http.Request) string {
	token, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	return token
}

// Wrap lets a request through to next only with the token. The health check
// carries no data and stays open.
func (guard *AccessGuard) Wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == healthPath {
			next.ServeHTTP(w, r)
			return
		}
		if r.Method == http.MethodPost && r.URL.Path == LaunchPath && guard.matches(bearerToken(r)) {
			link, err := guard.LaunchLink("http://" + r.Host)
			if err != nil {
				writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "no link could be made"})
				return
			}
			w.Header().Set("Cache-Control", "no-store")
			writeJSON(w, http.StatusOK, map[string]string{"link": link})
			return
		}
		// Cookies are shared by every port of a host, so each port names its own.
		_, port, _ := net.SplitHostPort(r.Host)
		name := "gridline_access_" + port
		if r.Method == http.MethodGet {
			query := r.URL.Query()
			if guard.matches(query.Get("token")) || (query.Get("start") != "" && guard.redeem(query.Get("start"))) {
				http.SetCookie(w, &http.Cookie{
					Name: name, Value: guard.token, Path: "/", MaxAge: 365 * 24 * 60 * 60,
					HttpOnly: true, SameSite: http.SameSiteStrictMode,
				})
				w.Header().Set("Cache-Control", "no-store")
				w.Header().Set("Referrer-Policy", "no-referrer")
				http.Redirect(w, r, "/", http.StatusSeeOther)
				return
			}
		}
		if cookie, err := r.Cookie(name); err == nil && guard.matches(cookie.Value) {
			next.ServeHTTP(w, r)
			return
		}
		if guard.matches(bearerToken(r)) {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		if strings.HasPrefix(r.URL.Path, "/api/") {
			writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "access link needed; start Gridline again, or use the link shown in its window"})
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = io.WriteString(w, "<!doctype html><meta charset=\"utf-8\"><title>Gridline</title><h1>This Gridline needs its access link</h1><p>Start Gridline again and it opens the right page itself, or use the link shown in its window.</p>")
	})
}
