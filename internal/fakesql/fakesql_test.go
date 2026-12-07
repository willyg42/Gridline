package fakesql

import (
	"database/sql/driver"
	"errors"
	"testing"
)

func TestFakeDatabaseRecordsQueriesAndMatchesByText(t *testing.T) {
	db, fake := New(t,
		Response{Match: "FIRST", Columns: []string{"A"}, Rows: [][]driver.Value{{"one"}}},
		Response{Match: "SECOND", Err: errors.New("boom")},
	)
	var value string
	if err := db.QueryRow("SELECT FIRST", 7).Scan(&value); err != nil || value != "one" {
		t.Fatalf("value=%q err=%v", value, err)
	}
	if call := fake.LastCall(); call.ArgValues()[0] != int64(7) {
		t.Fatalf("args = %#v", call.ArgValues())
	}
	if _, err := db.Query("SELECT SECOND"); err == nil {
		t.Fatal("expected the scripted error")
	}
	if _, err := db.Query("SELECT UNSCRIPTED"); err == nil {
		t.Fatal("unscripted queries must fail loudly")
	}
	if fake.CallCount() != 3 {
		t.Fatalf("calls = %d", fake.CallCount())
	}
}
