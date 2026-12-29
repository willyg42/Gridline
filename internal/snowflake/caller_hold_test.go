package snowflake

import (
	"context"
	"database/sql/driver"
	"errors"
	"testing"

	"github.com/willyg42/gridline/internal/fakesql"
)

type countingConnector struct {
	driver.Connector
	opens *int
}

func (connector countingConnector) Connect(ctx context.Context) (driver.Conn, error) {
	*connector.opens++
	return connector.Connector.Connect(ctx)
}

func TestKeptConnectionsAreThePersonsAndNeverReplaced(t *testing.T) {
	access, recorder, _ := testCallerAccess(t, fakesql.Response{Match: "CURRENT_USER", Columns: []string{"U"}, Rows: [][]driver.Value{{"ANA"}}})
	opens := 0
	access.keptConnectorFor = func(login string) driver.Connector {
		return countingConnector{Connector: recorder.connectorFor(login), opens: &opens}
	}
	opened, err := access.HoldProvider(context.Background(), "ANA", "caller-ana")
	if err != nil {
		t.Fatal(err)
	}
	held := opened.(heldProvider)
	defer held.Close()
	if err := held.Check(context.Background()); err != nil {
		t.Fatal(err)
	}
	if logins := recorder.seen(); opens != heldConnections || len(logins) != 1 || logins[0] != "service-1.caller-ana" {
		t.Fatalf("%d connections as %v", opens, logins)
	}
	// Once they are gone there is no other way in.
	held.db.SetMaxIdleConns(0)
	if err := held.Check(context.Background()); !errors.Is(err, ErrHoldEnded) {
		t.Fatalf("err = %v", err)
	}
	if opens != heldConnections {
		t.Fatal("a new login was tried after the token's request")
	}
}

func TestConnectionsOfSomeoneElseAreNotKept(t *testing.T) {
	access, recorder, _ := testCallerAccess(t, fakesql.Response{Match: "CURRENT_USER", Columns: []string{"U"}, Rows: [][]driver.Value{{"BEN"}}})
	access.keptConnectorFor = recorder.connectorFor
	if _, err := access.HoldProvider(context.Background(), "ANA", "caller"); err == nil {
		t.Fatal("connections that are not the person's must be refused")
	}
	if _, err := access.HoldProvider(context.Background(), "ANA", ""); err == nil {
		t.Fatal("no caller token must open nothing: the service's own identity would read")
	}
}
