package snowflake

import (
	"context"
	"sync"

	"github.com/willyg42/gridline/internal/model"
)

// warehouseIdentityCache remembers the user and role a connection runs as,
// once Snowflake has said: they do not change for the life of a connection.
type warehouseIdentityCache struct {
	mu    sync.Mutex
	known *model.WarehouseIdentity
}

// WarehouseIdentity is the user and role Snowflake runs this connection's
// queries as, for an export's record. A failure is not remembered.
func (provider *Provider) WarehouseIdentity(parent context.Context) (model.WarehouseIdentity, error) {
	provider.identity.mu.Lock()
	defer provider.identity.mu.Unlock()
	if provider.identity.known != nil {
		return *provider.identity.known, nil
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	var identity model.WarehouseIdentity
	if err := provider.db.QueryRowContext(ctx, "SELECT CURRENT_USER(), CURRENT_ROLE()").Scan(&identity.User, &identity.Role); err != nil {
		return model.WarehouseIdentity{}, err
	}
	provider.identity.known = &identity
	return identity, nil
}
