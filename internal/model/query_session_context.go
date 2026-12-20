package model

import (
	"context"
	"time"
)

type querySessionKey struct{}

// QuerySessionContext says which query session a page request belongs to and
// when that session ends. A provider may keep work for the session's later
// pages (see the Snowflake provider's saved results) and must drop it when the
// session ends.
type QuerySessionContext struct {
	ID      string
	Expires time.Time
}

// WithQuerySession records the query session a page request belongs to.
func WithQuerySession(ctx context.Context, session QuerySessionContext) context.Context {
	return context.WithValue(ctx, querySessionKey{}, session)
}

// QuerySessionFrom returns the query session a request belongs to, if any.
func QuerySessionFrom(ctx context.Context) (QuerySessionContext, bool) {
	session, ok := ctx.Value(querySessionKey{}).(QuerySessionContext)
	return session, ok && session.ID != ""
}

// QuerySessionReleaser is implemented by providers that keep work for a query
// session; ReleaseQuerySession drops it when the session is closed or cancelled.
type QuerySessionReleaser interface {
	ReleaseQuerySession(id string)
}
