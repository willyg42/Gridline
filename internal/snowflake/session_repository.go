package snowflake

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	gosnowflake "github.com/snowflakedb/gosnowflake/v2"
	"github.com/willyg42/gridline/internal/model"
)

// SessionRepository keeps query-session records in a Snowflake table so that
// several Gridline instances can serve the same sessions. It is written with
// the deployment's own identity (the service's, in a hosted deployment) and
// never touches governed data. Times are stored as UTC in TIMESTAMP_NTZ
// columns. See docs/shared-state-design.md for the table.
type SessionRepository struct {
	db    *sql.DB
	table string
}

// OpenSessionRepository connects with the deployment's own identity and checks
// the table can be read.
func OpenSessionRepository(settings Settings, table string) (*SessionRepository, error) {
	db, table, err := openStateTable(settings, table, "GRIDLINE_SESSION_TABLE")
	if err != nil {
		return nil, err
	}
	repository, err := newSessionRepository(db, table)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	return repository, nil
}

// openStateTable opens a small pool, with the deployment's own identity, for
// one of Gridline's own state tables. It never reads governed data.
func openStateTable(settings Settings, table, setting string) (*sql.DB, string, error) {
	table = strings.TrimSpace(table)
	if !qualifiedIdentifier.MatchString(table) {
		return nil, "", fmt.Errorf("%s must be a table identifier with up to three parts", setting)
	}
	if settings.CountMode == "" {
		settings.CountMode = "exact"
	}
	config, err := snowflakeDriverConfig(settings)
	if err != nil {
		return nil, "", err
	}
	db := sql.OpenDB(gosnowflake.NewConnector(gosnowflake.SnowflakeDriver{}, *config))
	db.SetMaxOpenConns(4)
	db.SetMaxIdleConns(2)
	db.SetConnMaxIdleTime(5 * time.Minute)
	return db, table, nil
}

// checkStateTable confirms the table exists and has its key column.
func checkStateTable(db *sql.DB, table, keyColumn, what string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	rows, err := db.QueryContext(ctx, fmt.Sprintf("SELECT %s FROM %s LIMIT 0", keyColumn, table))
	if err != nil {
		return fmt.Errorf("validate %s table: %w", what, err)
	}
	return rows.Close()
}

func newSessionRepository(db *sql.DB, table string) (*SessionRepository, error) {
	if err := checkStateTable(db, table, "SESSION_ID", "query session"); err != nil {
		return nil, err
	}
	return &SessionRepository{db: db, table: table}, nil
}

func (repository *SessionRepository) Create(ctx context.Context, record model.QuerySessionRecord) error {
	definition, err := json.Marshal(record.Spec)
	if err != nil {
		return fmt.Errorf("encode query session definition: %w", err)
	}
	query := fmt.Sprintf(`INSERT INTO %s (SESSION_ID, OWNER, DEFINITION, CREATED_AT, EXPIRES_AT) VALUES (?, ?, ?, ?, ?)`, repository.table)
	if _, err := repository.db.ExecContext(ctx, query, record.ID, record.Owner, string(definition), record.CreatedAt.UTC(), record.ExpiresAt.UTC()); err != nil {
		return fmt.Errorf("store query session: %w", err)
	}
	return nil
}

func (repository *SessionRepository) Get(ctx context.Context, id string, now time.Time) (model.QuerySessionRecord, bool, error) {
	query := fmt.Sprintf(`SELECT OWNER, DEFINITION, CREATED_AT, EXPIRES_AT, CANCELLED_AT FROM %s WHERE SESSION_ID = ? AND EXPIRES_AT > ? LIMIT 1`, repository.table)
	var owner, definition string
	var created, expires time.Time
	var cancelled sql.NullTime
	err := repository.db.QueryRowContext(ctx, query, id, now.UTC()).Scan(&owner, &definition, &created, &expires, &cancelled)
	if errors.Is(err, sql.ErrNoRows) {
		return model.QuerySessionRecord{}, false, nil
	}
	if err != nil {
		return model.QuerySessionRecord{}, false, fmt.Errorf("read query session: %w", err)
	}
	record := model.QuerySessionRecord{ID: id, Owner: owner, CreatedAt: utcWall(created), ExpiresAt: utcWall(expires)}
	if err := json.Unmarshal([]byte(definition), &record.Spec); err != nil {
		return model.QuerySessionRecord{}, false, fmt.Errorf("decode query session definition: %w", err)
	}
	if cancelled.Valid {
		at := utcWall(cancelled.Time)
		record.CancelledAt = &at
	}
	return record, true, nil
}

func (repository *SessionRepository) Cancel(ctx context.Context, id, owner string, at time.Time) (bool, error) {
	query := fmt.Sprintf(`UPDATE %s SET CANCELLED_AT = COALESCE(CANCELLED_AT, ?) WHERE SESSION_ID = ? AND OWNER = ? AND EXPIRES_AT > ?`, repository.table)
	result, err := repository.db.ExecContext(ctx, query, at.UTC(), id, owner, at.UTC())
	if err != nil {
		return false, fmt.Errorf("cancel query session: %w", err)
	}
	affected, err := result.RowsAffected()
	return affected > 0, err
}

func (repository *SessionRepository) Delete(ctx context.Context, id, owner string) (bool, error) {
	result, err := repository.db.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE SESSION_ID = ? AND OWNER = ?`, repository.table), id, owner)
	if err != nil {
		return false, fmt.Errorf("delete query session: %w", err)
	}
	affected, err := result.RowsAffected()
	return affected > 0, err
}

func (repository *SessionRepository) DeleteAll(ctx context.Context) error {
	if _, err := repository.db.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s`, repository.table)); err != nil {
		return fmt.Errorf("delete query sessions: %w", err)
	}
	return nil
}

func (repository *SessionRepository) DeleteExpired(ctx context.Context, now time.Time) (int64, error) {
	result, err := repository.db.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE EXPIRES_AT <= ?`, repository.table), now.UTC())
	if err != nil {
		return 0, fmt.Errorf("delete expired query sessions: %w", err)
	}
	return result.RowsAffected()
}

// Close releases the repository's connections.
func (repository *SessionRepository) Close() error { return repository.db.Close() }

// utcWall reads a TIMESTAMP_NTZ value, which holds UTC wall-clock time, as UTC.
func utcWall(value time.Time) time.Time {
	return time.Date(value.Year(), value.Month(), value.Day(), value.Hour(), value.Minute(), value.Second(), value.Nanosecond(), time.UTC)
}
