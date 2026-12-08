// Package fakesql is a scripted database/sql driver for tests: it answers SQL
// by substring and records every call, so warehouse code runs without a warehouse.
package fakesql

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

// Database is a scripted stand-in for Snowflake that plugs into
// database/sql. Tests queue responses matched by a substring of the SQL and
// then inspect exactly which queries and arguments the code under test sent,
// so executor paths run without a warehouse.
type Database struct {
	mu        sync.Mutex
	responses []*Response
	Calls     []Call
}

type Response struct {
	Match    string // substring of the SQL; empty matches anything
	Columns  []string
	Rows     [][]driver.Value
	Affected int64 // for statements run with ExecContext
	Err      error
	Times    int // how many times it may be used; 0 means unlimited
	used     int
}

type Call struct {
	Query string
	args  []driver.NamedValue
	exec  bool
}

func New(t *testing.T, responses ...Response) (*sql.DB, *Database) {
	t.Helper()
	fake := &Database{}
	for index := range responses {
		response := responses[index]
		fake.responses = append(fake.responses, &response)
	}
	db := sql.OpenDB(fakeConnector{fake})
	t.Cleanup(func() { _ = db.Close() })
	return db, fake
}

// NewConnector is New for code that opens its own pool from a connector.
func NewConnector(responses ...Response) (driver.Connector, *Database) {
	fake := &Database{}
	for index := range responses {
		response := responses[index]
		fake.responses = append(fake.responses, &response)
	}
	return fakeConnector{fake}, fake
}

func (fake *Database) respond(query string, args []driver.NamedValue, exec bool) (*Response, error) {
	fake.mu.Lock()
	defer fake.mu.Unlock()
	fake.Calls = append(fake.Calls, Call{Query: query, args: append([]driver.NamedValue(nil), args...), exec: exec})
	for _, response := range fake.responses {
		if response.Times > 0 && response.used >= response.Times {
			continue
		}
		if response.Match == "" || strings.Contains(query, response.Match) {
			response.used++
			return response, response.Err
		}
	}
	return nil, fmt.Errorf("fake database: no response for query: %s", query)
}

func (fake *Database) CallCount() int {
	fake.mu.Lock()
	defer fake.mu.Unlock()
	return len(fake.Calls)
}

func (fake *Database) LastCall() Call {
	fake.mu.Lock()
	defer fake.mu.Unlock()
	return fake.Calls[len(fake.Calls)-1]
}

// ArgValues returns the bound values of a call in order.
func (call Call) ArgValues() []any {
	values := make([]any, len(call.args))
	for index, arg := range call.args {
		values[index] = arg.Value
	}
	return values
}

type fakeConnector struct{ fake *Database }

func (connector fakeConnector) Connect(context.Context) (driver.Conn, error) {
	return fakeConn(connector), nil
}

func (connector fakeConnector) Driver() driver.Driver { return fakeDriver{} }

type fakeDriver struct{}

func (fakeDriver) Open(string) (driver.Conn, error) { return nil, errors.New("use the connector") }

type fakeConn struct{ fake *Database }

func (fakeConn) Prepare(string) (driver.Stmt, error) { return nil, errors.New("not supported") }

func (fakeConn) Close() error { return nil }

// Begin starts a transaction. BEGIN, COMMIT and ROLLBACK are recorded as calls
// so tests can check what ran together; nothing is undone on rollback.
func (conn fakeConn) Begin() (driver.Tx, error) {
	conn.fake.record("BEGIN")
	return fakeTx(conn), nil
}

type fakeTx struct{ fake *Database }

func (tx fakeTx) Commit() error {
	tx.fake.record("COMMIT")
	return nil
}

func (tx fakeTx) Rollback() error {
	tx.fake.record("ROLLBACK")
	return nil
}

func (fake *Database) record(query string) {
	fake.mu.Lock()
	defer fake.mu.Unlock()
	fake.Calls = append(fake.Calls, Call{Query: query, exec: true})
}

func (conn fakeConn) QueryContext(_ context.Context, query string, args []driver.NamedValue) (driver.Rows, error) {
	response, err := conn.fake.respond(query, args, false)
	if err != nil {
		return nil, err
	}
	return &fakeRows{columns: response.Columns, rows: response.Rows}, nil
}

func (conn fakeConn) ExecContext(_ context.Context, query string, args []driver.NamedValue) (driver.Result, error) {
	response, err := conn.fake.respond(query, args, true)
	if err != nil {
		return nil, err
	}
	return fakeResult(response.Affected), nil
}

type fakeResult int64

func (fakeResult) LastInsertId() (int64, error) { return 0, errors.New("not supported") }

func (result fakeResult) RowsAffected() (int64, error) { return int64(result), nil }

type fakeRows struct {
	columns []string
	rows    [][]driver.Value
	index   int
}

func (rows *fakeRows) Columns() []string { return rows.columns }

func (rows *fakeRows) Close() error { return nil }

func (rows *fakeRows) Next(destination []driver.Value) error {
	if rows.index >= len(rows.rows) {
		return io.EOF
	}
	copy(destination, rows.rows[rows.index])
	rows.index++
	return nil
}
