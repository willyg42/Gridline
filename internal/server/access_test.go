package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestAccessGuard(t *testing.T) {
	guard := NewAccessGuard("secret-token-value")
	handler := guard.Wrap(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusNoContent) }))
	send := func(method, target string, edit func(*http.Request)) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, "http://127.0.0.1:8080"+target, nil)
		if edit != nil {
			edit(request)
		}
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		return recorder
	}
	expect := func(name string, got *httptest.ResponseRecorder, status int) {
		t.Helper()
		if got.Code != status {
			t.Errorf("%s: status %d, want %d", name, got.Code, status)
		}
	}

	expect("no token", send("GET", "/api/v1/connection", nil), http.StatusUnauthorized)
	expect("no token, page", send("GET", "/", nil), http.StatusUnauthorized)
	expect("wrong token", send("GET", "/?token=nope", nil), http.StatusUnauthorized)
	expect("post with a token in the address", send("POST", "/api/v1/connection?token=secret-token-value", nil), http.StatusUnauthorized)
	expect("health", send("GET", healthPath, nil), http.StatusNoContent)
	expect("bearer", send("POST", "/api/v1/connection", func(r *http.Request) { r.Header.Set("Authorization", "Bearer secret-token-value") }), http.StatusNoContent)

	first := send("GET", "/?token=secret-token-value", nil)
	expect("link", first, http.StatusSeeOther)
	cookies := first.Result().Cookies()
	if first.Header().Get("Location") != "/" || len(cookies) != 1 || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteStrictMode || cookies[0].Name != "gridline_access_8080" {
		t.Fatalf("link: location %q cookies %+v", first.Header().Get("Location"), cookies)
	}
	expect("cookie", send("POST", "/api/v1/connection", func(r *http.Request) { r.AddCookie(cookies[0]) }), http.StatusNoContent)

	link, err := guard.LaunchLink("http://127.0.0.1:8080")
	if err != nil {
		t.Fatal(err)
	}
	target := strings.TrimPrefix(link, "http://127.0.0.1:8080")
	if strings.Contains(link, "secret-token-value") {
		t.Fatal("a launch link must not carry the token")
	}
	expect("launch link", send("GET", target, nil), http.StatusSeeOther)
	expect("launch link used twice", send("GET", target, nil), http.StatusUnauthorized)

	late, err := guard.LaunchLink("http://127.0.0.1:8080")
	if err != nil {
		t.Fatal(err)
	}
	guard.now = func() time.Time { return time.Now().Add(launchCodeLifetime + time.Second) }
	expect("expired launch link", send("GET", strings.TrimPrefix(late, "http://127.0.0.1:8080"), nil), http.StatusUnauthorized)
}
