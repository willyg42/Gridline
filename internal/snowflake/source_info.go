package snowflake

import (
	"context"
	"database/sql"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// warehouseCreditsPerHour is Snowflake's published rate by standard warehouse size.
var warehouseCreditsPerHour = map[string]float64{
	"x-small": 1, "small": 2, "medium": 4, "large": 8, "x-large": 16,
	"2x-large": 32, "3x-large": 64, "4x-large": 128, "5x-large": 256, "6x-large": 512,
}

func creditsPerHourFor(size string) float64 {
	return warehouseCreditsPerHour[strings.ToLower(strings.TrimSpace(size))]
}

// ---- Snowflake provider --------------------------------------------------

const sourceInfoTTL = 2 * time.Minute

type cachedSourceInfo struct {
	info    model.SourceInfo
	expires time.Time
}

type sourceInfoCache struct {
	mu      sync.Mutex
	entries map[string]cachedSourceInfo
}

func (provider *Provider) SourceInfo(parent context.Context, source string) (model.SourceInfo, error) {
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
		return model.SourceInfo{}, err
	}
	meta := scoped.sourceMetadata
	info := model.SourceInfo{Source: meta.Identifier, Type: meta.Type}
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
func (provider *Provider) warehouseSize(ctx context.Context, name string) string {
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
