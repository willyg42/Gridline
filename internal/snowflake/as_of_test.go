package snowflake

import (
	"context"
	"database/sql/driver"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/fakesql"
)

var pinnedAt = time.Date(2026, 12, 18, 9, 14, 30, 0, time.UTC)

func TestAPinnedSourceReadsThroughTimeTravel(t *testing.T) {
	provider, fake := reversedPageFixture(t, 100)
	pinned := provider.asOfProvider(pinnedAt)
	if !strings.Contains(pinned.source, "AT(TIMESTAMP => TO_TIMESTAMP_LTZ(1797585270))") || !strings.HasPrefix(pinned.source, provider.source) {
		t.Fatalf("source = %s", pinned.source)
	}
	if _, err := pinned.queryOffsetCurrent(context.Background(), offsetSpec(0)); err != nil {
		t.Fatal(err)
	}
	for _, call := range fake.Calls {
		if !strings.Contains(call.Query, "AT(TIMESTAMP => TO_TIMESTAMP_LTZ(1797585270))") {
			t.Errorf("every query must read the pinned moment: %s", call.Query)
		}
	}
	if provider.source == pinned.source || strings.Contains(provider.source, "AT(") {
		t.Error("the live provider must stay live")
	}
}

func TestAPinnedTimeKeepsItsProviderAndIsBounded(t *testing.T) {
	provider, _ := reversedPageFixture(t, 100)
	first := provider.asOfProvider(pinnedAt)
	if provider.asOfProvider(pinnedAt.Add(500*time.Millisecond)) != first {
		t.Error("the same second must reuse the provider (and its count)")
	}
	for i := 1; i <= maxAsOfProviders+2; i++ {
		provider.asOfProvider(pinnedAt.Add(-time.Duration(i) * time.Hour))
	}
	if len(provider.asOfProviders) > maxAsOfProviders {
		t.Errorf("kept %d providers", len(provider.asOfProviders))
	}
}

func TestAPinnedCountIsReadOnTheSpotAndNotShared(t *testing.T) {
	db, fake := fakesql.New(t, fakesql.Response{Match: "SELECT COUNT(*)", Columns: []string{"COUNT"}, Rows: [][]driver.Value{{int64(42)}}})
	provider := pivotTestProvider(db)
	provider.countMode = "async"
	pinned := provider.asOfProvider(pinnedAt)
	for i := 0; i < 2; i++ {
		status, err := pinned.pinnedCount(context.Background())
		if err != nil || status.State != "ready" || status.Rows == nil || *status.Rows != 42 {
			t.Fatalf("%+v %v", status, err)
		}
	}
	if fake.CallCount() != 1 || !strings.Contains(fake.LastCall().Query, "AT(TIMESTAMP") {
		t.Errorf("one pinned count query expected, got %d: %s", fake.CallCount(), fake.LastCall().Query)
	}
}

func TestRowCountsAreComparedThenAndNow(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "AT(TIMESTAMP", Columns: []string{"COUNT"}, Rows: [][]driver.Value{{int64(40)}}},
		fakesql.Response{Match: "SELECT COUNT(*)", Columns: []string{"COUNT"}, Rows: [][]driver.Value{{int64(42)}}},
	)
	provider := pivotTestProvider(db)
	change, err := provider.CompareRowCounts(context.Background(), "", pinnedAt)
	if err != nil {
		t.Fatal(err)
	}
	if change.Then != 40 || change.Now != 42 || !change.Since.Equal(pinnedAt) {
		t.Fatalf("%+v", change)
	}
	if fake.CallCount() != 2 || strings.Contains(fake.Calls[1].Query, "AT(") {
		t.Errorf("the live count must not be pinned: %v", fake.Calls)
	}
}
