package server

import (
	"context"
	"net/http"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// asOfHeader names, in a request, the time to read the table as of (RFC 3339).
// Without it the request reads the table as it is now.
const asOfHeader = "X-Gridline-As-Of"

// withAsOfFrom reads a request's pinned time. It answers a status and message
// when the time is unusable or the data source cannot read as of a time.
func (app application) withAsOfFrom(ctx context.Context, raw string) (context.Context, int, string) {
	at, err := model.ParseAsOf(raw, time.Now())
	if err != nil {
		return ctx, http.StatusBadRequest, err.Error()
	}
	if provider, err := app.providerFor(ctx); err == nil {
		if capable, ok := provider.(model.AsOfProvider); !ok || !capable.SupportsAsOf() {
			return ctx, http.StatusBadRequest, "this data source cannot be shown as of an earlier time"
		}
	}
	return model.WithAsOf(ctx, at), 0, ""
}

// asOfText is the pinned time of a request as stored in a ticket, or "".
func asOfText(ctx context.Context) string {
	if at, ok := model.AsOfFrom(ctx); ok {
		return at.Format(time.RFC3339)
	}
	return ""
}

// pinnedContext carries a stored pinned time (RFC 3339) back onto a context, for
// work that continues after the request that pinned it. An empty or unreadable
// time leaves the context as it is.
func pinnedContext(ctx context.Context, asOf string) context.Context {
	if asOf == "" {
		return ctx
	}
	if at, err := time.Parse(time.RFC3339, asOf); err == nil {
		return model.WithAsOf(ctx, at)
	}
	return ctx
}
