package snowflake

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"
	"github.com/willyg42/gridline/internal/model"
)

// Caller's rights. A Snowpark Container Services service whose specification
// sets executeAsCaller receives, on every request through Snowflake's ingress,
// the caller's user name and a short-lived caller token. Logging in with the
// service's own OAuth token, a dot and the caller token opens a session that
// Snowflake runs as that person, so their roles, row access and masking
// policies apply. See docs/principal-and-caches-design.md.

// Header names Snowflake's ingress sets (and overwrites if a client sent them).
const (
	CallerUserHeader  = "Sf-Context-Current-User"
	CallerTokenHeader = "Sf-Context-Current-User-Token"
)

const callerConnectTimeout = 20 * time.Second

// CallerAccess opens Snowflake sessions as the person calling the service.
type CallerAccess struct {
	settings  Settings
	base      gosnowflake.Config
	tokenFile string
	// connectorFor returns a connector that logs in with the given token. Tests
	// replace it with a fake database.
	connectorFor func(login string) driver.Connector
}

// NewCallerAccess checks the settings for caller's rights. It needs the
// Snowpark Container Services OAuth mode, because the caller token is only
// accepted together with the service's own token.
func NewCallerAccess(settings Settings) (*CallerAccess, error) {
	if strings.ToLower(strings.TrimSpace(settings.AuthMode)) != "spcs_oauth" {
		return nil, errors.New("caller identity needs SNOWFLAKE_AUTH_MODE=spcs_oauth")
	}
	if settings.CountMode == "" {
		settings.CountMode = "exact"
	}
	if settings.CountMode == "async" {
		// The durable count table is keyed by source only, so one person's count
		// would be shown to another. Exact counts are kept per person instead.
		return nil, errors.New("caller identity does not support SNOWFLAKE_COUNT_MODE=async yet; use exact or off")
	}
	config, err := snowflakeDriverConfig(settings)
	if err != nil {
		return nil, err
	}
	access := &CallerAccess{settings: settings, base: *config, tokenFile: config.TokenFilePath}
	access.base.TokenFilePath = ""
	access.connectorFor = access.driverConnector
	return access, nil
}

func (access *CallerAccess) driverConnector(login string) driver.Connector {
	config := access.base
	config.Authenticator = gosnowflake.AuthTypeOAuth
	config.Token = login
	return gosnowflake.NewConnector(gosnowflake.SnowflakeDriver{}, config)
}

// callerLogin joins the service token and the caller token. An empty caller
// token is refused: alone, the service token would run as the service.
func callerLogin(serviceToken, callerToken string) (string, error) {
	serviceToken, callerToken = strings.TrimSpace(serviceToken), strings.TrimSpace(callerToken)
	if callerToken == "" {
		return "", errors.New("the request carries no caller token")
	}
	if serviceToken == "" {
		return "", errors.New("the service token is empty")
	}
	return serviceToken + "." + callerToken, nil
}

// login reads the service token afresh each time, because Snowflake rotates the
// mounted file.
func (access *CallerAccess) login(callerToken string) (string, error) {
	data, err := os.ReadFile(access.tokenFile)
	if err != nil {
		return "", fmt.Errorf("read the service OAuth token: %w", err)
	}
	return callerLogin(string(data), callerToken)
}

// CurrentUser asks Snowflake whose token this is. The answer, not the user
// header, is the person's identity.
func (access *CallerAccess) CurrentUser(ctx context.Context, callerToken string) (string, error) {
	login, err := access.login(callerToken)
	if err != nil {
		return "", err
	}
	db := sql.OpenDB(access.connectorFor(login))
	defer db.Close()
	db.SetMaxOpenConns(1)
	var user sql.NullString
	if err := db.QueryRowContext(ctx, "SELECT CURRENT_USER()").Scan(&user); err != nil {
		return "", fmt.Errorf("identify the Snowflake caller: %w", err)
	}
	if strings.TrimSpace(user.String) == "" {
		return "", errors.New("Snowflake returned no current user for the caller token")
	}
	return user.String, nil
}

// OpenProvider opens a provider whose every new connection logs in as the
// person, using the most recent caller token their requests carried.
func (access *CallerAccess) OpenProvider(ctx context.Context, latestToken func() string) (model.TableProvider, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	provider, err := newProviderWith(access.settings, callerConnector{access: access, latest: latestToken}, callerConnectTimeout)
	if err != nil {
		return nil, err
	}
	return provider, nil
}

// callerConnector logs each new pooled connection in with the person's latest
// caller token, so a pool outlives any one token. A connection that is already
// open keeps working after its token expires.
type callerConnector struct {
	access *CallerAccess
	latest func() string
}

func (connector callerConnector) Connect(ctx context.Context) (driver.Conn, error) {
	login, err := connector.access.login(connector.latest())
	if err != nil {
		return nil, err
	}
	return connector.access.connectorFor(login).Connect(ctx)
}

func (connector callerConnector) Driver() driver.Driver { return gosnowflake.SnowflakeDriver{} }
