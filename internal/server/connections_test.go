package server

import (
	"bytes"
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

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
	"github.com/willyg42/gridline/internal/snowflake"
)

type memorySecrets map[string]string

func (store memorySecrets) Get(key string) (string, error) {
	if value, ok := store[key]; ok {
		return value, nil
	}
	return "", errSecretNotFound
}

func (store memorySecrets) Set(key, value string) error { store[key] = value; return nil }

func (store memorySecrets) Delete(key string) error { delete(store, key); return nil }

type fakeProvider struct {
	demo.Provider
	closed bool
}

func (provider *fakeProvider) Close() error { provider.closed = true; return nil }

func testManager(t *testing.T, managed bool) (*connectionManager, *[]snowflake.Settings, memorySecrets) {
	t.Helper()
	secrets := memorySecrets{}
	profiles := NewProfileStore(filepath.Join(t.TempDir(), "connections.json"), secrets)
	manager := newConnectionManager(demo.Provider{}, connectionInfo{State: "demo", Managed: managed}, profiles)
	opened := &[]snowflake.Settings{}
	manager.open = func(settings snowflake.Settings) (model.TableProvider, error) {
		*opened = append(*opened, settings)
		if settings.Account == "bad-account" {
			return nil, errors.New("connect to Snowflake: 390100: Incorrect username or password was specified")
		}
		return &fakeProvider{}, nil
	}
	return manager, opened, secrets
}

func TestNormalizeAccountIdentifier(t *testing.T) {
	cases := map[string]string{
		"myorg-myacct": "myorg-myacct",
		"  https://myorg-myacct.snowflakecomputing.com/":        "myorg-myacct",
		"xy12345.us-east-1.snowflakecomputing.com":              "xy12345.us-east-1",
		"xy12345.us-east-1":                                     "xy12345.us-east-1",
		"https://app.snowflake.com/myorg/myacct/#/homepage":     "myorg-myacct",
		"app.snowflake.com/us-east-2.aws/xy12345/worksheets":    "xy12345.us-east-2.aws",
		"https://myorg-myacct.snowflakecomputing.com/console#/": "myorg-myacct",
		"myorg-myacct?x=1":                                      "myorg-myacct",
	}
	for input, want := range cases {
		if got := normalizeAccountIdentifier(input); got != want {
			t.Errorf("normalizeAccountIdentifier(%q) = %q; want %q", input, got, want)
		}
	}
}

func TestConnectSwapsProviderResetsStateAndClosesPrevious(t *testing.T) {
	manager, opened, _ := testManager(t, false)
	previous := &fakeProvider{}
	manager.provider = previous
	resets := 0
	manager.setOnChange(func() { resets++ })

	info, err := manager.Connect(connectionRequest{
		Account: "https://myorg-acct.snowflakecomputing.com", User: "ada", AuthMethod: "external_browser", Database: "SALES",
	})
	if err != nil {
		t.Fatal(err)
	}
	if info.State != "connected" || info.Account != "myorg-acct" || resets != 1 || !previous.closed {
		t.Fatalf("info=%+v resets=%d previousClosed=%v", info, resets, previous.closed)
	}
	if (*opened)[0].AuthMode != "external_browser" || (*opened)[0].CountMode != "exact" {
		t.Fatalf("unexpected settings: %+v", (*opened)[0])
	}
	if manager.Info().State != "connected" {
		t.Fatal("manager did not record the connection")
	}

	if _, err := manager.Disconnect(); err != nil {
		t.Fatal(err)
	}
	if _, ok := manager.Provider().(demo.Provider); !ok || resets != 2 || manager.Info().State != "demo" {
		t.Fatalf("disconnect did not return to demo: %+v", manager.Info())
	}
}

func TestFailedConnectKeepsExistingProvider(t *testing.T) {
	manager, _, _ := testManager(t, false)
	resets := 0
	manager.setOnChange(func() { resets++ })
	_, err := manager.Connect(connectionRequest{Account: "bad-account", User: "ada", AuthMethod: "password", Password: "x", Database: "D"})
	if err == nil || !strings.Contains(err.Error(), "user name and password") {
		t.Fatalf("err = %v", err)
	}
	if resets != 0 || manager.Info().State != "demo" {
		t.Fatal("failed connection must not change state")
	}
}

func TestManagedDeploymentRefusesConnectionChanges(t *testing.T) {
	manager, opened, _ := testManager(t, true)
	if _, err := manager.Connect(connectionRequest{Account: "a", AuthMethod: "password"}); !errors.Is(err, errConnectionManaged) {
		t.Fatalf("err = %v", err)
	}
	if _, err := manager.Disconnect(); !errors.Is(err, errConnectionManaged) {
		t.Fatalf("err = %v", err)
	}
	if len(*opened) != 0 {
		t.Fatal("managed deployments must never open connections")
	}
}

func TestConnectionRequestValidation(t *testing.T) {
	base := connectionRequest{Account: "a", User: "u", AuthMethod: "password", Database: "D"}
	bad := []connectionRequest{
		{Account: "a", AuthMethod: "magic", Database: "D"},
		{Account: "a", AuthMethod: "password", Database: "D", CountMode: "sometimes"},
	}
	for _, request := range bad {
		if _, err := settingsFromConnectionRequest(request); err == nil {
			t.Errorf("expected validation error for %+v", request)
		}
	}
	if _, err := settingsFromConnectionRequest(base); err != nil {
		t.Fatal(err)
	}
	// The database is chosen after connecting, so it is optional here.
	if _, err := settingsFromConnectionRequest(connectionRequest{Account: "a", User: "u", AuthMethod: "external_browser"}); err != nil {
		t.Fatalf("database must be optional: %v", err)
	}
}

func TestProfilesKeepSecretsOutOfTheFile(t *testing.T) {
	manager, opened, secrets := testManager(t, false)
	_, err := manager.Connect(connectionRequest{
		Name: "prod", Remember: true, Account: "org-acct", User: "ada", AuthMethod: "password",
		Password: "hunter2-secret", Database: "SALES", Warehouse: "WH",
	})
	if err != nil {
		t.Fatal(err)
	}
	file, err := os.ReadFile(manager.profiles.path)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(file, []byte("hunter2-secret")) {
		t.Fatal("password leaked into the profile file")
	}
	if secrets[secretKey("prod", "password")] != "hunter2-secret" {
		t.Fatalf("password not in credential store: %v", secrets)
	}

	if _, err := manager.Disconnect(); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.Connect(connectionRequest{Profile: "prod"}); err != nil {
		t.Fatal(err)
	}
	last := (*opened)[len(*opened)-1]
	if last.Password != "hunter2-secret" || last.Database != "SALES" || last.Warehouse != "WH" {
		t.Fatalf("saved profile not applied: %+v", last)
	}

	if err := manager.profiles.Delete("prod"); err != nil {
		t.Fatal(err)
	}
	if len(secrets) != 0 || len(manager.profiles.List()) != 0 {
		t.Fatalf("delete left data behind: %v", secrets)
	}
}

func TestConnectionEndpoints(t *testing.T) {
	manager, _, _ := testManager(t, false)
	app := application{connections: manager, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := app.routes()

	get := httptest.NewRecorder()
	handler.ServeHTTP(get, httptest.NewRequest(http.MethodGet, "/api/v1/connection", nil))
	if get.Code != 200 || !strings.Contains(get.Body.String(), `"state":"demo"`) {
		t.Fatalf("GET: %d %s", get.Code, get.Body.String())
	}

	body, _ := json.Marshal(connectionRequest{Account: "org-acct", User: "ada", AuthMethod: "external_browser", Database: "D"})
	post := httptest.NewRecorder()
	handler.ServeHTTP(post, httptest.NewRequest(http.MethodPost, "/api/v1/connection", bytes.NewReader(body)))
	if post.Code != 200 || !strings.Contains(post.Body.String(), `"state":"connected"`) {
		t.Fatalf("POST: %d %s", post.Code, post.Body.String())
	}

	bad, _ := json.Marshal(connectionRequest{Account: "bad-account", User: "ada", AuthMethod: "password", Password: "x", Database: "D"})
	failed := httptest.NewRecorder()
	handler.ServeHTTP(failed, httptest.NewRequest(http.MethodPost, "/api/v1/connection", bytes.NewReader(bad)))
	if failed.Code != 400 || !strings.Contains(failed.Body.String(), "user name and password") {
		t.Fatalf("failed POST: %d %s", failed.Code, failed.Body.String())
	}

	del := httptest.NewRecorder()
	handler.ServeHTTP(del, httptest.NewRequest(http.MethodDelete, "/api/v1/connection", nil))
	if del.Code != 200 || !strings.Contains(del.Body.String(), `"state":"demo"`) {
		t.Fatalf("DELETE: %d %s", del.Code, del.Body.String())
	}
}

func TestConnectionTellsTheBrowserTheExportLimitsWhenLargeExportsAreOn(t *testing.T) {
	manager, _, _ := testManager(t, false)
	app := application{connections: manager, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	off := httptest.NewRecorder()
	app.routes().ServeHTTP(off, httptest.NewRequest(http.MethodGet, "/api/v1/connection", nil))
	if !strings.Contains(off.Body.String(), `"largeExports":false`) || strings.Contains(off.Body.String(), "exportRowLimit") {
		t.Fatalf("off: %s", off.Body.String())
	}
	app.staged = newStagedExportStore(newMemoryStagedRepository(10))
	defer app.staged.Close()
	app.staged.rowLimit = 40_000_000
	on := httptest.NewRecorder()
	app.routes().ServeHTTP(on, httptest.NewRequest(http.MethodGet, "/api/v1/connection", nil))
	var body struct {
		LargeExports        bool  `json:"largeExports"`
		ExportRowLimit      int64 `json:"exportRowLimit"`
		LargeExportRowLimit int64 `json:"largeExportRowLimit"`
	}
	if err := json.Unmarshal(on.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if !body.LargeExports || body.ExportRowLimit != 1_000_000 || body.LargeExportRowLimit != 40_000_000 {
		t.Fatalf("on: %s", on.Body.String())
	}
}

func TestManagedEndpointReturnsForbidden(t *testing.T) {
	manager, _, _ := testManager(t, true)
	app := application{connections: manager, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	recorder := httptest.NewRecorder()
	app.routes().ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/v1/connection", strings.NewReader(`{}`)))
	if recorder.Code != http.StatusForbidden {
		t.Fatalf("status = %d", recorder.Code)
	}
}

func TestLocalGuard(t *testing.T) {
	handler := LocalGuard(nil, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) }))
	do := func(method, host string, headers map[string]string) int {
		request := httptest.NewRequest(method, "http://"+host+"/api/v1/connection", nil)
		request.Host = host
		for key, value := range headers {
			request.Header.Set(key, value)
		}
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		return recorder.Code
	}
	if code := do("GET", "127.0.0.1:8080", nil); code != 204 {
		t.Errorf("loopback GET = %d", code)
	}
	if code := do("GET", "localhost:8080", nil); code != 204 {
		t.Errorf("localhost GET = %d", code)
	}
	if code := do("GET", "evil.example:8080", nil); code != 403 {
		t.Errorf("rebinding host = %d; want 403", code)
	}
	if code := do("POST", "127.0.0.1:8080", map[string]string{"Origin": "https://evil.example"}); code != 403 {
		t.Errorf("cross-origin POST = %d; want 403", code)
	}
	if code := do("POST", "127.0.0.1:8080", map[string]string{"Origin": "http://127.0.0.1:8080"}); code != 204 {
		t.Errorf("same-origin POST = %d", code)
	}
	if code := do("POST", "127.0.0.1:8080", map[string]string{"Sec-Fetch-Site": "cross-site"}); code != 403 {
		t.Errorf("cross-site fetch = %d; want 403", code)
	}
}

func TestLocalGuardAllowsConfiguredWindowHost(t *testing.T) {
	handler := LocalGuard([]string{"wails.localhost"}, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) }))
	request := httptest.NewRequest(http.MethodPost, "http://wails.localhost/api/v1/connection", nil)
	request.Host = "wails.localhost"
	request.Header.Set("Origin", "http://wails.localhost")
	request.Header.Set("Sec-Fetch-Site", "same-origin")
	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)
	if recorder.Code != 204 {
		t.Fatalf("desktop window POST = %d; want 204", recorder.Code)
	}
	other := httptest.NewRequest(http.MethodGet, "http://evil.example/", nil)
	other.Host = "evil.example"
	denied := httptest.NewRecorder()
	handler.ServeHTTP(denied, other)
	if denied.Code != 403 {
		t.Fatalf("unlisted host = %d; want 403", denied.Code)
	}
}

func TestLastConnectionIsRememberedUntilDisconnectOrDelete(t *testing.T) {
	manager, _, _ := testManager(t, false)
	if manager.profiles.Last() != "" {
		t.Fatal("nothing has been used yet")
	}
	if _, err := manager.Connect(connectionRequest{Name: "prod", Remember: true, Account: "org-acct", User: "ada", AuthMethod: "key_pair", PrivateKey: "-----BEGIN PRIVATE KEY-----\nx"}); err != nil {
		t.Fatal(err)
	}
	if manager.profiles.Last() != "prod" {
		t.Fatalf("saving and connecting should remember the connection, got %q", manager.profiles.Last())
	}
	if _, err := manager.Disconnect(); err != nil {
		t.Fatal(err)
	}
	if manager.profiles.Last() != "" {
		t.Fatal("disconnecting is a choice and must not be undone on the next launch")
	}
	if _, err := manager.Connect(connectionRequest{Profile: "prod"}); err != nil {
		t.Fatal(err)
	}
	if manager.profiles.Last() != "prod" {
		t.Fatal("connecting through a saved profile should remember it")
	}
	if err := manager.profiles.Delete("prod"); err != nil {
		t.Fatal(err)
	}
	if manager.profiles.Last() != "" {
		t.Fatal("a deleted connection must not be offered again")
	}
}

func TestLastConnectionFileHoldsNoSecrets(t *testing.T) {
	manager, _, _ := testManager(t, false)
	if _, err := manager.Connect(connectionRequest{Name: "prod", Remember: true, Account: "org-acct", User: "ada", AuthMethod: "password", Password: "hunter2-secret"}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(manager.profiles.lastPath())
	if err != nil || string(data) != "prod" {
		t.Fatalf("last-connection file = %q, %v", data, err)
	}
}

func TestConnectionEndpointReportsTheLastProfile(t *testing.T) {
	manager, _, _ := testManager(t, false)
	if _, err := manager.Connect(connectionRequest{Name: "prod", Remember: true, Account: "org-acct", User: "ada", AuthMethod: "key_pair", PrivateKey: "-----BEGIN PRIVATE KEY-----\nx"}); err != nil {
		t.Fatal(err)
	}
	manager.Disconnect()
	if _, err := manager.Connect(connectionRequest{Profile: "prod"}); err != nil {
		t.Fatal(err)
	}
	manager.mu.Lock()
	manager.provider, manager.info = demo.Provider{}, connectionInfo{State: "demo"}
	manager.mu.Unlock()
	recorder := do(application{connections: manager, logger: slog.New(slog.NewTextHandler(io.Discard, nil))}.routes(), "", http.MethodGet, "/api/v1/connection", "")
	if !strings.Contains(recorder.Body.String(), `"lastProfile":"prod"`) {
		t.Fatalf("expected the last profile in the response: %s", recorder.Body.String())
	}
}

func TestASignedInPersonCanSearchTheirTableWithoutConfiguringIt(t *testing.T) {
	settings, err := settingsFromConnectionRequest(connectionRequest{Account: "a", User: "u", AuthMethod: "external_browser"})
	if err != nil {
		t.Fatal(err)
	}
	if settings.SearchColumns != "auto" {
		t.Fatalf("search columns = %q, want auto so the search box works on any table", settings.SearchColumns)
	}
}

func TestFriendlyConnectionErrorExplainsCommonFailures(t *testing.T) {
	cases := map[string]string{
		"260008: HTTP: 404 not found":                                                                "could not find that account",
		"390100 (08004): Incorrect username or password was specified.":                              "user name and password",
		"390144 (08004): JWT token is invalid.":                                                      "key pair",
		"390303 (08004): Invalid OAuth access token.":                                                "access token",
		"390189 (08004): Role 'X' specified in the connect string does not exist or not authorized.": "role does not exist",
		"390201 (08004): The requested database does not exist":                                      "database does not exist",
		"000606 (57P03): No active warehouse selected in the current session.":                       "No warehouse",
		"failed to get SAML response: authentication timed out":                                      "sign-in window",
		"dial tcp 1.2.3.4:443: i/o timeout":                                                          "Could not reach Snowflake",
	}
	for raw, want := range cases {
		got := friendlyConnectionError(errors.New(raw)).Error()
		if !strings.Contains(got, want) {
			t.Errorf("%q became %q; want it to mention %q", raw, got, want)
		}
		if strings.Contains(got, "390") || strings.Contains(got, "JWT") {
			t.Errorf("%q: the provider code should not be shown: %q", raw, got)
		}
	}
	if got := friendlyConnectionError(errors.New("missing SNOWFLAKE_ACCOUNT")).Error(); got != "missing Account" {
		t.Errorf("settings problems keep their field names: %q", got)
	}
}
