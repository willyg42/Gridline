package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

const auditTable = "GRIDLINE_APP.APP.AUDIT_LOG"

func TestAuditEventsAreInsertedOnceAndNeverChanged(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"EVENT_ID"}},
		fakesql.Response{Match: "INSERT INTO", Affected: 1},
	)
	repository, err := newAuditRepository(db, auditTable)
	if err != nil {
		t.Fatal(err)
	}
	rows := int64(12)
	at := time.Date(2026, 12, 29, 7, 0, 0, 0, time.FixedZone("CST", -6*3600))
	event := model.AuditEvent{ID: "e1", At: at, Person: "ANA", Action: model.AuditScheduleSend, Source: "DB.S.T", Columns: []string{"REGION"}, Restricted: []string{"PAY: used"}, People: []string{"a@example.com"}, Rows: &rows, QueryID: "q"}
	if err := repository.Append(context.Background(), event); err != nil {
		t.Fatal(err)
	}
	call := fake.LastCall()
	args := call.ArgValues()
	if !strings.Contains(call.Query, "NOT EXISTS") || strings.Contains(call.Query, "ANA") {
		t.Fatalf("query = %s", call.Query)
	}
	if args[0] != "e1" || args[2] != "ANA" || args[7] != `["REGION"]` || args[8] != `["PAY: used"]` || args[9] != `["a@example.com"]` || args[12] != int64(12) || args[14] != "e1" {
		t.Fatalf("args = %v", args)
	}
	if stored := args[1].(time.Time); stored.Location() != time.UTC || !stored.Equal(at) {
		t.Fatalf("stored at %v", stored)
	}
}

func TestAuditFiltersAreBoundAndPaged(t *testing.T) {
	at := time.Date(2026, 12, 29, 13, 0, 0, 0, time.UTC)
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"EVENT_ID"}},
		fakesql.Response{Match: "SELECT EVENT_ID, HAPPENED_AT", Columns: strings.Split(auditColumns, ", "), Rows: [][]driver.Value{
			{"e1", at, "ANA", model.AuditExportFinish, "f.csv", nil, "DB.S.T", `["REGION"]`, `["PAY: used"]`, "[]", "", "complete", int64(5), "q1"},
			{"e0", at, "ANA", model.AuditExportAsk, "f.csv", nil, "DB.S.T", nil, nil, nil, "", "", nil, nil},
		}},
	)
	repository, err := newAuditRepository(db, auditTable)
	if err != nil {
		t.Fatal(err)
	}
	events, err := repository.List(context.Background(), model.AuditFilter{Only: "ANA", Person: "an", Action: model.AuditExportFinish, Source: "x' OR 1=1", Restricted: true, From: at, To: at, BeforeAt: at, BeforeID: "e2", Limit: 50})
	if err != nil {
		t.Fatal(err)
	}
	if len(events) != 2 || *events[0].Rows != 5 || events[0].Columns[0] != "REGION" || events[0].Restricted[0] != "PAY: used" || events[1].Rows != nil {
		t.Fatalf("events = %+v", events)
	}
	call := fake.LastCall()
	for _, part := range []string{"PERSON = ?", "ACTION = ?", "RESTRICTED_COLUMNS <> ?", "HAPPENED_AT >= ?", "HAPPENED_AT < ?", "EVENT_ID < ?", "LIMIT 50"} {
		if !strings.Contains(call.Query, part) {
			t.Fatalf("query lacks %s: %s", part, call.Query)
		}
	}
	if strings.Contains(call.Query, "OR 1=1") || strings.Count(call.Query, "?") != len(call.ArgValues()) {
		t.Fatalf("query = %s, args = %v", call.Query, call.ArgValues())
	}
}

func TestAuditTableNameIsChecked(t *testing.T) {
	var _ model.AuditRepository = (*AuditRepository)(nil)
	if _, err := OpenAuditRepository(Settings{}, "bad name;"); err == nil {
		t.Fatal("an invalid table name must be refused before connecting")
	}
}
