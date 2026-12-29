package demo

import (
	"context"

	"github.com/willyg42/gridline/internal/model"
)

// WarehouseIdentity names the demo's made-up warehouse user and role, as a
// real connection's are named in an export's record.
func (provider Provider) WarehouseIdentity(context.Context) (model.WarehouseIdentity, error) {
	user := provider.User
	if user == "" {
		user = "DEMO_USER"
	}
	return model.WarehouseIdentity{User: user, Role: "DEMO_ANALYST"}, nil
}
