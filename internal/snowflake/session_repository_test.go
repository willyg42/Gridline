package snowflake

import (
	"context"
	"database/sql/driver"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

const sessionTable = "GRIDLINE_APP.APP.QUERY_SESSIONS"

func TestSessionRepositoryStoresTheDefinition(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"SESSION_ID"}},
		fakesql.Response{Match: "INSERT INTO", Affected: 1},
	)
	repository, err := newSessionRepository(db, sessionTable)
	if err != nil {
		t.Fatal(err)
	}
	created := time.Date(2026, 12, 8, 9, 0, 0, 0, time.FixedZone("CST", -6*3600))
	spec := model.QuerySpec{Source: "DB.S.T", Limit: 25, Columns: []string{"a"}, Filters: []model.Filter{{Column: "a", Operator: "equals", Value: "x"}}}
	record := model.QuerySessionRecord{ID: "s1", Owner: "ANA", Spec: spec, CreatedAt: created, ExpiresAt: created.Add(30 * time.Minute)}
	if err := repository.Create(context.Background(), record); err != nil {
		t.Fatal(err)
	}
	args := fake.LastCall().ArgValues()
	if args[0] != "s1" || args[1] != "ANA" {
		t.Fatalf("args = %v", args)
	}
	var stored model.QuerySpec
	if err := json.Unmarshal([]byte(args[2].(string)), &stored); err != nil || stored.Source != "DB.S.T" || stored.Filters[0].Value != "x" {
		t.Fatalf("definition = %v, %v", args[2], err)
	}
	if at := args[3].(time.Time); at.Location() != time.UTC || !at.Equal(created) {
		t.Fatalf("created must be stored as UTC: %v", at)
	}
}

func TestSessionRepositoryReadsARecord(t *testing.T) {
	definition, _ := json.Marshal(model.QuerySpec{Source: "DB.S.T", Limit: 25})
	created := time.Date(2026, 12, 8, 15, 0, 0, 0, time.UTC)
	cancelled := created.Add(time.Minute)
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"SESSION_ID"}},
		fakesql.Response{Match: "SELECT OWNER", Columns: []string{"OWNER", "DEFINITION", "CREATED_AT", "EXPIRES_AT", "CANCELLED_AT"},
			Rows: [][]driver.Value{{"ANA", string(definition), created, created.Add(30 * time.Minute), cancelled}}, Times: 1},
		fakesql.Response{Match: "SELECT OWNER", Columns: []string{"OWNER"}},
	)
	repository, err := newSessionRepository(db, sessionTable)
	if err != nil {
		t.Fatal(err)
	}
	record, found, err := repository.Get(context.Background(), "s1", created)
	if err != nil || !found {
		t.Fatalf("found = %v, %v", found, err)
	}
	if record.Owner != "ANA" || record.Spec.Source != "DB.S.T" || record.CancelledAt == nil || !record.CancelledAt.Equal(cancelled) {
		t.Fatalf("record = %+v", record)
	}
	// Expired records are filtered in SQL, so an expired id finds nothing.
	if !strings.Contains(fake.LastCall().Query, "EXPIRES_AT > ?") {
		t.Fatalf("query = %s", fake.LastCall().Query)
	}
	if _, found, err := repository.Get(context.Background(), "gone", created); err != nil || found {
		t.Fatalf("missing record: found = %v, %v", found, err)
	}
}

func TestSessionRepositoryActsOnlyOnTheOwnersRecord(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"SESSION_ID"}},
		fakesql.Response{Match: "UPDATE", Affected: 0, Times: 1},
		fakesql.Response{Match: "UPDATE", Affected: 1},
		fakesql.Response{Match: "DELETE FROM", Affected: 1},
	)
	repository, err := newSessionRepository(db, sessionTable)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	if ok, err := repository.Cancel(context.Background(), "s1", "BEN", now); err != nil || ok {
		t.Fatalf("someone else's cancel: %v, %v", ok, err)
	}
	if call := fake.LastCall(); !strings.Contains(call.Query, "OWNER = ?") || call.ArgValues()[2] != "BEN" {
		t.Fatalf("cancel must filter by owner: %s %v", call.Query, call.ArgValues())
	}
	if ok, err := repository.Cancel(context.Background(), "s1", "ANA", now); err != nil || !ok {
		t.Fatalf("owner's cancel: %v, %v", ok, err)
	}
	if !strings.Contains(fake.LastCall().Query, "COALESCE(CANCELLED_AT") {
		t.Fatal("a second cancel must keep the first time")
	}
	if ok, err := repository.Delete(context.Background(), "s1", "ANA"); err != nil || !ok {
		t.Fatalf("delete: %v, %v", ok, err)
	}
	if call := fake.LastCall(); !strings.Contains(call.Query, "SESSION_ID = ? AND OWNER = ?") {
		t.Fatalf("delete must filter by owner: %s", call.Query)
	}
	if _, err := repository.DeleteExpired(context.Background(), now); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(fake.LastCall().Query, "EXPIRES_AT <= ?") {
		t.Fatalf("sweep query = %s", fake.LastCall().Query)
	}
}

func TestSessionTableNameIsValidated(t *testing.T) {
	if _, err := OpenSessionRepository(Settings{}, "T; DROP TABLE X"); err == nil {
		t.Fatal("an invalid table name must be refused before connecting")
	}
}

func TestSessionRepositoryImplementsTheModel(t *testing.T) {
	var _ model.QuerySessionRepository = (*SessionRepository)(nil)
}
