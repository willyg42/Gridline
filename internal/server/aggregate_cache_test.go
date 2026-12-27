package server

import (
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

func TestTheAggregateCacheIsBoundedByTheValuesItHolds(t *testing.T) {
	cache := newAggregateResultCache()
	cache.maxValues = 100
	now := time.Now()
	result := func(rows int) model.AggregateResult {
		return model.AggregateResult{Columns: make([]model.Column, 2), Rows: make([]map[string]any, rows)}
	}
	key := func(id byte) [32]byte { return [32]byte{id} }
	holds := func(id byte) bool { _, found := cache.get(key(id), now); return found }

	cache.put(key(1), result(20), now)
	cache.put(key(2), result(20), now.Add(time.Millisecond))
	if !holds(1) || !holds(2) {
		t.Fatal("80 of 100 values fit")
	}
	cache.put(key(3), result(20), now.Add(2*time.Millisecond))
	if holds(1) || !holds(2) || !holds(3) {
		t.Fatal("the oldest answer makes room for the newest")
	}
	cache.put(key(4), result(51), now.Add(3*time.Millisecond))
	if holds(4) || !holds(2) || !holds(3) {
		t.Fatal("an answer larger than the cache is not kept, and drops no other")
	}
	cache.put(key(3), result(30), now.Add(4*time.Millisecond))
	if !holds(2) || !holds(3) {
		t.Fatal("an answer put again replaces itself")
	}
}
