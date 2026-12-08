package snowflake

import (
	"context"
	"database/sql/driver"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
)

func TestCallerLoginJoinsServiceAndCallerTokens(t *testing.T) {
	login, err := callerLogin(" service \n", " caller ")
	if err != nil || login != "service.caller" {
		t.Fatalf("login = %q, %v", login, err)
	}
	// Without a caller token the service token alone would run as the service,
	// which must never happen in caller mode.
	if _, err := callerLogin("service", "  "); err == nil {
		t.Fatal("an empty caller token must be refused")
	}
	if _, err := callerLogin("", "caller"); err == nil {
		t.Fatal("an empty service token must be refused")
	}
}

func TestCallerAccessNeedsServiceOAuth(t *testing.T) {
	file := writeServiceToken(t, "service-1")
	base := Settings{AuthMode: "spcs_oauth", Account: "org-acct", Host: "acct.example", Warehouse: "WH", TokenFilePath: file}
	if _, err := NewCallerAccess(base); err != nil {
		t.Fatalf("valid settings refused: %v", err)
	}
	keyPair := base
	keyPair.AuthMode = "key_pair"
	if _, err := NewCallerAccess(keyPair); err == nil || !strings.Contains(err.Error(), "spcs_oauth") {
		t.Fatalf("key pair must be refused, got %v", err)
	}
	async := base
	async.CountMode = "async"
	if _, err := NewCallerAccess(async); err == nil || !strings.Contains(err.Error(), "SNOWFLAKE_COUNT_CACHE_TABLE") {
		t.Fatalf("async counts need their table, got %v", err)
	}
}

// loginRecorder replaces the driver: it records the login token of each
// connection and answers from a fake database.
type loginRecorder struct {
	mu     sync.Mutex
	logins []string
	db     driver.Connector
}

func (recorder *loginRecorder) connectorFor(login string) driver.Connector {
	recorder.mu.Lock()
	recorder.logins = append(recorder.logins, login)
	recorder.mu.Unlock()
	return recorder.db
}

func (recorder *loginRecorder) seen() []string {
	recorder.mu.Lock()
	defer recorder.mu.Unlock()
	return append([]string(nil), recorder.logins...)
}

func testCallerAccess(t *testing.T, responses ...fakesql.Response) (*CallerAccess, *loginRecorder, string) {
	t.Helper()
	file := writeServiceToken(t, "service-1")
	access, err := NewCallerAccess(Settings{AuthMode: "spcs_oauth", Account: "org-acct", Host: "acct.example", Warehouse: "WH", TokenFilePath: file})
	if err != nil {
		t.Fatal(err)
	}
	connector, _ := fakesql.NewConnector(responses...)
	recorder := &loginRecorder{db: connector}
	access.connectorFor = recorder.connectorFor
	return access, recorder, file
}

func TestCurrentUserLogsInAsTheCaller(t *testing.T) {
	access, recorder, _ := testCallerAccess(t, fakesql.Response{Match: "CURRENT_USER", Columns: []string{"U"}, Rows: [][]driver.Value{{"ANA"}}})
	user, err := access.CurrentUser(context.Background(), "caller-ana")
	if err != nil || user != "ANA" {
		t.Fatalf("user = %q, %v", user, err)
	}
	if got := recorder.seen(); len(got) != 1 || got[0] != "service-1.caller-ana" {
		t.Fatalf("logins = %v", got)
	}
	if _, err := access.CurrentUser(context.Background(), ""); err == nil {
		t.Fatal("no caller token must not log in at all")
	}
	if len(recorder.seen()) != 1 {
		t.Fatal("a refused token must not reach Snowflake")
	}
}

func TestCurrentUserRefusesAnEmptyAnswer(t *testing.T) {
	access, _, _ := testCallerAccess(t, fakesql.Response{Match: "CURRENT_USER", Columns: []string{"U"}, Rows: [][]driver.Value{{""}}})
	if _, err := access.CurrentUser(context.Background(), "caller"); err == nil {
		t.Fatal("an empty current user must not become an identity")
	}
}

func TestEachNewConnectionUsesTheLatestTokens(t *testing.T) {
	access, recorder, file := testCallerAccess(t)
	latest := "caller-1"
	connector := callerConnector{access: access, latest: func() string { return latest }}
	if _, err := connector.Connect(context.Background()); err != nil {
		t.Fatal(err)
	}
	// The person's next request carried a new caller token, and Snowflake
	// rotated the service token file.
	latest = "caller-2"
	if err := os.WriteFile(file, []byte("service-2\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := connector.Connect(context.Background()); err != nil {
		t.Fatal(err)
	}
	got := recorder.seen()
	if len(got) != 2 || got[0] != "service-1.caller-1" || got[1] != "service-2.caller-2" {
		t.Fatalf("logins = %v", got)
	}
	latest = ""
	if _, err := connector.Connect(context.Background()); err == nil {
		t.Fatal("a person with no token must not connect as the service")
	}
}

func TestOpenProviderConnectsAsThePerson(t *testing.T) {
	access, recorder, _ := testCallerAccess(t)
	provider, err := access.OpenProvider(context.Background(), "BEN", func() string { return "caller-ben" })
	if err != nil {
		t.Fatal(err)
	}
	defer provider.(*Provider).Close()
	if got := recorder.seen(); len(got) == 0 || got[0] != "service-1.caller-ben" {
		t.Fatalf("logins = %v", got)
	}
}

func writeServiceToken(t *testing.T, value string) string {
	t.Helper()
	file := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(file, []byte(value+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	return file
}
