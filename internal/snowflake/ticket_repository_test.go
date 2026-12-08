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

const ticketTable = "GRIDLINE_APP.APP.EXPORT_TICKETS"

func TestTicketRepositoryStoresTheWholeTicket(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"TICKET_ID"}},
		fakesql.Response{Match: "INSERT INTO", Affected: 1},
	)
	repository, err := newTicketRepository(db, ticketTable)
	if err != nil {
		t.Fatal(err)
	}
	expires := time.Date(2026, 12, 8, 10, 2, 0, 0, time.FixedZone("CST", -6*3600))
	ticket := model.ExportTicket{ID: "t1", Owner: "ANA", Spec: model.QuerySpec{Source: "DB.S.T"}, Pivot: &model.PivotSpec{Source: "DB.S.T"},
		MeasureNames: []string{"Sales"}, FileName: "orders.csv", Format: "csv", RowLimit: 1000, ExpiresAt: expires}
	if err := repository.Create(context.Background(), ticket); err != nil {
		t.Fatal(err)
	}
	args := fake.LastCall().ArgValues()
	if args[0] != "t1" || args[1] != "ANA" {
		t.Fatalf("args = %v", args)
	}
	var stored model.ExportTicket
	if err := json.Unmarshal([]byte(args[2].(string)), &stored); err != nil {
		t.Fatal(err)
	}
	if stored.Pivot == nil || stored.MeasureNames[0] != "Sales" || stored.Format != "csv" || stored.RowLimit != 1000 || stored.FileName != "orders.csv" {
		t.Fatalf("stored = %+v", stored)
	}
	if strings.Contains(args[2].(string), "ANA") {
		t.Fatal("the owner is a column of its own, not part of the definition")
	}
	if at := args[3].(time.Time); at.Location() != time.UTC || !at.Equal(expires) {
		t.Fatalf("expiry must be stored as UTC: %v", at)
	}
}

func TestTicketIsTakenOnceByItsOwner(t *testing.T) {
	definition, _ := json.Marshal(model.ExportTicket{Spec: model.QuerySpec{Source: "DB.S.T"}, FileName: "f.csv", Format: "csv", RowLimit: 5})
	expires := time.Date(2026, 12, 8, 16, 2, 0, 0, time.UTC)
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"TICKET_ID"}},
		fakesql.Response{Match: "SELECT DEFINITION", Columns: []string{"DEFINITION", "EXPIRES_AT"}, Rows: [][]driver.Value{{string(definition), expires}}, Times: 2},
		fakesql.Response{Match: "DELETE FROM", Affected: 1, Times: 1},
		fakesql.Response{Match: "DELETE FROM", Affected: 0},
	)
	repository, err := newTicketRepository(db, ticketTable)
	if err != nil {
		t.Fatal(err)
	}
	now := expires.Add(-time.Minute)
	ticket, ok, err := repository.Take(context.Background(), "t1", "ANA", now)
	if err != nil || !ok || ticket.Spec.Source != "DB.S.T" || ticket.Owner != "ANA" || ticket.RowLimit != 5 {
		t.Fatalf("take = %+v, %v, %v", ticket, ok, err)
	}
	if call := fake.LastCall(); !strings.Contains(call.Query, "TICKET_ID = ? AND OWNER = ?") {
		t.Fatalf("the delete must name the owner: %s", call.Query)
	}
	// Another instance read the same row before the delete; its delete removes
	// nothing, so it must not get the ticket.
	if _, ok, err := repository.Take(context.Background(), "t1", "ANA", now); err != nil || ok {
		t.Fatalf("a second take: %v, %v", ok, err)
	}
}

func TestTicketReadFiltersOwnerAndExpiry(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"TICKET_ID"}},
		fakesql.Response{Match: "SELECT DEFINITION", Columns: []string{"DEFINITION", "EXPIRES_AT"}},
	)
	repository, err := newTicketRepository(db, ticketTable)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok, err := repository.Take(context.Background(), "t1", "BEN", time.Now()); err != nil || ok {
		t.Fatalf("take = %v, %v", ok, err)
	}
	if query := fake.LastCall().Query; !strings.Contains(query, "OWNER = ?") || !strings.Contains(query, "EXPIRES_AT > ?") {
		t.Fatalf("query = %s", query)
	}
	if args := fake.LastCall().ArgValues(); args[1] != "BEN" {
		t.Fatalf("args = %v", args)
	}
}

func TestTicketRepositoryImplementsTheModel(t *testing.T) {
	var _ model.ExportTicketRepository = (*TicketRepository)(nil)
	if _, err := OpenTicketRepository(Settings{}, "bad name;"); err == nil {
		t.Fatal("an invalid table name must be refused before connecting")
	}
}
