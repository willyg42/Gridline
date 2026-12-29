package snowflake

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"log/slog"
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
	// keptConnectorFor is the same for connections kept for schedules.
	keptConnectorFor func(login string) driver.Connector
	// counts and serviceDB exist only with SNOWFLAKE_COUNT_MODE=async.
	counts    *exactCountCoordinator
	serviceDB *sql.DB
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
	config, err := snowflakeDriverConfig(settings)
	if err != nil {
		return nil, err
	}
	// The service's own connection (its token alone) only ever touches the
	// count bookkeeping table, never governed data.
	service := gosnowflake.NewConnector(gosnowflake.SnowflakeDriver{}, *config)
	return newCallerAccess(settings, *config, service, slog.Default())
}

func newCallerAccess(settings Settings, config gosnowflake.Config, service driver.Connector, logger *slog.Logger) (*CallerAccess, error) {
	access := &CallerAccess{settings: settings, base: config, tokenFile: config.TokenFilePath}
	access.base.TokenFilePath = ""
	access.connectorFor = access.driverConnector
	access.keptConnectorFor = access.keptConnector
	if settings.CountMode == "async" {
		if err := access.startCounts(service, logger); err != nil {
			return nil, err
		}
	}
	return access, nil
}

// callerCountWorkers is how many people's background counts run at once.
const callerCountWorkers = 4

// startCounts opens the shared count coordinator. Its table is written by the
// service; each count runs on the person's own connection (see personCounts).
func (access *CallerAccess) startCounts(service driver.Connector, logger *slog.Logger) error {
	table := strings.TrimSpace(access.settings.CountCacheTable)
	if table == "" {
		return errors.New("asynchronous exact counts need a count cache table; set SNOWFLAKE_COUNT_CACHE_TABLE or choose another count mode")
	}
	if !qualifiedIdentifier.MatchString(table) {
		return errors.New("SNOWFLAKE_COUNT_CACHE_TABLE must be a table identifier with up to three parts")
	}
	ttl, err := positiveDuration(access.settings.CountCacheTTL, 24*time.Hour, "SNOWFLAKE_COUNT_CACHE_TTL")
	if err != nil {
		return err
	}
	timeout, err := positiveDuration(access.settings.CountTimeout, 30*time.Minute, "SNOWFLAKE_COUNT_TIMEOUT")
	if err != nil {
		return err
	}
	db := sql.OpenDB(service)
	db.SetMaxOpenConns(4)
	ctx, cancel := context.WithTimeout(context.Background(), callerConnectTimeout)
	defer cancel()
	rows, err := db.QueryContext(ctx, fmt.Sprintf("SELECT SOURCE_IDENTIFIER FROM %s LIMIT 0", table))
	if err != nil {
		_ = db.Close()
		return fmt.Errorf("validate exact count cache table: %w", err)
	}
	_ = rows.Close()
	coordinator, err := newExactCountWorkers(snowflakeExactCountRepository{db: db, table: table}, nil, ttl, timeout, logger, callerCountWorkers)
	if err != nil {
		_ = db.Close()
		return err
	}
	access.serviceDB, access.counts = db, coordinator
	return nil
}

// SetLogger directs the count workers' log lines.
func (access *CallerAccess) SetLogger(logger *slog.Logger) {
	if access.counts != nil {
		access.counts.SetLogger(logger)
	}
}

// Close stops the count workers and closes the service connection.
func (access *CallerAccess) Close() error {
	if access.counts != nil {
		access.counts.Close()
	}
	if access.serviceDB != nil {
		return access.serviceDB.Close()
	}
	return nil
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
func (access *CallerAccess) OpenProvider(ctx context.Context, person string, latestToken func() string) (model.TableProvider, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	settings := access.settings
	if settings.CountMode == "async" {
		// The person's provider must not start its own coordinator, which would
		// write the count table as the person; it joins the shared one below.
		settings.CountMode = "off"
	}
	provider, err := newProviderWith(settings, callerConnector{access: access, latest: latestToken}, callerConnectTimeout)
	if err != nil {
		return nil, err
	}
	if access.counts != nil {
		provider.countMode = "async"
		provider.countCoordinator = access.counts
		provider.personCounts = newPersonCounts(person)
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
