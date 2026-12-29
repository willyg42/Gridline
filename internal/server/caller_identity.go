package server

import (
	"context"
	"crypto/sha256"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
	"github.com/willyg42/gridline/internal/snowflake"
)

// Hosted deployments can run each person's queries as that person (caller's
// rights). The identity comes from Snowflake: the caller token is used to log
// in and SELECT CURRENT_USER() names the person. The user header Snowflake's
// ingress adds is only compared with that answer, never trusted alone.

// CallerSource is what the warehouse provides for caller's rights.
type CallerSource interface {
	// CurrentUser logs in with the caller token and returns Snowflake's answer
	// to who that is.
	CurrentUser(ctx context.Context, callerToken string) (string, error)
	// OpenProvider opens a provider whose connections log in with the latest
	// caller token of one person.
	OpenProvider(ctx context.Context, person string, latestToken func() string) (model.TableProvider, error)
}

const (
	// A verified token is trusted for a minute: less than the 120-second
	// default validity, so a token is never used long after Snowflake would
	// refuse it.
	callerVerifiedFor = time.Minute
	callerVerifyMax   = 4096
	callerVerifyWait  = 20 * time.Second
)

var errNotSignedIn = errors.New("request did not come through Snowflake's sign-in")

type callerCheck struct {
	ready   chan struct{} // closed when Snowflake has answered
	user    string
	err     error
	expires time.Time
}

type callerIdentity struct {
	source CallerSource
	logger *slog.Logger
	now    func() time.Time
	ttl    time.Duration
	max    int

	mu sync.Mutex
	// checks is keyed by a hash of the token, so tokens are not kept as keys.
	checks map[[sha256.Size]byte]*callerCheck
	// latest holds each person's most recent verified token, for opening new
	// connections in their pool. It is never logged or sent anywhere else.
	latest map[string]string
}

func newCallerIdentity(source CallerSource, logger *slog.Logger) *callerIdentity {
	if logger == nil {
		logger = slog.Default()
	}
	return &callerIdentity{
		source: source, logger: logger, now: time.Now, ttl: callerVerifiedFor, max: callerVerifyMax,
		checks: make(map[[sha256.Size]byte]*callerCheck), latest: make(map[string]string),
	}
}

// hasSeen says whether a person of that name has signed in here since the
// server started.
func (identity *callerIdentity) hasSeen(person string) bool {
	if identity == nil {
		return false
	}
	identity.mu.Lock()
	defer identity.mu.Unlock()
	for name := range identity.latest {
		if strings.EqualFold(name, person) {
			return true
		}
	}
	return false
}

// resolve is the identityResolver for caller's rights. A request without both
// ingress headers did not come through Snowflake's sign-in and is refused.
func (identity *callerIdentity) resolve(r *http.Request) (Principal, error) {
	token := strings.TrimSpace(r.Header.Get(snowflake.CallerTokenHeader))
	claimed := strings.TrimSpace(r.Header.Get(snowflake.CallerUserHeader))
	if token == "" || claimed == "" {
		return Principal{}, errNotSignedIn
	}
	user, err := identity.verify(r.Context(), token)
	if err != nil {
		return Principal{}, err
	}
	if !strings.EqualFold(claimed, user) {
		identity.logger.Warn("caller user header disagrees with Snowflake; request refused", "path", r.URL.Path)
		return Principal{}, errNotSignedIn
	}
	identity.mu.Lock()
	identity.latest[user] = token
	identity.mu.Unlock()
	return Principal{ID: user}, nil
}

// verify asks Snowflake who a token belongs to, once per token while the answer
// is fresh. Concurrent requests with the same token wait for one answer. A
// failure is not remembered.
func (identity *callerIdentity) verify(ctx context.Context, token string) (string, error) {
	key := sha256.Sum256([]byte(token))
	now := identity.now()
	identity.mu.Lock()
	check, ok := identity.checks[key]
	if ok {
		select {
		case <-check.ready:
			if !now.Before(check.expires) {
				delete(identity.checks, key)
				ok = false
			}
		default:
		}
	}
	if ok {
		identity.mu.Unlock()
		select {
		case <-check.ready:
			return check.user, check.err
		case <-ctx.Done():
			return "", ctx.Err()
		}
	}
	if len(identity.checks) >= identity.max {
		identity.dropExpiredLocked(now)
		if len(identity.checks) >= identity.max {
			identity.mu.Unlock()
			return "", errTooManyPeople
		}
	}
	check = &callerCheck{ready: make(chan struct{})}
	identity.checks[key] = check
	identity.mu.Unlock()

	verifyCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), callerVerifyWait)
	defer cancel()
	user, err := identity.source.CurrentUser(verifyCtx, token)
	identity.mu.Lock()
	check.user, check.err, check.expires = user, err, identity.now().Add(identity.ttl)
	if err != nil {
		delete(identity.checks, key)
		identity.logger.Warn("could not identify the Snowflake caller", "error", err)
		check.err = errNotSignedIn
	}
	identity.mu.Unlock()
	close(check.ready)
	return check.user, check.err
}

func (identity *callerIdentity) dropExpiredLocked(now time.Time) {
	for key, check := range identity.checks {
		select {
		case <-check.ready:
			if !now.Before(check.expires) {
				delete(identity.checks, key)
			}
		default:
		}
	}
}

func (identity *callerIdentity) latestToken(id string) string {
	identity.mu.Lock()
	defer identity.mu.Unlock()
	return identity.latest[id]
}

// forget drops a person's token once their provider has been closed.
func (identity *callerIdentity) forget(id string) {
	identity.mu.Lock()
	defer identity.mu.Unlock()
	delete(identity.latest, id)
}

// connector opens a person's provider with their latest token.
func (identity *callerIdentity) connector() personConnector {
	return func(ctx context.Context, who Principal) (model.TableProvider, error) {
		return identity.source.OpenProvider(ctx, who.ID, func() string { return identity.latestToken(who.ID) })
	}
}
