package snowflake

import (
	"context"
	"strconv"
	"testing"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"
)

func TestConfiguredDatabaseLimitsBrowsing(t *testing.T) {
	provider := &Provider{database: "GOVERNED"}
	databases, err := provider.Databases(context.Background())
	if err != nil || len(databases) != 1 || databases[0] != "GOVERNED" {
		t.Fatalf("databases = %v, %v", databases, err)
	}
	if _, err := provider.SourcesIn(context.Background(), "OTHER"); err == nil {
		t.Fatal("a governed connection must not browse other databases")
	}
	if _, err := (&Provider{}).Sources(context.Background()); err == nil {
		t.Fatal("listing without a database must ask the user to choose one")
	}
}

func TestDriverConfigAuthMethods(t *testing.T) {
	cases := []struct {
		name     string
		settings Settings
		want     gosnowflake.AuthType
	}{
		{"password", Settings{AuthMode: "password", Account: "a", User: "u", Password: "p", CountMode: "exact"}, gosnowflake.AuthTypeSnowflake},
		{"password with passcode", Settings{AuthMode: "password", Account: "a", User: "u", Password: "p", Passcode: "123456", CountMode: "exact"}, gosnowflake.AuthTypeUsernamePasswordMFA},
		{"pat", Settings{AuthMode: "pat", Account: "a", User: "u", AccessToken: "t", CountMode: "exact"}, gosnowflake.AuthTypePat},
		{"sso", Settings{AuthMode: "external_browser", Account: "a", User: "u", CountMode: "exact"}, gosnowflake.AuthTypeExternalBrowser},
	}
	for _, test := range cases {
		config, err := snowflakeDriverConfig(test.settings)
		if err != nil {
			t.Fatalf("%s: %v", test.name, err)
		}
		if config.Authenticator != test.want {
			t.Errorf("%s: authenticator = %v; want %v", test.name, config.Authenticator, test.want)
		}
	}
	if _, err := snowflakeDriverConfig(Settings{AuthMode: "password", Account: "a", User: "u", CountMode: "exact"}); err == nil {
		t.Error("password auth without a password must fail")
	}
}

func TestEveryConnectionCapsStatementsAndTagsThem(t *testing.T) {
	for value, want := range map[string]time.Duration{"": time.Hour, "abc": time.Hour, "30": time.Hour, "900": 15 * time.Minute, "172801": time.Hour} {
		if got := statementTimeoutFrom(value); got != want {
			t.Errorf("statementTimeoutFrom(%q) = %v, want %v", value, got, want)
		}
	}
	if got := defaultedStatementTimeout("", "120"); got != 121*time.Minute {
		t.Errorf("a longer export limit lengthens the backstop: %v", got)
	}
	if got := defaultedStatementTimeout("600", "120"); got != 10*time.Minute {
		t.Errorf("a timeout set by the operator is kept: %v", got)
	}
	params := warehouseSessionParameters()
	if timeout := params["STATEMENT_TIMEOUT_IN_SECONDS"]; timeout == nil || *timeout != strconv.Itoa(int(snowflakeStatementTimeout/time.Second)) {
		t.Errorf("statement timeout parameter: %v", timeout)
	}
	if tag := params["QUERY_TAG"]; tag == nil || *tag != "gridline" {
		t.Errorf("query tag: %v", tag)
	}
}
