package snowflake

import "testing"

func TestSourceTypesReadAsSnowflakeDeclaresThem(t *testing.T) {
	for _, item := range []struct {
		databaseType     string
		precision, scale int64
		decimal          bool
		length           int64
		lengthKnown      bool
		want             string
	}{
		{"FIXED", 18, 2, true, 0, false, "NUMBER(18,2)"},
		{"FIXED", 0, 0, false, 0, false, "NUMBER"},
		{"TEXT", 0, 0, false, 16, true, "VARCHAR(16)"},
		{"TEXT", 0, 0, false, 0, false, "VARCHAR"},
		{"REAL", 0, 0, false, 0, false, "FLOAT"},
		{"TIMESTAMP_NTZ", 0, 0, false, 0, false, "TIMESTAMP_NTZ"},
	} {
		if got := snowflakeSourceType(item.databaseType, item.precision, item.scale, item.decimal, item.length, item.lengthKnown); got != item.want {
			t.Fatalf("%s = %q, want %q", item.databaseType, got, item.want)
		}
	}
}
