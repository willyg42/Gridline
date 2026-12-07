package server

import (
	"context"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

type closableSession struct{ closed bool }

func (*closableSession) Status() providerQuerySessionStatus {
	return providerQuerySessionStatus{State: querySessionReady}
}

func (*closableSession) Page(context.Context, string) (model.QueryPage, error) {
	return model.QueryPage{}, nil
}

func (*closableSession) PageAt(context.Context, int64) (model.QueryPage, error) {
	return model.QueryPage{}, nil
}

func (*closableSession) Cancel(context.Context) error { return nil }

func (session *closableSession) Close() error { session.closed = true; return nil }

func TestQuerySessionStoreResetClosesEverySession(t *testing.T) {
	store := newQuerySessionStore()
	first, second := &closableSession{}, &closableSession{}
	if _, err := store.create("a", localPrincipalID, model.QuerySpec{}, first); err != nil {
		t.Fatal(err)
	}
	if _, err := store.create("b", localPrincipalID, model.QuerySpec{}, second); err != nil {
		t.Fatal(err)
	}
	store.reset()
	if !first.closed || !second.closed {
		t.Fatal("switching connections must close sessions opened against the old account")
	}
	if _, found := store.get("a", localPrincipalID); found {
		t.Fatal("sessions must be forgotten after a reset")
	}
}

func TestQuerySessionStoreDeleteReturnsTheSession(t *testing.T) {
	store := newQuerySessionStore()
	session := &closableSession{}
	if _, err := store.create("a", localPrincipalID, model.QuerySpec{}, session); err != nil {
		t.Fatal(err)
	}
	removed, found := store.delete("a", localPrincipalID)
	if !found || removed.Provider != session {
		t.Fatalf("removed = %+v found = %v", removed, found)
	}
	if _, found := store.delete("a", localPrincipalID); found {
		t.Fatal("a second delete must find nothing")
	}
}

func TestAggregateCacheResetForgetsResults(t *testing.T) {
	cache := newAggregateResultCache()
	now := time.Now()
	var key [32]byte
	key[0] = 1
	cache.put(key, model.AggregateResult{QueryID: "q"}, now)
	if _, hit := cache.get(key, now); !hit {
		t.Fatal("expected a cache hit before the reset")
	}
	cache.reset()
	if _, hit := cache.get(key, now); hit {
		t.Fatal("results from the previous connection must not survive a reset")
	}
}
