package model

import (
	"context"
	"errors"
	"time"
)

// A request may read a table as it was at an earlier time, where the source
// keeps history (Snowflake time travel). The time travels in the request's
// context so every query of that request reads the same moment, whichever
// code path builds it.

// MaxAsOfAge is how far back a pinned time may reach: the longest time travel
// retention Snowflake offers.
const MaxAsOfAge = 90 * 24 * time.Hour

type asOfKey struct{}

// WithAsOf records the time a request reads its source as of.
func WithAsOf(ctx context.Context, at time.Time) context.Context {
	return context.WithValue(ctx, asOfKey{}, at.UTC().Truncate(time.Second))
}

// AsOfFrom returns the time a request reads as of, if it has one.
func AsOfFrom(ctx context.Context) (time.Time, bool) {
	at, ok := ctx.Value(asOfKey{}).(time.Time)
	return at, ok
}

// ParseAsOf reads and checks a pinned time: RFC 3339, already past, and within
// the retention a source could still hold.
func ParseAsOf(text string, now time.Time) (time.Time, error) {
	at, err := time.Parse(time.RFC3339, text)
	if err != nil {
		return time.Time{}, errors.New("the as-of time must be a date and time such as 2026-12-18T09:14:00Z")
	}
	at = at.UTC().Truncate(time.Second)
	if at.After(now) {
		return time.Time{}, errors.New("the as-of time must be in the past")
	}
	if now.Sub(at) > MaxAsOfAge {
		return time.Time{}, errors.New("the as-of time is more than 90 days ago, beyond what Snowflake keeps")
	}
	return at, nil
}

// AsOfProvider is implemented by providers that can read a source as of a time.
type AsOfProvider interface {
	SupportsAsOf() bool
}
