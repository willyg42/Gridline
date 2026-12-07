package server

import (
	"context"
	"net/http"
)

// A Principal is the person a request runs as. Everything that is cached or
// stored on behalf of a request is keyed by it, so that a result computed under
// one person's Snowflake privileges is never served to someone else.
//
// Today every deployment has one identity per running process: the person at
// the keyboard in local mode, or the one service identity in a managed
// deployment. Both resolve to localPrincipal, so behavior is unchanged. A
// deployment that runs each person's queries under their own Snowflake identity
// (see docs/archive/hosted-identity-spike.md) supplies an identityResolver that returns
// a distinct Principal per verified person.
type Principal struct {
	// ID is a stable, verified identifier for the person. It must come from
	// Snowflake or another verified source, never from a request body, query
	// string, or an unsigned header.
	ID string
}

const localPrincipalID = "local"

// localPrincipal is the single identity of a local or managed deployment.
var localPrincipal = Principal{ID: localPrincipalID}

// An identityResolver decides who made a request. It returns an error when the
// request carries no valid identity, which the middleware turns into a 401.
type identityResolver func(*http.Request) (Principal, error)

// localIdentity is the resolver for deployments with one identity.
func localIdentity(*http.Request) (Principal, error) { return localPrincipal, nil }

type principalContextKey struct{}

func withPrincipal(ctx context.Context, principal Principal) context.Context {
	return context.WithValue(ctx, principalContextKey{}, principal)
}

// principalFrom returns the principal a request runs as. A context that never
// went through the middleware (for example a background job or a direct call in
// a test) runs as the local principal.
func principalFrom(ctx context.Context) Principal {
	if principal, ok := ctx.Value(principalContextKey{}).(Principal); ok && principal.ID != "" {
		return principal
	}
	return localPrincipal
}
