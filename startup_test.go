package main

import (
	"bytes"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/server"
)

func quietLogger() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

// isolateUserFolders points every per-user folder at a temporary one, so a test
// never reads or writes the real saved connections, spend ledger or logs.
func isolateUserFolders(t *testing.T) {
	t.Helper()
	dir := t.TempDir()
	for _, key := range []string{"APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME", "HOME"} {
		t.Setenv(key, dir)
	}
}

func TestProviderFollowsTheDataMode(t *testing.T) {
	t.Setenv("APP_DATA_MODE", "")
	if provider, mode, err := providerFromEnvironment(); err != nil || mode != "demo" || provider == nil {
		t.Fatalf("the default is the demo: %v %q %v", provider, mode, err)
	}
	t.Setenv("APP_DATA_MODE", "  DEMO ")
	if _, mode, err := providerFromEnvironment(); err != nil || mode != "demo" {
		t.Fatalf("the mode ignores case and spaces: %q %v", mode, err)
	}
	t.Setenv("APP_DATA_MODE", "postgres")
	if _, _, err := providerFromEnvironment(); err == nil || !strings.Contains(err.Error(), "demo or snowflake") {
		t.Fatalf("an unknown mode should say what is allowed: %v", err)
	}
}

func TestSnowflakeModeWithoutAConnectionFailsBeforeConnecting(t *testing.T) {
	t.Setenv("APP_DATA_MODE", "snowflake")
	for _, key := range []string{"SNOWFLAKE_ACCOUNT", "SNOWFLAKE_USER", "SNOWFLAKE_PASSWORD", "SNOWFLAKE_PAT", "SNOWFLAKE_PRIVATE_KEY", "SNOWFLAKE_PRIVATE_KEY_FILE", "SNOWFLAKE_TOKEN_FILE", "SNOWFLAKE_HOST", "SNOWFLAKE_SOURCE"} {
		t.Setenv(key, "")
	}
	if _, mode, err := providerFromEnvironment(); err == nil || mode != "snowflake" {
		t.Fatalf("a Snowflake deployment with no connection settings must fail to start: mode %q err %v", mode, err)
	}
	t.Setenv("SNOWFLAKE_APPROXIMATE_ROWS", "lots")
	if _, err := newSnowflakeProviderFromEnv(); err == nil || !strings.Contains(err.Error(), "SNOWFLAKE_APPROXIMATE_ROWS") {
		t.Fatalf("a bad row estimate should name its setting: %v", err)
	}
}

func TestSnowflakeSettingsReadTheEnvironment(t *testing.T) {
	for key, value := range map[string]string{
		"SNOWFLAKE_AUTH_MODE": "KEY_PAIR", "SNOWFLAKE_ACCOUNT": "acct", "SNOWFLAKE_USER": "someone", "SNOWFLAKE_WAREHOUSE": "WH",
		"SNOWFLAKE_ROLE": "ANALYST", "SNOWFLAKE_DATABASE": "DB", "SNOWFLAKE_SCHEMA": "SCH", "SNOWFLAKE_SOURCE": "DB.SCH.T",
		"SNOWFLAKE_COUNT_MODE": "Approximate", "SNOWFLAKE_APPROXIMATE_ROWS": "1234", "SNOWFLAKE_CURSOR_COLUMN": "ID",
		"SNOWFLAKE_CURSOR_COLUMNS": "", "SNOWFLAKE_COUNT_CACHE_TTL": "", "SNOWFLAKE_COUNT_TIMEOUT": "",
	} {
		t.Setenv(key, value)
	}
	settings, err := snowflakeSettingsFromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if settings.AuthMode != "key_pair" || settings.Account != "acct" || settings.User != "someone" || settings.Warehouse != "WH" || settings.Role != "ANALYST" || settings.Source != "DB.SCH.T" {
		t.Fatalf("settings = %+v", settings)
	}
	if settings.CountMode != "approximate" || settings.ApproximateRows != 1234 {
		t.Fatalf("count settings = %q %d", settings.CountMode, settings.ApproximateRows)
	}
	if settings.CursorColumns != "ID" {
		t.Fatalf("the single cursor column setting is still read: %q", settings.CursorColumns)
	}
	if settings.CountCacheTTL != "24h" || settings.CountTimeout != "30m" {
		t.Fatalf("defaults = %q %q", settings.CountCacheTTL, settings.CountTimeout)
	}
	t.Setenv("SNOWFLAKE_CURSOR_COLUMNS", "A,B")
	if settings, _ := snowflakeSettingsFromEnv(); settings.CursorColumns != "A,B" {
		t.Fatalf("the plural setting wins: %q", settings.CursorColumns)
	}
}

func TestSettingsRefuseUnknownValues(t *testing.T) {
	t.Setenv("GRIDLINE_IDENTITY", "everyone")
	if _, err := callerIdentityFromEnv(); err == nil || !strings.Contains(err.Error(), "service or caller") {
		t.Fatalf("an unknown identity should say what is allowed: %v", err)
	}
	t.Setenv("GRIDLINE_EXPORT_STAGED", "maybe")
	if _, err := stagedExportsFromEnv(); err == nil || !strings.Contains(err.Error(), "on or off") {
		t.Fatalf("an unknown staged setting should say what is allowed: %v", err)
	}
	t.Setenv("GRIDLINE_SESSION_TABLE", "")
	t.Setenv("GRIDLINE_EXPORT_TABLE", "")
	t.Setenv("GRIDLINE_WORKBOOK_TABLE", "")
	if _, err := sharedStateOptionsFromEnv(false); err == nil {
		t.Fatal("a bad staged setting must stop startup, not be ignored")
	}
}

func TestStagedExportsKeepJobsInThisProcessWithoutSharedTables(t *testing.T) {
	t.Setenv("GRIDLINE_EXPORT_STAGED", "on")
	t.Setenv("GRIDLINE_SESSION_TABLE", "")
	t.Setenv("GRIDLINE_EXPORT_TABLE", "")
	t.Setenv("GRIDLINE_WORKBOOK_TABLE", "")
	options, err := sharedStateOptionsFromEnv(false)
	if err != nil || len(options) != 1 {
		t.Fatalf("staged exports alone make one option: %d %v", len(options), err)
	}
}

func TestSharedStateNeedsAConnectionBeforeOpeningTables(t *testing.T) {
	t.Setenv("APP_DATA_MODE", "snowflake")
	t.Setenv("GRIDLINE_EXPORT_STAGED", "")
	t.Setenv("GRIDLINE_SESSION_TABLE", "GRIDLINE_APP.APP.QUERY_SESSIONS")
	t.Setenv("GRIDLINE_EXPORT_TABLE", "")
	t.Setenv("GRIDLINE_WORKBOOK_TABLE", "")
	t.Setenv("SNOWFLAKE_APPROXIMATE_ROWS", "lots")
	if _, err := sharedStateOptionsFromEnv(false); err == nil || !strings.Contains(err.Error(), "SNOWFLAKE_APPROXIMATE_ROWS") {
		t.Fatalf("a bad connection setting should stop startup with its name: %v", err)
	}
}

func TestStartupRefusesBadConfigurationBeforeListening(t *testing.T) {
	isolateUserFolders(t)
	t.Setenv("APP_DATA_MODE", "demo")
	t.Setenv("GRIDLINE_IDENTITY", "caller")
	if _, err := newRuntime(quietLogger()); err == nil {
		t.Fatal("caller identity needs Snowflake mode")
	}
	t.Setenv("GRIDLINE_IDENTITY", "")
	t.Setenv("APP_DATA_MODE", "mystery")
	if _, err := newRuntime(quietLogger()); err == nil {
		t.Fatal("an unknown data mode must stop startup")
	}
	t.Setenv("APP_DATA_MODE", "snowflake")
	t.Setenv("GRIDLINE_EXPORT_STAGED", "sometimes")
	if _, err := newRuntime(quietLogger()); err == nil {
		t.Fatal("a bad staged setting must stop startup")
	}
}

func TestLocalRuntimeStartsInDemoModeWithItsOwnFolders(t *testing.T) {
	isolateUserFolders(t)
	for _, key := range []string{"APP_DATA_MODE", "GRIDLINE_IDENTITY", "GRIDLINE_EXPORT_STAGED", "GRIDLINE_SESSION_TABLE", "GRIDLINE_EXPORT_TABLE", "GRIDLINE_WORKBOOK_TABLE"} {
		t.Setenv(key, "")
	}
	// The run log file stays open for the life of the process, so this test
	// leaves the support log buffer unset and never creates one.
	previous := supportLogs
	supportLogs = nil
	t.Cleanup(func() { supportLogs = previous })
	runtime, err := newRuntime(quietLogger())
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()
	if runtime.Mode != "demo" || runtime.Managed || runtime.Handler == nil {
		t.Fatalf("runtime = mode %q managed %v handler %v", runtime.Mode, runtime.Managed, runtime.Handler != nil)
	}
}

func TestAccessTokenFromTheEnvironmentOrAFileKeptPrivate(t *testing.T) {
	isolateUserFolders(t)
	t.Setenv("GRIDLINE_ACCESS_TOKEN", "short")
	if _, _, err := loadAccessToken(quietLogger()); err == nil {
		t.Fatal("a token under 16 characters must be refused")
	}
	t.Setenv("GRIDLINE_ACCESS_TOKEN", "  0123456789abcdef  ")
	if token, path, err := loadAccessToken(quietLogger()); err != nil || token != "0123456789abcdef" || path != "" {
		t.Fatalf("an environment token is used as given and kept nowhere: %q %q %v", token, path, err)
	}
	t.Setenv("GRIDLINE_ACCESS_TOKEN", "")
	first, path, err := loadAccessToken(quietLogger())
	if err != nil || path == "" || len(first) < minimumAccessToken {
		t.Fatalf("a new token is made and saved: %q %q %v", first, path, err)
	}
	if saved, _ := os.ReadFile(path); strings.TrimSpace(string(saved)) != first {
		t.Fatalf("the file should hold the token")
	}
	if again, samePath, err := loadAccessToken(quietLogger()); err != nil || again != first || samePath != path {
		t.Fatalf("a restart keeps the same token: %q %q %v", again, samePath, err)
	}
}

func TestPrivateFilesReplaceWiderOnes(t *testing.T) {
	path := filepath.Join(t.TempDir(), "nested", "secret")
	if err := writePrivateFile(path, "one"); err != nil {
		t.Fatal(err)
	}
	if err := writePrivateFile(path, "two"); err != nil {
		t.Fatal(err)
	}
	if content, _ := os.ReadFile(path); string(content) != "two\n" {
		t.Fatalf("content = %q", content)
	}
	if info, _ := os.Stat(path); info.Mode().Perm()&0o077 != 0 && os.PathSeparator == '/' {
		t.Fatalf("others must not read the file: %v", info.Mode())
	}
	if err := writePrivateFile(filepath.Join(path, "child"), "x"); err == nil {
		t.Fatal("a file cannot live inside a file")
	}
}

func TestAnnounceAccessGivesTheRightInstruction(t *testing.T) {
	guard := server.NewAccessGuard("0123456789abcdef")
	var out bytes.Buffer
	announceAccess(&out, true, guard, "http://127.0.0.1:8080", "")
	if !strings.Contains(out.String(), "token=") || !strings.Contains(out.String(), "Open Gridline") {
		t.Fatalf("a terminal gets the link: %q", out.String())
	}
	out.Reset()
	announceAccess(&out, false, guard, "http://127.0.0.1:8080", "/x/access-token")
	if strings.Contains(out.String(), "0123456789abcdef") || !strings.Contains(out.String(), "/x/access-token") {
		t.Fatalf("a log gets the file, never the token: %q", out.String())
	}
	out.Reset()
	announceAccess(&out, false, guard, "http://127.0.0.1:8080", "")
	if strings.Contains(out.String(), "0123456789abcdef") {
		t.Fatalf("the token must not be printed: %q", out.String())
	}
}

func TestIsTerminalIsFalseForAFile(t *testing.T) {
	file, err := os.Create(filepath.Join(t.TempDir(), "plain"))
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if isTerminal(file) {
		t.Fatal("a regular file is not a terminal")
	}
}

func TestListenAddressAndVersionOutput(t *testing.T) {
	t.Setenv("GRIDLINE_LISTEN_ADDR", "")
	t.Setenv("PORT", "")
	if got := listenAddress(false); got != "127.0.0.1:8080" {
		t.Fatalf("local runs stay on loopback: %q", got)
	}
	if got := listenAddress(true); got != ":8080" {
		t.Fatalf("managed runs keep the port form: %q", got)
	}
	t.Setenv("PORT", "9000")
	if got := listenAddress(false); got != "127.0.0.1:9000" {
		t.Fatalf("port = %q", got)
	}
	t.Setenv("GRIDLINE_LISTEN_ADDR", "0.0.0.0:8080")
	if got := listenAddress(true); got != "0.0.0.0:8080" {
		t.Fatalf("an explicit address wins: %q", got)
	}
}

func TestProfileStoreOpensInTheUserFolder(t *testing.T) {
	isolateUserFolders(t)
	if store := openProfileStore(quietLogger()); store == nil {
		t.Fatal("a store should open when the user has a config folder")
	}
}
