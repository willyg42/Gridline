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
	LastChangedAt  *time.Time `json:"lastChangedAt,omitempty"`
	Warehouse      string     `json:"warehouse,omitempty"`
	WarehouseSize  string     `json:"warehouseSize,omitempty"`
	CreditsPerHour float64    `json:"creditsPerHour,omitempty"`
	// Sample marks stand-in numbers from the demo provider.
	Sample bool `json:"sample,omitempty"`
}

// SourceInfoProvider is implemented by providers that can describe a source.
type SourceInfoProvider interface {
	SourceInfo(ctx context.Context, source string) (SourceInfo, error)
}
