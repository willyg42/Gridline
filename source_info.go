package main

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"strings"
	"sync"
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

// warehouseCreditsPerHour is Snowflake's published rate by standard warehouse size.
var warehouseCreditsPerHour = map[string]float64{
	"x-small": 1, "small": 2, "medium": 4, "large": 8, "x-large": 16,
	"2x-large": 32, "3x-large": 64, "4x-large": 128, "5x-large": 256, "6x-large": 512,
}

func creditsPerHourFor(size string) float64 {
	return warehouseCreditsPerHour[strings.ToLower(strings.TrimSpace(size))]
}

func (app application) handleSourceInfo(w http.ResponseWriter, r *http.Request) {
	provider, err := app.providerFor(r.Context())
	if err != nil {
		app.writeProviderError(w, "connect", err)
		return
	}
	describer, ok := provider.(SourceInfoProvider)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "source information is not enabled"})
		return
	}
	info, err := describer.SourceInfo(r.Context(), r.URL.Query().Get("source"))
	if err != nil {
		app.writeProviderError(w, "describe source", err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, info)
}

// ---- Demo provider -------------------------------------------------------

func (DemoProvider) SourceInfo(_ context.Context, source string) (SourceInfo, error) {
	if source != "" && source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return SourceInfo{}, fmt.Errorf("unknown demo source")
	}
	return SourceInfo{Source: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Type: "TABLE", Warehouse: "DEMO_WH", WarehouseSize: "X-Small", CreditsPerHour: 1, Sample: true}, nil
}

// ---- Snowflake provider --------------------------------------------------

const sourceInfoTTL = 2 * time.Minute

type cachedSourceInfo struct {
	info    SourceInfo
	expires time.Time
}

type sourceInfoCache struct {
	mu      sync.Mutex
	entries map[string]cachedSourceInfo
}

func (provider *SnowflakeProvider) SourceInfo(parent context.Context, source string) (SourceInfo, error) {
	if source == "" {
		source = provider.source
	}
	provider.infoCache.mu.Lock()
	if cached, ok := provider.infoCache.entries[source]; ok && time.Now().Before(cached.expires) {
		provider.infoCache.mu.Unlock()
		return cached.info, nil
	}
	provider.infoCache.mu.Unlock()

	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return SourceInfo{}, err
	}
	meta := scoped.sourceMetadata
	info := SourceInfo{Source: meta.Identifier, Type: meta.Type}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()

	if strings.EqualFold(meta.Type, "BASE TABLE") || strings.EqualFold(meta.Type, "TABLE") {
		query := fmt.Sprintf(`SELECT LAST_ALTERED FROM %s.INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`, quoteSnowflakeIdentifier(unquoteSnowflakeIdentifier(meta.Database)))
		var changed sql.NullTime
		if err := provider.db.QueryRowContext(ctx, query, unquoteSnowflakeIdentifier(meta.Schema), unquoteSnowflakeIdentifier(meta.Table)).Scan(&changed); err == nil && changed.Valid {
			value := changed.Time.UTC()
			info.LastChangedAt = &value
		}
	}

	name := scoped.warehouse
	if name == "" {
		_ = provider.db.QueryRowContext(ctx, "SELECT CURRENT_WAREHOUSE()").Scan(&name)
	}
	info.Warehouse = name
	if name != "" {
		if size := provider.warehouseSize(ctx, name); size != "" {
			info.WarehouseSize = size
			info.CreditsPerHour = creditsPerHourFor(size)
		}
	}

	provider.infoCache.mu.Lock()
	if provider.infoCache.entries == nil {
		provider.infoCache.entries = make(map[string]cachedSourceInfo)
	}
	provider.infoCache.entries[source] = cachedSourceInfo{info: info, expires: time.Now().Add(sourceInfoTTL)}
	provider.infoCache.mu.Unlock()
	return info, nil
}

// warehouseSize reads a warehouse's size, or "" when the role cannot see it.
func (provider *SnowflakeProvider) warehouseSize(ctx context.Context, name string) string {
	literal := strings.NewReplacer(`\`, `\`, `'`, `''`).Replace(unquoteSnowflakeIdentifier(name))
	rows, err := provider.db.QueryContext(ctx, "SHOW WAREHOUSES LIKE '"+literal+"'")
	if err != nil {
		return ""
	}
	defer rows.Close()
	names, err := rows.Columns()
	if err != nil {
		return ""
	}
	for rows.Next() {
		values := make([]any, len(names))
		pointers := make([]any, len(names))
		for index := range values {
			pointers[index] = &values[index]
		}
		if rows.Scan(pointers...) != nil {
			return ""
		}
		var found, size string
		for index, column := range names {
			text := fmt.Sprint(values[index])
			switch strings.ToLower(column) {
			case "name":
				found = text
			case "size":
				size = text
			}
		}
		// LIKE treats _ and % as wildcards, so insist on the exact name.
		if strings.EqualFold(found, unquoteSnowflakeIdentifier(name)) {
			return size
		}
	}
	return ""
}
