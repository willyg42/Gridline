package main

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"strings"
	"sync"
	"testing"
)

// fakeDatabase is a scripted stand-in for Snowflake that plugs into
// database/sql. Tests queue responses matched by a substring of the SQL and
// then inspect exactly which queries and arguments the code under test sent,
// so executor paths run without a warehouse.
type fakeDatabase struct {
	mu        sync.Mutex
	responses []*fakeResponse
	calls     []fakeCall
}

type fakeResponse struct {
	match    string // substring of the SQL; empty matches anything
	columns  []string
	rows     [][]driver.Value
	affected int64 // for statements run with ExecContext
	err      error
	times    int // how many times it may be used; 0 means unlimited
	used     int
}

type fakeCall struct {
	query string
	args  []driver.NamedValue
	exec  bool
}

func newFakeDatabase(t *testing.T, responses ...fakeResponse) (*sql.DB, *fakeDatabase) {
	t.Helper()
	fake := &fakeDatabase{}
	for index := range responses {
		response := responses[index]
		fake.responses = append(fake.responses, &response)
	}
	db := sql.OpenDB(fakeConnector{fake})
	t.Cleanup(func() { _ = db.Close() })
	return db, fake
}

func (fake *fakeDatabase) respond(query string, args []driver.NamedValue, exec bool) (*fakeResponse, error) {
	fake.mu.Lock()
	defer fake.mu.Unlock()
	fake.calls = append(fake.calls, fakeCall{query: query, args: append([]driver.NamedValue(nil), args...), exec: exec})
	for _, response := range fake.responses {
		if response.times > 0 && response.used >= response.times {
			continue
		}
		if response.match == "" || strings.Contains(query, response.match) {
			response.used++
			return response, response.err
		}
	}
	return nil, fmt.Errorf("fake database: no response for query: %s", query)
}

func (fake *fakeDatabase) callCount() int {
	fake.mu.Lock()
	defer fake.mu.Unlock()
	return len(fake.calls)
}

func (fake *fakeDatabase) lastCall() fakeCall {
	fake.mu.Lock()
	defer fake.mu.Unlock()
	return fake.calls[len(fake.calls)-1]
}

// argValues returns the bound values of a call in order.
func (call fakeCall) argValues() []any {
	values := make([]any, len(call.args))
	for index, arg := range call.args {
		values[index] = arg.Value
	}
	return values
}

type fakeConnector struct{ fake *fakeDatabase }

func (connector fakeConnector) Connect(context.Context) (driver.Conn, error) {
	return fakeConn(connector), nil
}
func (connector fakeConnector) Driver() driver.Driver { return fakeDriver{} }

type fakeDriver struct{}

func (fakeDriver) Open(string) (driver.Conn, error) { return nil, errors.New("use the connector") }

type fakeConn struct{ fake *fakeDatabase }

func (fakeConn) Prepare(string) (driver.Stmt, error) { return nil, errors.New("not supported") }
func (fakeConn) Close() error                        { return nil }
func (fakeConn) Begin() (driver.Tx, error)           { return nil, errors.New("not supported") }

func (conn fakeConn) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	response, err := conn.fake.respond(query, args, false)
	if err != nil {
		return nil, err
	}
	return &fakeRows{columns: response.columns, rows: response.rows}, nil
}

func (conn fakeConn) ExecContext(_ context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	response, err := conn.fake.respond(query, args, true)
	if err != nil {
		return nil, err
	}
	return fakeResult(response.affected), nil
}

type fakeResult int64

func (fakeResult) LastInsertId() (int64, error)        { return 0, errors.New("not supported") }
func (result fakeResult) RowsAffected() (int64, error) { return int64(result), nil }

type fakeRows struct {
	columns []string
	rows    [][]driver.Value
	index   int
}

func (rows *fakeRows) Columns() []string { return rows.columns }
func (rows *fakeRows) Close() error      { return nil }
func (rows *fakeRows) Next(destination []driver.Value) error {
	if rows.index >= len(rows.rows) {
		return io.EOF
	}
	copy(destination, rows.rows[rows.index])
	rows.index++
	return nil
}

func TestFakeDatabaseRecordsQueriesAndMatchesByText(t *testing.T) {
	db, fake := newFakeDatabase(t,
		fakeResponse{match: "FIRST", columns: []string{"A"}, rows: [][]driver.Value{{"one"}}},
		fakeResponse{match: "SECOND", err: errors.New("boom")},
	)
	var value string
	if err := db.QueryRow("SELECT FIRST", 7).Scan(&value); err != nil || value != "one" {
		t.Fatalf("value=%q err=%v", value, err)
	}
	if call := fake.lastCall(); call.argValues()[0] != int64(7) {
		t.Fatalf("args = %#v", call.argValues())
	}
	if _, err := db.Query("SELECT SECOND"); err == nil {
		t.Fatal("expected the scripted error")
	}
	if _, err := db.Query("SELECT UNSCRIPTED"); err == nil {
		t.Fatal("unscripted queries must fail loudly")
	}
	if fake.callCount() != 3 {
		t.Fatalf("calls = %d", fake.callCount())
	}
}
