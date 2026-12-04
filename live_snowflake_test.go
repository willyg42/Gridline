//go:build live

package main

// Tests against a real Snowflake development account. Excluded from ordinary
// builds and from CI by the build tag. Run them with scripts/devtest.ps1, which
// reads the private settings from outside the repository. Every failure message
// goes through redactLive so the account name never reaches a log.

import (
	"context"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"
)

type livePerson struct {
	user, role, keyFile string
}

var (
	liveAna = livePerson{user: "GRIDLINE_DEV_ANA", role: "GRIDLINE_DEV_ANA_ROLE", keyFile: "GRIDLINE_LIVE_ANA_KEY_FILE"}
	liveBen = livePerson{user: "GRIDLINE_DEV_BEN", role: "GRIDLINE_DEV_BEN_ROLE", keyFile: "GRIDLINE_LIVE_BEN_KEY_FILE"}
)

func liveAccount(t *testing.T) string {
	t.Helper()
	account := strings.TrimSpace(os.Getenv("GRIDLINE_LIVE_ACCOUNT"))
	if account == "" {
		t.Skip("GRIDLINE_LIVE_ACCOUNT is not set; run scripts/devtest.ps1")
	}
	return account
}

func fatalLive(t *testing.T, private []string, format string, args ...any) {
	t.Helper()
	t.Fatal(redactLive(strings.TrimSpace(fmt.Sprintf(format, args...)), private...))
}

func connectLive(t *testing.T, person livePerson) *SnowflakeProvider {
	t.Helper()
	account := liveAccount(t)
	if err := liveTargetError(account, liveDatabase, liveWarehouse, person.user); err != nil {
		t.Fatal(err)
	}
	keyFile := os.Getenv(person.keyFile)
	private := []string{account, keyFile}
	provider, err := newSnowflakeProvider(snowflakeSettings{
		AuthMode: "key_pair", Account: account, User: person.user, PrivateKeyFile: keyFile,
		Database: liveDatabase, Warehouse: liveWarehouse, Role: person.role,
		Source: liveSource, CursorColumns: "ORDER_ID", CountMode: "exact",
	})
	if err != nil {
		fatalLive(t, private, "connect as %s: %v", person.user, err)
	}
	t.Cleanup(func() { _ = provider.Close() })
	return provider
}

func liveContext(t *testing.T) context.Context {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
	t.Cleanup(cancel)
	return ctx
}

// Each person sees only the rows their row-access policy allows, and the exact
// count agrees: Ana has West and East (500000), Ben has North (250000).
func TestLiveRowPoliciesAndExactCounts(t *testing.T) {
	account := liveAccount(t)
	private := []string{account}
	for person, want := range map[livePerson]int64{liveAna: 500000, liveBen: 250000} {
		provider := connectLive(t, person)
		count, err := provider.ExactRowCount(liveContext(t), liveSource)
		if err != nil {
			fatalLive(t, private, "count as %s: %v", person.user, err)
		}
		if count != want {
			t.Errorf("%s should see %d rows, saw %d", person.user, want, count)
		}
	}
}

// A masking policy changes values by person, so cached values cannot be shared.
func TestLiveMaskingDiffersByPerson(t *testing.T) {
	account := liveAccount(t)
	private := []string{account}
	emailOf := func(person livePerson) string {
		page, err := connectLive(t, person).Query(liveContext(t), QuerySpec{Source: liveSource, Limit: 5, Sort: "ORDER_ID", Direction: "asc"})
		if err != nil {
			fatalLive(t, private, "query as %s: %v", person.user, err)
		}
		if len(page.Rows) == 0 {
			t.Fatalf("%s got no rows", person.user)
		}
		value, _ := page.Rows[0]["CUSTOMER_EMAIL"].(string)
		return value
	}
	if got := emailOf(liveAna); !strings.HasPrefix(got, "customer") {
		t.Errorf("Ana should see real addresses, saw %q", got)
	}
	if got := emailOf(liveBen); got != "*** masked ***" {
		t.Errorf("Ben should see masked addresses, saw %q", got)
	}
}

// Grouping is computed in Snowflake under each person's policies.
func TestLiveAggregateRespectsPolicies(t *testing.T) {
	account := liveAccount(t)
	private := []string{account}
	groups := func(person livePerson) int {
		result, err := connectLive(t, person).Aggregate(liveContext(t), AggregateSpec{
			Source: liveSource, Dimensions: []string{"REGION"}, Measures: []AggregateMeasure{{Function: "count"}}, Limit: 20,
		})
		if err != nil {
			fatalLive(t, private, "aggregate as %s: %v", person.user, err)
		}
		return len(result.Rows)
	}
	if got := groups(liveAna); got != 2 {
		t.Errorf("Ana should see 2 regions, saw %d", got)
	}
	if got := groups(liveBen); got != 1 {
		t.Errorf("Ben should see 1 region, saw %d", got)
	}
}

// Offset paging works deep into a result with no key supplied by the user.
func TestLiveDeepOffsetPage(t *testing.T) {
	account := liveAccount(t)
	private := []string{account}
	page, err := connectLive(t, liveAna).QueryAt(liveContext(t), QuerySpec{Source: liveSource, Limit: 50, Sort: "ORDER_ID", Direction: "asc"}, 400000)
	if err != nil {
		fatalLive(t, private, "deep page: %v", err)
	}
	if len(page.Rows) != 50 || page.QueryID == "" {
		t.Fatalf("expected a full page with a query id, got %d rows", len(page.Rows))
	}
	seen := map[string]bool{}
	for _, id := range page.RowIDs {
		if seen[id] {
			t.Fatal("row ids on one page must be distinct")
		}
		seen[id] = true
	}
}

// A filter is pushed into the warehouse and combines with the row policy.
func TestLiveFilterCombinesWithPolicy(t *testing.T) {
	account := liveAccount(t)
	private := []string{account}
	spec := QuerySpec{Source: liveSource, Limit: 20, Sort: "ORDER_ID", Direction: "asc",
		Filters: []Filter{{Column: "REGION", Operator: "equals", Value: "South"}}}
	page, err := connectLive(t, liveAna).Query(liveContext(t), spec)
	if err != nil {
		fatalLive(t, private, "filtered query: %v", err)
	}
	if len(page.Rows) != 0 {
		t.Fatalf("South is outside Ana's policy, but %d rows came back", len(page.Rows))
	}
}
