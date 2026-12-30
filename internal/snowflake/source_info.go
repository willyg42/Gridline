package snowflake

import (
	"context"
	"database/sql"
	"fmt"
	"strconv"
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

// warehouseStateTTL is how long a warehouse's state is trusted: it changes with
// every query and every auto-suspend, unlike the rest of the information.
const warehouseStateTTL = 15 * time.Second

type cachedSourceInfo struct {
	info    model.SourceInfo
	expires time.Time
	stateAt time.Time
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
		if cached.info.WarehouseState == "" || time.Since(cached.stateAt) < warehouseStateTTL {
			return cached.info, nil
		}
		return provider.withFreshWarehouseState(parent, source, cached), nil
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
		query := fmt.Sprintf(`SELECT LAST_ALTERED, ROW_COUNT FROM %s.INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`, quoteSnowflakeIdentifier(unquoteSnowflakeIdentifier(meta.Database)))
		var changed sql.NullTime
		var rows sql.NullInt64
		if err := provider.db.QueryRowContext(ctx, query, unquoteSnowflakeIdentifier(meta.Schema), unquoteSnowflakeIdentifier(meta.Table)).Scan(&changed, &rows); err == nil {
			if changed.Valid {
				value := changed.Time.UTC()
				info.LastChangedAt = &value
			}
			info.ApproximateRows = rows.Int64
		}
	}

	name := scoped.warehouse
	if name == "" {
		_ = provider.db.QueryRowContext(ctx, "SELECT CURRENT_WAREHOUSE()").Scan(&name)
	}
	info.Warehouse = name
	if name != "" {
		details := provider.warehouseDetails(ctx, name)
		if details.size != "" {
			info.WarehouseSize = details.size
			info.CreditsPerHour = creditsPerHourFor(details.size)
		}
		info.WarehouseState = details.state
		info.AutoSuspendSeconds = details.autoSuspend
	}

	provider.infoCache.mu.Lock()
	if provider.infoCache.entries == nil {
		provider.infoCache.entries = make(map[string]cachedSourceInfo)
	}
	provider.infoCache.entries[source] = cachedSourceInfo{info: info, expires: time.Now().Add(sourceInfoTTL), stateAt: time.Now()}
	provider.infoCache.mu.Unlock()
	return info, nil
}

// withFreshWarehouseState re-reads only the warehouse's state and keeps the rest
// of a cached answer. SHOW WAREHOUSES is a metadata call: it does not run on, or
// wake, the warehouse.
func (provider *Provider) withFreshWarehouseState(parent context.Context, source string, cached cachedSourceInfo) model.SourceInfo {
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	details := provider.warehouseDetails(ctx, cached.info.Warehouse)
	info := cached.info
	if details.state != "" {
		info.WarehouseState = details.state
		info.AutoSuspendSeconds = details.autoSuspend
	}
	provider.infoCache.mu.Lock()
	if current, ok := provider.infoCache.entries[source]; ok {
		current.info, current.stateAt = info, time.Now()
		provider.infoCache.entries[source] = current
	}
	provider.infoCache.mu.Unlock()
	return info
}

type warehouseDetails struct {
	size, state string
	autoSuspend int
}

// warehouseDetails reads a warehouse's size and state; the zero value means the
// role cannot see it.
func (provider *Provider) warehouseDetails(ctx context.Context, name string) warehouseDetails {
	literal := strings.NewReplacer(`\`, `\`, `'`, `''`).Replace(unquoteSnowflakeIdentifier(name))
	rows, err := provider.db.QueryContext(ctx, "SHOW WAREHOUSES LIKE '"+literal+"'")
	if err != nil {
		return warehouseDetails{}
	}
	defer rows.Close()
	names, err := rows.Columns()
	if err != nil {
		return warehouseDetails{}
	}
	for rows.Next() {
		values := make([]any, len(names))
		pointers := make([]any, len(names))
		for index := range values {
			pointers[index] = &values[index]
		}
		if rows.Scan(pointers...) != nil {
			return warehouseDetails{}
		}
		var found, size, state, suspend string
		for index, column := range names {
			text := fmt.Sprint(values[index])
			switch strings.ToLower(column) {
			case "name":
				found = text
			case "size":
				size = text
			case "state":
				state = text
			case "auto_suspend":
				suspend = text
			}
		}
		// LIKE treats _ and % as wildcards, so insist on the exact name.
		if strings.EqualFold(found, unquoteSnowflakeIdentifier(name)) {
			seconds, _ := strconv.Atoi(strings.TrimSpace(suspend))
			return warehouseDetails{size: size, state: strings.ToUpper(strings.TrimSpace(state)), autoSuspend: seconds}
		}
	}
	return warehouseDetails{}
}
