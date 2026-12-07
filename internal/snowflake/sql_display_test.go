package snowflake

import "testing"

func TestDisplaySQLInlinesArgumentsOutsideQuotes(t *testing.T) {
	got := displaySQL(`SELECT "A?" FROM T WHERE B = ? AND C ILIKE ? AND D > ? LIMIT ?`, []any{"it's", nil, 2.5, 251})
	want := `SELECT "A?" FROM T WHERE B = 'it''s' AND C ILIKE NULL AND D > 2.5 LIMIT 251`
	if got != want {
		t.Fatalf("got %s\nwant %s", got, want)
	}
	if displaySQL("SELECT ? , ?", []any{true}) != "SELECT TRUE , ?" {
		t.Fatal("placeholders without an argument stay as written")
	}
}
