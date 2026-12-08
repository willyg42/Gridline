package model

import (
	"context"
	"errors"
	"time"
)

// A QuerySessionRecord is everything about a query session that outlives one
// request: who opened it, its definition, its lifetime and whether it was
// cancelled. Any server instance can serve its pages from this alone. See
// docs/shared-state-design.md.
type QuerySessionRecord struct {
	ID          string
	Owner       string
	Spec        QuerySpec
	CreatedAt   time.Time
	ExpiresAt   time.Time
	CancelledAt *time.Time
}

// ErrQuerySessionCapacity means the store holds as many sessions as it may.
var ErrQuerySessionCapacity = errors.New("query session capacity reached; close an inactive worksheet or retry shortly")

// QuerySessionRepository keeps query-session records. Get returns a record
// whatever its owner (the caller checks); Cancel and Delete act only on the
// owner's record. Expired records are never returned.
type QuerySessionRepository interface {
	Create(ctx context.Context, record QuerySessionRecord) error
	Get(ctx context.Context, id string, now time.Time) (QuerySessionRecord, bool, error)
	Cancel(ctx context.Context, id, owner string, at time.Time) (bool, error)
	Delete(ctx context.Context, id, owner string) (bool, error)
	DeleteAll(ctx context.Context) error
	DeleteExpired(ctx context.Context, now time.Time) (int64, error)
}
