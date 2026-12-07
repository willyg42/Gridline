package server

import (
	"errors"
	"fmt"
	"strings"
	"testing"
)

// The live tests (live_snowflake_test.go, build tag "live") run against a real
// Snowflake account. These helpers keep them pointed only at the disposable
// development objects created by devtest/setup.sql, and keep account details out
// of test output. They have no build tag so their own tests run in every CI job.

const (
	liveDatabase  = "GRIDLINE_DEV"
	liveWarehouse = "GRIDLINE_DEV_WH"
	liveSource    = `"GRIDLINE_DEV"."SALES"."ORDERS"` // as the catalog names it
)

// liveTargetError returns why a live test must not run against this target.
func liveTargetError(account, database, warehouse string, users ...string) error {
	if strings.TrimSpace(account) == "" {
		return errors.New("no development account is configured")
	}
	if database != liveDatabase {
		return errors.New("live tests only run against the " + liveDatabase + " database")
	}
	if warehouse != liveWarehouse {
		return errors.New("live tests only run on the " + liveWarehouse + " warehouse")
	}
	for _, user := range users {
		if !strings.HasPrefix(user, "GRIDLINE_DEV_") {
			return errors.New("live tests only sign in as GRIDLINE_DEV_ users")
		}
	}
	return nil
}

// redactLive removes private values from text before it reaches test output.
func redactLive(text string, private ...string) string {
	for _, value := range private {
		if len(value) >= 3 {
			text = strings.ReplaceAll(text, value, "<redacted>")
			text = strings.ReplaceAll(text, strings.ToLower(value), "<redacted>")
			text = strings.ReplaceAll(text, strings.ToUpper(value), "<redacted>")
		}
	}
	return text
}

func TestLiveTargetGuard(t *testing.T) {
	cases := []struct {
		name                         string
		account, database, warehouse string
		users                        []string
		wantRefused                  bool
	}{
		{"development objects", "acct", "GRIDLINE_DEV", "GRIDLINE_DEV_WH", []string{"GRIDLINE_DEV_ANA", "GRIDLINE_DEV_BEN"}, false},
		{"no account", "", "GRIDLINE_DEV", "GRIDLINE_DEV_WH", nil, true},
		{"another database", "acct", "PROD", "GRIDLINE_DEV_WH", nil, true},
		{"another warehouse", "acct", "GRIDLINE_DEV", "COMPUTE_WH", nil, true},
		{"another user", "acct", "GRIDLINE_DEV", "GRIDLINE_DEV_WH", []string{"GRIDLINE_DEV_ANA", "ADMIN"}, true},
	}
	for _, c := range cases {
		err := liveTargetError(c.account, c.database, c.warehouse, c.users...)
		if (err != nil) != c.wantRefused {
			t.Errorf("%s: refused=%v, error=%v", c.name, err != nil, err)
		}
	}
}

func TestRedactLiveRemovesPrivateValues(t *testing.T) {
	private := []string{"acme-lab77", "svc_user"}
	text := fmt.Sprintf("connect to %s as %s failed; ACME-LAB77 unreachable", "acme-lab77", "SVC_USER")
	got := redactLive(text, private...)
	for _, value := range []string{"acme-lab77", "svc_user", "ACME-LAB77", "SVC_USER"} {
		if strings.Contains(got, value) {
			t.Fatalf("%q was not removed: %s", value, got)
		}
	}
	if redactLive("keep me", "ab") != "keep me" {
		t.Fatal("very short values are ignored so ordinary words are not mangled")
	}
}
