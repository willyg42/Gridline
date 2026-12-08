package server

import (
	"context"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

func TestQuerySessionStoreResetForgetsEverySession(t *testing.T) {
	store := newQuerySessionStore()
	ctx := context.Background()
	for _, id := range []string{"a", "b"} {
		if _, err := store.create(ctx, id, localPrincipalID, model.QuerySpec{Limit: 25}); err != nil {
			t.Fatal(err)
		}
	}
	running, finish, err := store.begin(ctx, "a", localPrincipalID)
	if err != nil {
		t.Fatal(err)
	}
	defer finish()
	store.reset()
	if _, found, _ := store.get(ctx, "a", localPrincipalID); found {
		t.Fatal("sessions must be forgotten after a reset")
	}
	if running.Err() == nil {
		t.Fatal("switching connections must stop pages running against the old account")
	}
}

func TestQuerySessionStoreDeleteIsForTheOwnerOnly(t *testing.T) {
	store := newQuerySessionStore()
	ctx := context.Background()
	if _, err := store.create(ctx, "a", "ana", model.QuerySpec{Limit: 25}); err != nil {
		t.Fatal(err)
	}
	if err := store.delete(ctx, "a", "ben"); err != nil {
		t.Fatal(err)
	}
	if _, found, _ := store.get(ctx, "a", "ana"); !found {
		t.Fatal("someone else's delete must not remove the session")
	}
	if err := store.delete(ctx, "a", "ana"); err != nil {
		t.Fatal(err)
	}
	if _, found, _ := store.get(ctx, "a", "ana"); found {
		t.Fatal("the owner's delete must remove the session")
	}
}

func TestStoppingAnOwnerStopsOnlyTheirPages(t *testing.T) {
	store := newQuerySessionStore()
	ctx := context.Background()
	ana, finishAna, _ := store.begin(ctx, "a", "ana")
	defer finishAna()
	ben, finishBen, _ := store.begin(ctx, "b", "ben")
	defer finishBen()
	store.stopOwner("ana")
	if ana.Err() == nil || ben.Err() != nil {
		t.Fatalf("ana %v, ben %v", ana.Err(), ben.Err())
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
