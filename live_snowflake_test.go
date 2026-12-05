//go:build live

package main

// Tests against a real Snowflake development account. Excluded from ordinary
// builds and from CI by the build tag. Run them with scripts/devtest.ps1, which
// reads the private settings from outside the repository. Every failure message
// goes through redactLive so the account name never reaches a log.

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/apache/arrow-go/v18/parquet/file"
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

// Two people use one Gridline process through the real HTTP handlers. Each is
// connected as their own Snowflake user the first time they ask, and nothing
// one of them computes is visible to the other.
func TestLiveTwoPeopleThroughOneServer(t *testing.T) {
	account := liveAccount(t)
	people := map[string]livePerson{"ana": liveAna, "ben": liveBen}
	private := []string{account, os.Getenv(liveAna.keyFile), os.Getenv(liveBen.keyFile)}
	pool := newPersonProviders(func(ctx context.Context, who Principal) (TableProvider, error) {
		person, ok := people[who.ID]
		if !ok {
			return nil, fmt.Errorf("unknown person")
		}
		if err := liveTargetError(account, liveDatabase, liveWarehouse, person.user); err != nil {
			return nil, err
		}
		return newSnowflakeProvider(snowflakeSettings{
			AuthMode: "key_pair", Account: account, User: person.user, PrivateKeyFile: os.Getenv(person.keyFile),
			Database: liveDatabase, Warehouse: liveWarehouse, Role: person.role,
			CursorColumns: "ORDER_ID", CountMode: "exact",
		})
	})
	t.Cleanup(pool.Close)
	app := identityApp()
	app.provider = nil
	app.people = pool
	handler := app.routes()
	source := url.QueryEscape(liveSource)

	get := func(who, path string) (int, string) {
		recorder := do(handler, who, http.MethodGet, path, "")
		return recorder.Code, redactLive(recorder.Body.String(), private...)
	}
	for who, want := range map[string]int64{"ana": 500000, "ben": 250000} {
		code, body := get(who, "/api/v1/count?source="+source)
		var result struct {
			Count int64 `json:"count"`
			Rows  int64 `json:"rows"`
		}
		_ = json.Unmarshal([]byte(body), &result)
		if code != http.StatusOK || (result.Count != want && result.Rows != want) {
			t.Errorf("%s: exact count should be %d, got %d: %s", who, want, code, body)
		}
	}
	if pool.count() != 2 {
		t.Errorf("each person should hold their own connection, found %d", pool.count())
	}

	// The same aggregate asked by both people is computed twice, never shared.
	aggregate := `{"source":` + fmt.Sprintf("%q", liveSource) + `,"dimensions":["REGION"],"measures":[{"function":"count"}],"limit":20}`
	regions := func(who string) (int, bool) {
		recorder := do(handler, who, http.MethodPost, "/api/v1/aggregate", aggregate)
		if recorder.Code != http.StatusOK {
			t.Fatalf("%s: aggregate returned %d: %s", who, recorder.Code, redactLive(recorder.Body.String(), private...))
		}
		var result AggregateResult
		_ = json.Unmarshal(recorder.Body.Bytes(), &result)
		return len(result.Rows), result.Cached
	}
	if rows, cached := regions("ana"); rows != 2 || cached {
		t.Errorf("ana: expected 2 fresh regions, got %d (cached %v)", rows, cached)
	}
	if rows, cached := regions("ben"); rows != 1 || cached {
		t.Errorf("ben: expected 1 fresh region, got %d (cached %v)", rows, cached)
	}
	if _, cached := regions("ana"); !cached {
		t.Error("ana's repeat should come from her own cache")
	}

	// A matching count is the filter's rows within each person's own rows: West is
	// 250000 rows for Ana and nothing for Ben, North the reverse.
	matching := func(who, region string) (int64, bool) {
		body := `{"source":` + fmt.Sprintf("%q", liveSource) + `,"filters":[{"column":"REGION","operator":"equals","value":"` + region + `"}]}`
		recorder := do(handler, who, http.MethodPost, "/api/v1/matching-count", body)
		if recorder.Code != http.StatusOK {
			t.Fatalf("%s: matching count returned %d: %s", who, recorder.Code, redactLive(recorder.Body.String(), private...))
		}
		var result matchingCountResponse
		_ = json.Unmarshal(recorder.Body.Bytes(), &result)
		return result.Rows, result.Cached
	}
	for _, want := range []struct {
		who, region string
		rows        int64
	}{{"ana", "West", 250000}, {"ana", "North", 0}, {"ben", "North", 250000}, {"ben", "West", 0}} {
		if got, _ := matching(want.who, want.region); got != want.rows {
			t.Errorf("%s filtering %s should match %d rows, got %d", want.who, want.region, want.rows, got)
		}
	}
	if _, cached := matching("ana", "West"); !cached {
		t.Error("ana's repeat count should come from her own cache")
	}

	// An export streams every row the filter selects within the person's own rows.
	exported := func(who, region string) (int, int) {
		body := `{"source":` + fmt.Sprintf("%q", liveSource) + `,"fileName":"live","columns":["ORDER_ID","REGION"],"filters":[{"column":"REGION","operator":"equals","value":"` + region + `"}]}`
		created := do(handler, who, http.MethodPost, "/api/v1/exports", body)
		if created.Code != http.StatusCreated {
			t.Fatalf("%s: export returned %d: %s", who, created.Code, redactLive(created.Body.String(), private...))
		}
		var ticket exportResponse
		_ = json.Unmarshal(created.Body.Bytes(), &ticket)
		download := do(handler, who, http.MethodGet, "/api/v1/exports/"+ticket.ID+"/download", "")
		records, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(download.Body.String(), string(rune(0xFEFF))))).ReadAll()
		if err != nil || len(records) == 0 {
			t.Fatalf("%s: the export is not a CSV file: %v", who, err)
		}
		wrong := 0
		for _, record := range records[1:] {
			if record[1] != region {
				wrong++
			}
		}
		return len(records) - 1, wrong
	}
	if rows, wrong := exported("ana", "West"); rows != 250000 || wrong != 0 {
		t.Errorf("ana's West export should hold 250000 matching rows, got %d with %d wrong", rows, wrong)
	}
	if rows, _ := exported("ben", "West"); rows != 0 {
		t.Errorf("ben must export nothing from West, got %d rows", rows)
	}

	// The same rows as a Parquet file.
	parquetBody := `{"source":` + fmt.Sprintf("%q", liveSource) + `,"format":"parquet","columns":["ORDER_ID","REGION"],"filters":[{"column":"REGION","operator":"equals","value":"West"}]}`
	parquetTicket := do(handler, "ana", http.MethodPost, "/api/v1/exports", parquetBody)
	var parquetExport exportResponse
	_ = json.Unmarshal(parquetTicket.Body.Bytes(), &parquetExport)
	parquetDownload := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+parquetExport.ID+"/download", "")
	if reader, err := file.NewParquetReader(bytes.NewReader(parquetDownload.Body.Bytes())); err != nil || reader.NumRows() != 250000 {
		t.Errorf("ana's West Parquet export should hold 250000 rows: %v", err)
	}

	// The stamps read the warehouse size and the source's type for each person.
	for _, who := range []string{"ana", "ben"} {
		code, body := get(who, "/api/v1/source-info?source="+source)
		var info SourceInfo
		_ = json.Unmarshal([]byte(body), &info)
		if code != http.StatusOK || !strings.EqualFold(info.Warehouse, liveWarehouse) || info.Type == "" {
			t.Errorf("%s: source info returned %d: %s", who, code, body)
		}
		if info.WarehouseSize != "" && info.CreditsPerHour <= 0 {
			t.Errorf("%s: a visible warehouse size must carry a rate: %+v", who, info)
		}
		t.Logf("%s sees warehouse size %q and source type %q", who, info.WarehouseSize, info.Type)
	}

	// A query session belongs to the person who opened it.
	created := do(handler, "ana", http.MethodPost, "/api/v1/query-sessions", `{"source":`+fmt.Sprintf("%q", liveSource)+`,"limit":25,"sort":"ORDER_ID","direction":"asc"}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("ana's session: %d %s", created.Code, redactLive(created.Body.String(), private...))
	}
	var session createQuerySessionResponse
	_ = json.Unmarshal(created.Body.Bytes(), &session)
	if code, _ := get("ana", "/api/v1/query-sessions/"+session.ID+"/pages"); code != http.StatusOK {
		t.Errorf("ana should read her own session, got %d", code)
	}
	if code, _ := get("ben", "/api/v1/query-sessions/"+session.ID+"/pages"); code != http.StatusGone {
		t.Errorf("ben must not read ana's session, got %d", code)
	}
}
