package snowflake

import (
	"context"
	"database/sql/driver"
	"errors"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

// mapCountRepository is the durable count table in memory, one record per key.
type mapCountRepository struct {
	mu      sync.Mutex
	records map[string]exactCountRecord
}

func (repo *mapCountRepository) Get(_ context.Context, key string) (exactCountRecord, bool, error) {
	repo.mu.Lock()
	defer repo.mu.Unlock()
	record, ok := repo.records[key]
	return record, ok, nil
}

func (repo *mapCountRepository) Claim(_ context.Context, key, owner string, lease time.Duration) (exactCountRecord, bool, error) {
	repo.mu.Lock()
	defer repo.mu.Unlock()
	if record, ok := repo.records[key]; ok && exactCountRecordCurrent(record, time.Now()) {
		return record, false, nil
	}
	expires := time.Now().Add(lease)
	record := exactCountRecord{Source: key, State: model.ExactCountQueued, LeaseOwner: owner, LeaseExpiresAt: &expires}
	repo.records[key] = record
	return record, true, nil
}

func (repo *mapCountRepository) MarkRunning(_ context.Context, key, owner string) (bool, error) {
	repo.mu.Lock()
	defer repo.mu.Unlock()
	record := repo.records[key]
	if record.LeaseOwner != owner || record.State != model.ExactCountQueued {
		return false, nil
	}
	record.State = model.ExactCountRunning
	repo.records[key] = record
	return true, nil
}

func (repo *mapCountRepository) Complete(_ context.Context, key, owner string, rows int64, ttl time.Duration) error {
	repo.mu.Lock()
	defer repo.mu.Unlock()
	expires := time.Now().Add(ttl)
	repo.records[key] = exactCountRecord{Source: key, State: model.ExactCountReady, Rows: &rows, ExpiresAt: &expires}
	return nil
}

func (repo *mapCountRepository) Fail(_ context.Context, key, owner, message string, retry time.Duration) error {
	repo.mu.Lock()
	defer repo.mu.Unlock()
	expires := time.Now().Add(retry)
	repo.records[key] = exactCountRecord{Source: key, State: model.ExactCountFailed, Message: message, ExpiresAt: &expires}
	return nil
}

// peopleDatabases gives each person's logins their own fake warehouse, so a
// count shows whose connection ran it.
type peopleDatabases struct {
	mu     sync.Mutex
	logins []string
	byUser map[string]driver.Connector
}

func (people *peopleDatabases) connectorFor(login string) driver.Connector {
	people.mu.Lock()
	defer people.mu.Unlock()
	people.logins = append(people.logins, login)
	for user, connector := range people.byUser {
		if strings.HasSuffix(login, ".tok-"+user) {
			return connector
		}
	}
	return failingConnector{}
}

func (people *peopleDatabases) loginCount() int {
	people.mu.Lock()
	defer people.mu.Unlock()
	return len(people.logins)
}

type failingConnector struct{}

func (failingConnector) Connect(context.Context) (driver.Conn, error) {
	return nil, errors.New("unknown token")
}
func (failingConnector) Driver() driver.Driver { return nil }

func personWarehouse(rows int64) driver.Connector {
	connector, _ := fakesql.NewConnector(
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"ID"}},
		fakesql.Response{Match: "COUNT(*)", Columns: []string{"N"}, Rows: [][]driver.Value{{rows}}},
	)
	return connector
}

func countingAccess(t *testing.T) (*CallerAccess, *peopleDatabases) {
	t.Helper()
	file := writeServiceToken(t, "service-1")
	access, err := NewCallerAccess(Settings{AuthMode: "spcs_oauth", Account: "org-acct", Host: "acct.example", Warehouse: "WH", TokenFilePath: file, Source: "DB.S.ORDERS"})
	if err != nil {
		t.Fatal(err)
	}
	people := &peopleDatabases{byUser: map[string]driver.Connector{"ana": personWarehouse(10), "ben": personWarehouse(20)}}
	access.connectorFor = people.connectorFor
	access.counts, err = newExactCountWorkers(&mapCountRepository{records: map[string]exactCountRecord{}}, nil, time.Hour, time.Minute, slog.New(slog.NewTextHandler(io.Discard, nil)), callerCountWorkers)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = access.Close() })
	return access, people
}

func waitForCount(t *testing.T, provider model.TableProvider) model.ExactCountStatus {
	t.Helper()
	counter := provider.(*Provider)
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		status, err := counter.ExactRowCountStatus(context.Background(), "")
		if err != nil {
			t.Fatal(err)
		}
		if status.State == model.ExactCountReady || status.State == model.ExactCountFailed {
			return status
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("count did not finish")
	return model.ExactCountStatus{}
}

func TestBackgroundCountsAreKeptPerPerson(t *testing.T) {
	access, _ := countingAccess(t)
	ana, err := access.OpenProvider(context.Background(), "ANA", func() string { return "tok-ana" })
	if err != nil {
		t.Fatal(err)
	}
	ben, err := access.OpenProvider(context.Background(), "BEN", func() string { return "tok-ben" })
	if err != nil {
		t.Fatal(err)
	}
	for _, provider := range []model.TableProvider{ana, ben} {
		if _, err := provider.(*Provider).RequestExactRowCount(context.Background(), ""); err != nil {
			t.Fatal(err)
		}
	}
	// Same table, different people: each sees the count their own identity got.
	if status := waitForCount(t, ana); status.Rows == nil || *status.Rows != 10 {
		t.Fatalf("Ana's count = %#v", status)
	}
	if status := waitForCount(t, ben); status.Rows == nil || *status.Rows != 20 {
		t.Fatalf("Ben's count = %#v", status)
	}
	// Closing a person's provider leaves the shared workers running.
	_ = ana.(*Provider).Close()
	if _, err := ben.(*Provider).RequestExactRowCount(context.Background(), ""); err != nil {
		t.Fatal(err)
	}
}

func TestBackgroundCountConnectionIsOpenedDuringTheRequest(t *testing.T) {
	access, people := countingAccess(t)
	token := "tok-ana"
	provider, err := access.OpenProvider(context.Background(), "ANA", func() string { return token })
	if err != nil {
		t.Fatal(err)
	}
	scoped := provider.(*Provider)
	scoped.db.SetMaxIdleConns(0) // no idle connection to fall back on
	count, release, err := newPersonCounts("ANA").prepare(scoped)(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer release()
	logins := people.loginCount()
	// The request ended and the token expired before the queued count ran.
	token = ""
	rows, err := count(context.Background())
	if err != nil || rows != 10 {
		t.Fatalf("rows = %d, %v", rows, err)
	}
	if people.loginCount() != logins {
		t.Fatal("the count must run on the connection opened during the request")
	}
}

func TestAPersonHasAtMostTwoBackgroundCounts(t *testing.T) {
	access, _ := countingAccess(t)
	provider, err := access.OpenProvider(context.Background(), "ANA", func() string { return "tok-ana" })
	if err != nil {
		t.Fatal(err)
	}
	counts := newPersonCounts("ANA")
	prepare := counts.prepare(provider.(*Provider))
	var releases []func()
	for range personCountLimit {
		_, release, err := prepare(context.Background())
		if err != nil {
			t.Fatal(err)
		}
		releases = append(releases, release)
	}
	if _, _, err := prepare(context.Background()); !errors.Is(err, errPersonCountsBusy) {
		t.Fatalf("a third count must wait, got %v", err)
	}
	releases[0]()
	_, release, err := prepare(context.Background())
	if err != nil {
		t.Fatalf("a finished count must free its slot: %v", err)
	}
	release()
	releases[1]()
}

func TestPersonCountKeysNeverMatchASource(t *testing.T) {
	counts := newPersonCounts(`ANA "X"`)
	for _, source := range []string{"DB.S.T", `"DB"."S"."T"`, `"a b"."c"`} {
		key := counts.key(source)
		if key == source || qualifiedIdentifier.MatchString(key) {
			t.Fatalf("key %q could be read as a source", key)
		}
		if newPersonCounts("BEN").key(source) == key {
			t.Fatal("two people must not share a key")
		}
	}
}
