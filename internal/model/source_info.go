package model

import (
	"context"
	"time"
)

// Source information behind the freshness and cost stamps: when a table last
// changed, which warehouse runs the queries, and what that warehouse costs per
// hour. Credits shown to people are estimates (query time x the size's hourly
// rate): exact per-query billing is only available from account usage views
// hours later and with extra privileges, so it is not used.

// SourceInfo describes what the stamps need to know about a source.
type SourceInfo struct {
	Source string `json:"source"`
	Type   string `json:"type,omitempty"`
	// LastChangedAt is when a table last had data or definition changes. Views
	// have none: they read current data, so a view is as fresh as its query.
	LastChangedAt *time.Time `json:"lastChangedAt,omitempty"`
	// ApproximateRows is the table's size as its metadata gives it, for the
	// question before a read of all of it; 0 when not known (a view).
	ApproximateRows int64   `json:"approximateRows,omitempty"`
	Warehouse       string  `json:"warehouse,omitempty"`
	WarehouseSize   string  `json:"warehouseSize,omitempty"`
	CreditsPerHour  float64 `json:"creditsPerHour,omitempty"`
	// WarehouseState is the warehouse's state when last read (STARTED,
	// SUSPENDED, RESUMING and so on); empty when the role cannot see it.
	// AutoSuspendSeconds is how long it idles before suspending (0 = never).
	WarehouseState     string `json:"warehouseState,omitempty"`
	AutoSuspendSeconds int    `json:"autoSuspendSeconds,omitempty"`
	// Sample marks stand-in numbers from the demo provider.
	Sample bool `json:"sample,omitempty"`
}

// SourceInfoProvider is implemented by providers that can describe a source.
type SourceInfoProvider interface {
	SourceInfo(ctx context.Context, source string) (SourceInfo, error)
}
