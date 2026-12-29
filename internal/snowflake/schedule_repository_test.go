package snowflake

import (
	"context"
	"database/sql/driver"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

const scheduleTable = "GRIDLINE_APP.APP.SCHEDULES"

func TestScheduleChangesNameWhatTheyExpect(t *testing.T) {
	var _ model.ScheduleRepository = (*ScheduleRepository)(nil)
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"SCHEDULE_ID"}},
		fakesql.Response{Match: "INSERT INTO", Affected: 0},
		fakesql.Response{Match: "UPDATE", Affected: 1},
	)
	repository, err := newScheduleRepository(db, scheduleTable)
	if err != nil {
		t.Fatal(err)
	}
	ctx, now := context.Background(), time.Date(2026, 12, 29, 7, 0, 0, 0, time.FixedZone("CST", -6*3600))
	schedule := model.StoredSchedule{ID: "s1", Owner: "ANA", Revision: 4, Definition: []byte(`{"name":"secret"}`), CreatedAt: now, UpdatedAt: now}
	if err := repository.Create(ctx, schedule, 10); !errors.Is(err, model.ErrScheduleCapacity) {
		t.Fatalf("create past the limit: %v", err)
	}
	check := func(what string, done bool, err error, parts ...string) {
		t.Helper()
		call := fake.LastCall()
		if !done || err != nil {
			t.Fatalf("%s: %v %v", what, done, err)
		}
		for _, part := range parts {
			if !strings.Contains(call.Query, part) {
				t.Fatalf("%s lacks %s: %s", what, part, call.Query)
			}
		}
		if strings.Count(call.Query, "?") != len(call.ArgValues()) || strings.Contains(call.Query, "secret") {
			t.Fatalf("%s: %s %v", what, call.Query, call.ArgValues())
		}
		for _, value := range call.ArgValues() {
			if at, ok := value.(time.Time); ok && at.Location() != time.UTC {
				t.Fatalf("%s binds a time that is not UTC: %v", what, at)
			}
		}
	}
	done, err := repository.Save(ctx, schedule)
	check("save", done, err, "REVISION = ?", "DELETED_AT IS NULL")
	done, err = repository.Claim(ctx, "s1", 4, "run", now, now)
	check("claim", done, err, "LEASE_HOLDER IS NULL OR LEASE_UNTIL <= ?", "REVISION = ?")
	done, err = repository.Renew(ctx, "s1", "run", now)
	check("renew", done, err, "LEASE_HOLDER = ?")
	done, err = repository.BeginSend(ctx, "s1", 4, "run", now)
	check("send", done, err, "SENDING_AT IS NULL", "LEASE_UNTIL > ?", "REVISION = ?")
	done, err = repository.Finish(ctx, schedule, "run")
	check("finish", done, err, "SENDING_AT = NULL", "AND LEASE_HOLDER = ?")
}

func TestStoredSchedulesAreReadBack(t *testing.T) {
	at := time.Date(2026, 12, 29, 13, 0, 0, 0, time.UTC)
	db, _ := fakesql.New(t,
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"SCHEDULE_ID"}},
		fakesql.Response{Match: "WHERE OWNER = ?", Columns: strings.Split(scheduleColumns, ", "), Rows: [][]driver.Value{
			{"s1", "ANA", int64(2), `{}`, at, at, nil, "run", at, at},
			{"s2", "ANA", int64(1), `{}`, at, at, at, nil, nil, nil},
		}},
	)
	repository, err := newScheduleRepository(db, scheduleTable)
	if err != nil {
		t.Fatal(err)
	}
	found, err := repository.ListOwned(context.Background(), "ANA")
	if err != nil || len(found) != 2 {
		t.Fatalf("found = %v, %v", found, err)
	}
	if found[0].Holder != "run" || found[0].SendingAt == nil || found[0].DeletedAt != nil || !found[0].LeaseUntil.Equal(at) || found[1].DeletedAt == nil || found[1].Holder != "" {
		t.Fatalf("found = %+v", found)
	}
}
