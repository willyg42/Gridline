package model

import "context"

// WarehouseIdentity is the user and role the warehouse runs queries as. It
// names who read the data in an export's record; it is not a credential.
type WarehouseIdentity struct {
	User string
	Role string
}

// WarehouseIdentifier is implemented by providers that can say who the
// warehouse runs their queries as.
type WarehouseIdentifier interface {
	WarehouseIdentity(ctx context.Context) (WarehouseIdentity, error)
}
