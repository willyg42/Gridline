package main

import (
	"context"
	"strings"
	"testing"
	"time"
)

type closableSession struct{ closed bool }

func (*closableSession) Status() providerQuerySessionStatus {
	return providerQuerySessionStatus{State: querySessionReady}
}
func (*closableSession) Page(context.Context, string) (QueryPage, error) { return QueryPage{}, nil }
func (*closableSession) PageAt(context.Context, int64) (QueryPage, error) {
	return QueryPage{}, nil
}
func (*closableSession) Cancel(context.Context) error { return nil }
func (session *closableSession) Close() error         { session.closed = true; return nil }

func TestQuerySessionStoreResetClosesEverySession(t *testing.T) {
	store := newQuerySessionStore()
	first, second := &closableSession{}, &closableSession{}
	if _, err := store.create("a", localPrincipalID, QuerySpec{}, first); err != nil {
		t.Fatal(err)
	}
	if _, err := store.create("b", localPrincipalID, QuerySpec{}, second); err != nil {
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
	if _, err := store.create("a", localPrincipalID, QuerySpec{}, session); err != nil {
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
	cache.put(key, AggregateResult{QueryID: "q"}, now)
	if _, hit := cache.get(key, now); !hit {
		t.Fatal("expected a cache hit before the reset")
	}
	cache.reset()
	if _, hit := cache.get(key, now); hit {
		t.Fatal("results from the previous connection must not survive a reset")
	}
}

func TestValidateQuerySpecDefaultsAndLimits(t *testing.T) {
	spec := QuerySpec{}
	if err := validateQuerySpec(&spec); err != nil || spec.Limit != 250 || spec.Direction != "asc" {
		t.Fatalf("defaults: spec=%+v err=%v", spec, err)
	}
	bad := map[string]QuerySpec{
		"limit too small":     {Limit: 10},
		"limit too large":     {Limit: 501},
		"bad direction":       {Limit: 50, Direction: "sideways"},
		"empty column name":   {Limit: 50, Columns: []string{"ok", " "}},
		"filter missing op":   {Limit: 50, Filters: []Filter{{Column: "a"}}},
		"filter missing val":  {Limit: 50, Filters: []Filter{{Column: "a", Operator: "equals"}}},
		"between needs two":   {Limit: 50, Filters: []Filter{{Column: "a", Operator: "between", Value: "1"}}},
		"mixed group logic":   {Limit: 50, Filters: []Filter{{Column: "a", Operator: "equals", Value: "1", Group: "g", GroupLogic: "and"}, {Column: "b", Operator: "equals", Value: "1", Group: "g", GroupLogic: "or"}}},
		"invalid group logic": {Limit: 50, Filters: []Filter{{Column: "a", Operator: "equals", Value: "1", GroupLogic: "xor"}}},
	}
	for name, spec := range bad {
		spec := spec
		if err := validateQuerySpec(&spec); err == nil {
			t.Errorf("%s: expected a validation error", name)
		}
	}
}

func TestValidateQuerySpecChecksCalculatedColumns(t *testing.T) {
	valid := CalculatedColumnSpec{Key: "__calculated__1", Name: "Margin", Type: "number", Expression: "=[A]*2"}
	cases := map[string][]CalculatedColumnSpec{
		"bad key":        {{Key: "nope", Name: "X", Type: "number"}},
		"empty name":     {{Key: "__calculated__1", Name: " ", Type: "number"}},
		"bad type":       {{Key: "__calculated__1", Name: "X", Type: "blob"}},
		"long formula":   {{Key: "__calculated__1", Name: "X", Type: "number", Expression: strings.Repeat("1", 5000)}},
		"duplicate name": {valid, {Key: "__calculated__2", Name: "margin", Type: "number"}},
		"duplicate key":  {valid, {Key: "__calculated__1", Name: "Other", Type: "number"}},
	}
	for name, columns := range cases {
		spec := QuerySpec{Limit: 50, CalculatedColumns: columns}
		if err := validateQuerySpec(&spec); err == nil {
			t.Errorf("%s: expected a validation error", name)
		}
	}
	ok := QuerySpec{Limit: 50, CalculatedColumns: []CalculatedColumnSpec{valid}}
	if err := validateQuerySpec(&ok); err != nil {
		t.Fatalf("a valid calculated column was rejected: %v", err)
	}
}
