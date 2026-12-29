package snowflake

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"sync/atomic"

	"github.com/willyg42/gridline/internal/model"
)

// A caller token lasts two minutes, and nothing lets a service log in as a
// person who is not there. A schedule therefore runs on connections opened
// while its owner was: HoldProvider opens a few with their token and keeps
// them alive. Snowflake runs every query on them as that person, checking the
// roles, grants and policies they have at that moment. When they end (the
// process stops, Snowflake ends the sessions), no other can be opened until
// the person visits again: there is no falling back to the service's identity.

// heldConnections is how many a person's schedules have: a run reads with one
// and may look something up with another.
const heldConnections = 3

// ErrHoldEnded says a person's kept connections are gone.
var ErrHoldEnded = errors.New("the connections opened as this person have ended")

type heldProvider struct {
	*Provider
	person string
}

// Check asks Snowflake who a kept connection is. It needs no warehouse.
func (held heldProvider) Check(ctx context.Context) error {
	return checkPerson(ctx, held.db, held.person)
}

func checkPerson(ctx context.Context, queryer interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}, person string) error {
	var user string
	if err := queryer.QueryRowContext(ctx, "SELECT CURRENT_USER()").Scan(&user); err != nil {
		return fmt.Errorf("check a kept connection: %w", err)
	}
	if user != person {
		return errors.New("a kept connection belongs to someone else")
	}
	return nil
}

// sealedConnector logs in with one token until it is sealed, and never after.
type sealedConnector struct {
	driver.Connector
	sealed *atomic.Bool
}

func (connector sealedConnector) Connect(ctx context.Context) (driver.Conn, error) {
	if connector.sealed.Load() {
		return nil, ErrHoldEnded
	}
	return connector.Connector.Connect(ctx)
}

// HoldProvider opens a provider that keeps reading as person after this
// request's caller token is over, on connections opened now.
func (access *CallerAccess) HoldProvider(ctx context.Context, person, callerToken string) (model.TableProvider, error) {
	login, err := access.login(callerToken)
	if err != nil {
		return nil, err
	}
	sealed := new(atomic.Bool)
	settings := access.settings
	// A schedule counts nothing in the background.
	settings.CountMode = "off"
	provider, err := newProviderWith(settings, sealedConnector{Connector: access.keptConnectorFor(login), sealed: sealed}, callerConnectTimeout)
	if err != nil {
		return nil, err
	}
	provider.db.SetMaxOpenConns(heldConnections)
	provider.db.SetMaxIdleConns(heldConnections)
	provider.db.SetConnMaxIdleTime(0)
	provider.db.SetConnMaxLifetime(0)
	// All of them at once, so that each is a connection of its own.
	var conns []*sql.Conn
	defer func() {
		for _, conn := range conns {
			_ = conn.Close()
		}
	}()
	for range heldConnections {
		conn, err := provider.db.Conn(ctx)
		if err == nil {
			conns = append(conns, conn)
			err = checkPerson(ctx, conn, person)
		}
		if err != nil {
			_ = provider.db.Close()
			return nil, fmt.Errorf("open connections to keep: %w", err)
		}
	}
	sealed.Store(true)
	return heldProvider{Provider: provider, person: person}, nil
}

// keptConnector is the driver's, with a heartbeat that keeps an idle session
// from ending.
func (access *CallerAccess) keptConnector(login string) driver.Connector {
	kept := *access
	kept.base.Params = make(map[string]*string, len(access.base.Params)+1)
	for name, value := range access.base.Params {
		kept.base.Params[name] = value
	}
	on := "true"
	kept.base.Params["client_session_keep_alive"] = &on
	return kept.driverConnector(login)
}
