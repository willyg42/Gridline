package server

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
	"github.com/willyg42/gridline/internal/signin"
	"github.com/willyg42/gridline/internal/snowflake"
)

// fakeRegistrar stands in for the system's place: no test registers anything.
type fakeRegistrar struct {
	status signin.Status
	err    error
}

func (fake *fakeRegistrar) Status() (signin.Status, error) { return fake.status, nil }
func (fake *fakeRegistrar) TurnOn(program string) error {
	if fake.err == nil {
		fake.status = signin.Status{Found: true, Program: program}
	}
	return fake.err
}
func (fake *fakeRegistrar) TurnOff() error { fake.status = signin.Status{}; return fake.err }

func signInRuntime(t *testing.T, managed bool, start SignInStart) func(method, path, body string) (int, signInStartState, string) {
	t.Helper()
	dir := t.TempDir()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	profiles := NewProfileStore(filepath.Join(dir, "connections.json"), memorySecrets{})
	runtime := NewRuntime(demo.Provider{}, "demo", managed, profiles, logger, WithExportSchedules(filepath.Join(dir, "schedules.json"), dir), WithSignInStart(start))
	t.Cleanup(runtime.Close)
	return func(method, path, body string) (int, signInStartState, string) {
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, httptest.NewRequest(method, path, strings.NewReader(body)))
		var state signInStartState
		_ = json.Unmarshal(recorder.Body.Bytes(), &state)
		return recorder.Code, state, recorder.Body.String()
	}
}

const signInPath = "/api/v1/sign-in-start"

func program(t *testing.T, name string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), name)
	if err := os.WriteFile(path, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestStartingAtSignInIsOffUntilTurnedOn(t *testing.T) {
	fake := &fakeRegistrar{}
	own := program(t, "grid line")
	send := signInRuntime(t, false, SignInStart{Registrar: fake, Program: own})
	if code, state, _ := send(http.MethodGet, signInPath, ""); code != http.StatusOK || state.On || fake.status.Found || state.SignIn == nil || state.SignIn.Why != "none" {
		t.Fatalf("off to start with: %d %+v", code, state)
	}
	if code, _, _ := send(http.MethodPut, signInPath, `{}`); code != http.StatusBadRequest {
		t.Fatalf("a request must say which: %d", code)
	}
	if code, state, _ := send(http.MethodPut, signInPath, `{"on":true,"program":"/bin/other"}`); code != http.StatusOK || !state.On || fake.status.Program != own {
		t.Fatalf("only this program is registered: %d %+v %+v", code, state, fake.status)
	}
	if code, state, _ := send(http.MethodPut, signInPath, `{"on":false}`); code != http.StatusOK || state.On || fake.status.Found {
		t.Fatalf("off again: %d %+v", code, state)
	}
	fake.err = errors.New("access denied")
	if code, _, body := send(http.MethodPut, signInPath, `{"on":true}`); code != http.StatusServiceUnavailable || !strings.Contains(body, "access denied") {
		t.Fatalf("a failure is said: %d %s", code, body)
	}
	if code, _, _ := send(http.MethodPost, "/api/v1/quit", ""); code != http.StatusNotFound {
		t.Fatalf("only one started in the background is quit from the page: %d", code)
	}
}

func TestAProgramThatMovedIsSaidAndFixed(t *testing.T) {
	own, other := program(t, "new"), program(t, "old")
	fake := &fakeRegistrar{status: signin.Status{Found: true, Program: other}}
	send := signInRuntime(t, false, SignInStart{Registrar: fake, Program: own})
	if _, state, _ := send(http.MethodGet, signInPath, ""); !state.On || state.Other != other || state.Missing {
		t.Fatalf("another copy does start: %+v", state)
	}
	if err := os.Remove(other); err != nil {
		t.Fatal(err)
	}
	if _, state, _ := send(http.MethodGet, signInPath, ""); state.On || !state.Missing {
		t.Fatalf("a path with nothing there starts nothing: %+v", state)
	}
	if _, state, _ := send(http.MethodPut, signInPath, `{"on":true}`); !state.On || state.Other != "" || fake.status.Program != own {
		t.Fatalf("turning it on registers where it is now: %+v", state)
	}
}

func TestStartingAtSignInIsRefusedWithAReason(t *testing.T) {
	fake := &fakeRegistrar{}
	send := signInRuntime(t, false, SignInStart{Registrar: fake, Program: program(t, "x"), Temporary: true})
	if code, _, body := send(http.MethodPut, signInPath, `{"on":true}`); code != http.StatusConflict || !strings.Contains(body, "temporary folder") || fake.status.Found {
		t.Fatalf("a temporary build is not registered: %d %s", code, body)
	}
	own := program(t, "x")
	fake = &fakeRegistrar{status: signin.Status{Found: true, Program: own, Disabled: true}}
	send = signInRuntime(t, false, SignInStart{Registrar: fake, Program: own})
	if code, state, _ := send(http.MethodGet, signInPath, ""); code != http.StatusOK || state.On || state.Blocked != "system" {
		t.Fatalf("turned off in the system's settings is off: %+v", state)
	}
	if code, _, _ := send(http.MethodPut, signInPath, `{"on":true}`); code != http.StatusConflict || !fake.status.Disabled {
		t.Fatalf("that choice is left to be undone there: %d", code)
	}
}

func TestNoStartingAtSignInWhereItDoesNotBelong(t *testing.T) {
	for name, send := range map[string]func(string, string, string) (int, signInStartState, string){
		"a managed deployment":  signInRuntime(t, true, SignInStart{Registrar: &fakeRegistrar{}}),
		"an unsupported system": signInRuntime(t, false, SignInStart{Background: true}),
	} {
		for _, method := range []string{http.MethodGet, http.MethodPut} {
			if code, _, _ := send(method, signInPath, `{"on":true}`); code != http.StatusNotFound {
				t.Fatalf("%s: %s answered %d", name, method, code)
			}
		}
	}
}

func TestQuittingAStartInTheBackground(t *testing.T) {
	quit := make(chan bool, 1)
	send := signInRuntime(t, false, SignInStart{Registrar: &fakeRegistrar{}, Background: true, Quit: func() { quit <- true }})
	if _, state, _ := send(http.MethodGet, signInPath, ""); !state.CanQuit || !state.Background {
		t.Fatalf("it can be quit from the page: %+v", state)
	}
	if code, _, _ := send(http.MethodPost, "/api/v1/quit", ""); code != http.StatusAccepted {
		t.Fatalf("quit: %d", code)
	}
	select {
	case <-quit:
	case <-time.After(5 * time.Second):
		t.Fatal("it did not quit")
	}
}

// savedConnection saves a connection as the one used last.
func savedConnection(t *testing.T, manager *connectionManager, request connectionRequest) {
	t.Helper()
	request.Name, request.Account, request.User = "Work", "ACME", "ANA"
	if err := manager.profiles.Save(request); err != nil {
		t.Fatal(err)
	}
	if err := manager.profiles.SetLast("Work"); err != nil {
		t.Fatal(err)
	}
}

func TestWhichConnectionsSignInWithNobodyThere(t *testing.T) {
	key := program(t, "key.p8")
	for name, each := range map[string]struct {
		request connectionRequest
		why     string
	}{
		"browser":          {connectionRequest{AuthMethod: "external_browser"}, "browser"},
		"token":            {connectionRequest{AuthMethod: "pat", Token: "t"}, ""},
		"token not saved":  {connectionRequest{AuthMethod: "pat"}, "secret"},
		"password":         {connectionRequest{AuthMethod: "password", Password: "p"}, ""},
		"no password":      {connectionRequest{AuthMethod: "password"}, "secret"},
		"key file":         {connectionRequest{AuthMethod: "key_pair", PrivateKeyFile: key}, ""},
		"key file missing": {connectionRequest{AuthMethod: "key_pair", PrivateKeyFile: key + "2"}, "keyFile"},
		"pasted key":       {connectionRequest{AuthMethod: "key_pair", PrivateKey: "k"}, ""},
		"unknown":          {connectionRequest{AuthMethod: "other"}, "browser"},
	} {
		manager, _, _ := testManager(t, false)
		savedConnection(t, manager, each.request)
		plan := manager.signInPlan()
		if plan.Why != each.why || plan.Alone != (each.why == "") || plan.Connection != "ACME as ANA" {
			t.Errorf("%s: %+v", name, plan)
		}
		if text, _ := json.Marshal(plan); strings.Contains(string(text), key) {
			t.Errorf("%s: the plan says no more than it must: %s", name, text)
		}
	}
	manager, _, _ := testManager(t, false)
	if plan := manager.signInPlan(); plan.Why != "none" || plan.Alone {
		t.Errorf("nothing saved: %+v", plan)
	}
}

func startUnattended(t *testing.T, manager *connectionManager) *unattendedStart {
	t.Helper()
	start := newUnattendedStart(manager, slog.New(slog.NewTextHandler(io.Discard, nil)))
	start.pauses = []time.Duration{time.Millisecond, time.Millisecond}
	t.Cleanup(start.stop)
	return start
}

func waitUntil(t *testing.T, what string, done func() bool) {
	t.Helper()
	for end := time.Now().Add(10 * time.Second); !done(); time.Sleep(time.Millisecond) {
		if time.Now().After(end) {
			t.Fatal("never: " + what)
		}
	}
}

func TestABackgroundStartSignsInOnceTheNetworkIsUp(t *testing.T) {
	manager, _, _ := testManager(t, false)
	savedConnection(t, manager, connectionRequest{AuthMethod: "pat", Token: "t"})
	tries := 0
	manager.open = func(snowflake.Settings) (model.TableProvider, error) {
		if tries++; tries < 3 {
			return nil, errors.New("dial tcp: lookup acme: no such host")
		}
		return &fakeProvider{}, nil
	}
	start := startUnattended(t, manager)
	start.begin()
	waitUntil(t, "connected", func() bool { return manager.Info().State == "connected" && start.reconnecting() == nil })
	if tries != 3 || start.whyWaiting("ACME as ANA") != "" {
		t.Fatalf("tries = %d", tries)
	}
}

func TestABackgroundStartNeverRepeatsARefusedSignIn(t *testing.T) {
	for message, want := range map[string]struct {
		tries int
		why   string
	}{
		"390100: Incorrect username or password was specified": {1, "its saved sign-in did not work"},
		"context deadline exceeded":                            {1, "its saved sign-in did not work"},
		"dial tcp: connection refused":                         {3, "Snowflake could not be reached"},
	} {
		manager, _, _ := testManager(t, false)
		savedConnection(t, manager, connectionRequest{AuthMethod: "password", Password: "s3cret-value"})
		tries := 0
		manager.open = func(snowflake.Settings) (model.TableProvider, error) {
			tries++
			return nil, errors.New(message)
		}
		start := startUnattended(t, manager)
		start.begin()
		waitUntil(t, "given up", func() bool { return start.reconnecting() == nil })
		time.Sleep(20 * time.Millisecond)
		why := start.whyWaiting("ACME as ANA")
		if tries != want.tries || !strings.Contains(why, want.why) || strings.Contains(why, "s3cret") {
			t.Errorf("%s: %d tries, %q", message, tries, why)
		}
	}
}

func TestABackgroundStartOpensNoSignInPageAndSchedulesSayWhyTheyWait(t *testing.T) {
	manager, opened, _ := testManager(t, false)
	savedConnection(t, manager, connectionRequest{AuthMethod: "external_browser"})
	start := startUnattended(t, manager)
	start.begin()
	if start.reconnecting() != nil || len(*opened) != 0 {
		t.Fatal("a browser sign-in is never started by itself")
	}
	dir := t.TempDir()
	app := application{connections: manager, logger: start.logger, unattended: start, schedules: newScheduleStore(filepath.Join(dir, "schedules.json"), dir, start.logger)}
	schedule, err := app.schedules.add(exportSchedule{Name: "Pack", Every: "day", At: "07:00", Connection: "ACME as ANA", Request: exportRequest{Format: "csv"}})
	if err != nil {
		t.Fatal(err)
	}
	app.runSchedule(schedule, false)
	if waiting := app.schedules.list()[0].Waiting; !strings.HasPrefix(waiting, "Waiting for Gridline to connect to ACME as ANA. Gridline started by itself") || !strings.Contains(waiting, "page in the browser: open Gridline and connect") {
		t.Fatalf("waiting = %q", waiting)
	}
	if why := start.whyWaiting("OTHER as BO"); !strings.Contains(why, "another one") {
		t.Fatalf("another connection: %q", why)
	}
	if len(*opened) != 0 {
		t.Fatal("a waiting schedule opens nothing")
	}
	manager.profiles.ClearLast()
	if why := start.whyWaiting("ACME as ANA"); !strings.Contains(why, "no saved connection to go back to") {
		t.Fatalf("nothing saved: %q", why)
	}
}

func TestSomeoneAtTheDemoIsLeftThere(t *testing.T) {
	manager, _, _ := testManager(t, false)
	savedConnection(t, manager, connectionRequest{AuthMethod: "pat", Token: "t"})
	manager.open = func(snowflake.Settings) (model.TableProvider, error) {
		return nil, errors.New("dial tcp: no such host")
	}
	start := startUnattended(t, manager)
	start.pauses = []time.Duration{time.Hour}
	start.begin()
	waitUntil(t, "a pause", func() bool { again := start.reconnecting(); return again != nil && !again.Trying })
	app := application{connections: manager, logger: start.logger, unattended: start}
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/v1/connection", nil))
	if !strings.Contains(recorder.Body.String(), `"reconnecting":{"profile":"Work","trying":false}`) {
		t.Fatalf("the page is told: %s", recorder.Body)
	}
	app.routes().ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/v1/connection/stop-reconnecting", nil))
	if start.reconnecting() != nil {
		t.Fatal("it stops when asked")
	}
}

func TestALaunchLinkNeedsTheTokenItself(t *testing.T) {
	guard := NewAccessGuard("0123456789abcdef")
	handler := guard.Wrap(http.NotFoundHandler())
	ask := func(set func(*http.Request)) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:8080"+LaunchPath, nil)
		set(request)
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		return recorder
	}
	if got := ask(func(*http.Request) {}); got.Code != http.StatusUnauthorized {
		t.Fatalf("without it: %d", got.Code)
	}
	if got := ask(func(r *http.Request) {
		r.AddCookie(&http.Cookie{Name: "gridline_access_8080", Value: "0123456789abcdef"})
	}); strings.Contains(got.Body.String(), "start=") {
		t.Fatal("a page's cookie gets no link")
	}
	got := ask(func(r *http.Request) { r.Header.Set("Authorization", "Bearer 0123456789abcdef") })
	var answer struct{ Link string }
	if err := json.Unmarshal(got.Body.Bytes(), &answer); err != nil || !strings.HasPrefix(answer.Link, "http://127.0.0.1:8080/?start=") || strings.Contains(answer.Link, "0123456789abcdef") {
		t.Fatalf("a link good for once, without the token: %s", got.Body)
	}
}
