package demo

import (
	"context"

	"github.com/willyg42/gridline/internal/model"
)

// WarehouseIdentity names the demo's made-up warehouse user and role, as a
// real connection's are named in an export's record.
func (Provider) WarehouseIdentity(context.Context) (model.WarehouseIdentity, error) {
	return model.WarehouseIdentity{User: "DEMO_USER", Role: "DEMO_ANALYST"}, nil
}
