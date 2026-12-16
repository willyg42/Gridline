package model

import "context"

// ConnectionChoices are the warehouses and roles the signed-in user can pick
// when connecting again, so the form can offer them instead of asking people to
// type names from memory.
type ConnectionChoices struct {
	Warehouses []string `json:"warehouses"`
	Roles      []string `json:"roles"`
}

// ConnectionChoicesProvider is implemented by providers that can list them.
type ConnectionChoicesProvider interface {
	ConnectionChoices(ctx context.Context) (ConnectionChoices, error)
}
