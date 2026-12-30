package main

import (
	"bytes"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/instance"
	"github.com/willyg42/gridline/internal/server"
)

func TestBackgroundFlag(t *testing.T) {
	for _, args := range [][]string{{"-background"}, {"--background"}, {"plan.gridline", "-background"}} {
		if !wantsBackground(args) {
			t.Fatalf("%v asks for the background", args)
		}
	}
	if wantsBackground([]string{"background", "-version"}) {
		t.Fatal("nothing else does")
	}
}

func TestLocalRunsOnly(t *testing.T) {
	t.Setenv("GRIDLINE_DEMO_HOSTED", "")
	t.Setenv("APP_DATA_MODE", "")
	if !localRun() {
		t.Fatal("a plain start is a person's own")
	}
	t.Setenv("APP_DATA_MODE", "snowflake")
	if localRun() {
		t.Fatal("a deployment is not")
	}
	t.Setenv("APP_DATA_MODE", "demo")
	t.Setenv("GRIDLINE_DEMO_HOSTED", "on")
	if localRun() {
		t.Fatal("nor is the hosted demo")
	}
}

func TestASecondStartGoesToTheOneThatRuns(t *testing.T) {
	isolateUserFolders(t)
	for _, key := range []string{"GRIDLINE_LISTEN_ADDR", "PORT", "GRIDLINE_ACCESS_TOKEN"} {
		t.Setenv(key, "")
	}
	t.Setenv("GRIDLINE_OPEN_BROWSER", "false")
	logger := quietLogger()
	lock, err := takeInstance(logger)
	if err != nil || lock == nil {
		t.Fatalf("the first runs: %v", err)
	}
	defer lock.Release()
	if _, err := takeInstance(logger); !errors.Is(err, instance.ErrRunning) {
		t.Fatalf("the second is told: %v", err)
	}
	token, _, err := loadAccessToken(logger)
	if err != nil {
		t.Fatal(err)
	}
	running := httptest.NewServer(server.NewAccessGuard(token).Wrap(http.NotFoundHandler()))
	defer running.Close()
	announce(logger, lock, instance.Running{Address: running.URL})

	var console bytes.Buffer
	if code := goToRunning(logger, &console, false); code != 0 || !strings.Contains(console.String(), "already running at "+running.URL) || strings.Contains(console.String(), token) {
		t.Fatalf("code %d: %s", code, console.String())
	}
	console.Reset()
	if code := goToRunning(logger, &console, true); code != 0 || console.Len() != 0 {
		t.Fatalf("a second start in the background is quiet: %d %s", code, console.String())
	}
	t.Setenv("GRIDLINE_LISTEN_ADDR", "127.0.0.1:1")
	if code := goToRunning(logger, &console, false); code != 1 || !strings.Contains(console.String(), "quit it first") {
		t.Fatalf("not at another address with the same files: %d %s", code, console.String())
	}

	link, err := launchLinkFrom(running.URL, token)
	if err != nil {
		t.Fatal(err)
	}
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Get(link)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusSeeOther || len(response.Cookies()) != 1 {
		t.Fatalf("the link lets a browser in: %s", response.Status)
	}
	if _, err := launchLinkFrom(running.URL, "another-token-entirely"); err == nil {
		t.Fatal("another token gets no link")
	}
	if _, err := launchLinkFrom("http://192.0.2.1:8080", token); err == nil {
		t.Fatal("the token goes to this computer only")
	}
}
