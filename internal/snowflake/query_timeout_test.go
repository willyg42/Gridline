package snowflake

import (
	"testing"
	"time"
)

func TestQueryTimeoutFrom(t *testing.T) {
	for value, want := range map[string]time.Duration{
		"":      60 * time.Second,
		"abc":   60 * time.Second,
		"5":     60 * time.Second,
		"9":     60 * time.Second,
		"10":    10 * time.Second,
		" 300 ": 300 * time.Second,
		"1800":  30 * time.Minute,
		"1801":  60 * time.Second,
		"-30":   60 * time.Second,
	} {
		if got := queryTimeoutFrom(value); got != want {
			t.Errorf("%q: got %v, want %v", value, got, want)
		}
	}
}
