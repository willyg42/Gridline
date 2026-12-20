package model

import (
	"context"
	"strings"
	"testing"
	"time"
)

func TestParseAsOfAcceptsRecentPastTimesAndRoundsToTheSecond(t *testing.T) {
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	at, err := ParseAsOf("2026-12-19T09:14:00.750+02:00", now)
	if err != nil || !at.Equal(time.Date(2026, 12, 19, 7, 14, 0, 0, time.UTC)) {
		t.Fatalf("got %v, %v", at, err)
	}
}

func TestParseAsOfRefusesBadFutureAndTooOldTimes(t *testing.T) {
	now := time.Date(2026, 12, 20, 12, 0, 0, 0, time.UTC)
	for text, want := range map[string]string{
		"yesterday":            "date and time",
		"2026-12-19":           "date and time",
		"2026-12-21T00:00:00Z": "in the past",
		now.Add(-MaxAsOfAge - time.Hour).Format(time.RFC3339): "90 days",
	} {
		if _, err := ParseAsOf(text, now); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%q: expected an error containing %q, got %v", text, want, err)
		}
	}
	if _, err := ParseAsOf(now.Add(-MaxAsOfAge).Format(time.RFC3339), now); err != nil {
		t.Fatalf("exactly the retention limit is allowed: %v", err)
	}
}

func TestAsOfTravelsInTheContext(t *testing.T) {
	if _, ok := AsOfFrom(context.Background()); ok {
		t.Fatal("a plain context has no as-of time")
	}
	at := time.Date(2026, 12, 19, 7, 14, 0, 900, time.FixedZone("x", 3600))
	got, ok := AsOfFrom(WithAsOf(context.Background(), at))
	if !ok || got.Location() != time.UTC || got.Nanosecond() != 0 || !got.Equal(at.UTC().Truncate(time.Second)) {
		t.Fatalf("got %v %v", got, ok)
	}
}
