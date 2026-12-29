package snowflake

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// ScheduleRepository keeps a hosted deployment's scheduled exports in the
// Snowflake table named by GRIDLINE_SCHEDULE_TABLE. Every change is one UPDATE
// that names what it expects, so instances need no lock of their own: a
// standard table runs updates of a row one after another, and the row count
// says who came first. It uses the deployment's own identity, and UTC times in
// TIMESTAMP_NTZ columns; the scheduled queries themselves never run on it.
type ScheduleRepository struct {
	db    *sql.DB
	table string
}

// OpenScheduleRepository connects with the deployment's own identity and
// checks the table can be read.
func OpenScheduleRepository(settings Settings, table string) (*ScheduleRepository, error) {
	db, table, err := openStateTable(settings, table, "GRIDLINE_SCHEDULE_TABLE")
	if err != nil {
		return nil, err
	}
	repository, err := newScheduleRepository(db, table)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	return repository, nil
}

func newScheduleRepository(db *sql.DB, table string) (*ScheduleRepository, error) {
	if err := checkStateTable(db, table, "SCHEDULE_ID", "schedule"); err != nil {
		return nil, err
	}
	return &ScheduleRepository{db: db, table: table}, nil
}

const scheduleColumns = `SCHEDULE_ID, OWNER, REVISION, DEFINITION, CREATED_AT, UPDATED_AT, DELETED_AT, LEASE_HOLDER, LEASE_UNTIL, SENDING_AT`

func (repository *ScheduleRepository) Create(ctx context.Context, schedule model.StoredSchedule, maxAll int) error {
	query := fmt.Sprintf(`INSERT INTO %[1]s (SCHEDULE_ID, OWNER, REVISION, DEFINITION, CREATED_AT, UPDATED_AT)
SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM %[1]s WHERE DELETED_AT IS NULL) < ?`, repository.table)
	created, err := repository.change(ctx, "create", query, schedule.ID, schedule.Owner, schedule.Revision, string(schedule.Definition), schedule.CreatedAt.UTC(), schedule.UpdatedAt.UTC(), maxAll)
	if err == nil && !created {
		return model.ErrScheduleCapacity
	}
	return err
}

func (repository *ScheduleRepository) Get(ctx context.Context, id string) (model.StoredSchedule, bool, error) {
	found, err := repository.list(ctx, "WHERE SCHEDULE_ID = ?", id)
	if err != nil || len(found) == 0 {
		return model.StoredSchedule{}, false, err
	}
	return found[0], true, nil
}

func (repository *ScheduleRepository) ListOwned(ctx context.Context, owner string) ([]model.StoredSchedule, error) {
	return repository.list(ctx, "WHERE OWNER = ? ORDER BY CREATED_AT, SCHEDULE_ID", owner)
}

func (repository *ScheduleRepository) ListActive(ctx context.Context, limit int) ([]model.StoredSchedule, error) {
	return repository.list(ctx, fmt.Sprintf("WHERE DELETED_AT IS NULL ORDER BY CREATED_AT, SCHEDULE_ID LIMIT %d", max(limit, 1)))
}

func (repository *ScheduleRepository) list(ctx context.Context, where string, args ...any) ([]model.StoredSchedule, error) {
	rows, err := repository.db.QueryContext(ctx, fmt.Sprintf("SELECT %s FROM %s %s", scheduleColumns, repository.table, where), args...)
	if err != nil {
		return nil, fmt.Errorf("read schedules: %w", err)
	}
	defer rows.Close()
	var out []model.StoredSchedule
	for rows.Next() {
		var schedule model.StoredSchedule
		var definition string
		var created, updated time.Time
		var deleted, until, sending sql.NullTime
		var holder sql.NullString
		if err := rows.Scan(&schedule.ID, &schedule.Owner, &schedule.Revision, &definition, &created, &updated, &deleted, &holder, &until, &sending); err != nil {
			return nil, fmt.Errorf("read schedules: %w", err)
		}
		schedule.Definition, schedule.CreatedAt, schedule.UpdatedAt, schedule.Holder = []byte(definition), utcWall(created), utcWall(updated), holder.String
		if until.Valid {
			schedule.LeaseUntil = utcWall(until.Time)
		}
		if deleted.Valid {
			at := utcWall(deleted.Time)
			schedule.DeletedAt = &at
		}
		if sending.Valid {
			at := utcWall(sending.Time)
			schedule.SendingAt = &at
		}
		out = append(out, schedule)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read schedules: %w", err)
	}
	return out, nil
}

func (repository *ScheduleRepository) change(ctx context.Context, what, query string, args ...any) (bool, error) {
	result, err := repository.db.ExecContext(ctx, query, args...)
	if err != nil {
		return false, fmt.Errorf("%s schedule: %w", what, err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return false, fmt.Errorf("%s schedule: %w", what, err)
	}
	return affected > 0, nil
}

func optionalTime(at *time.Time) any {
	if at == nil {
		return nil
	}
	return at.UTC()
}

func (repository *ScheduleRepository) Save(ctx context.Context, schedule model.StoredSchedule) (bool, error) {
	return repository.change(ctx, "save", fmt.Sprintf(`UPDATE %s SET DEFINITION = ?, UPDATED_AT = ?, DELETED_AT = ?, REVISION = REVISION + 1 WHERE SCHEDULE_ID = ? AND REVISION = ? AND DELETED_AT IS NULL`, repository.table),
		string(schedule.Definition), schedule.UpdatedAt.UTC(), optionalTime(schedule.DeletedAt), schedule.ID, schedule.Revision)
}

func (repository *ScheduleRepository) Claim(ctx context.Context, id string, revision int64, holder string, until, now time.Time) (bool, error) {
	return repository.change(ctx, "claim", fmt.Sprintf(`UPDATE %s SET LEASE_HOLDER = ?, LEASE_UNTIL = ? WHERE SCHEDULE_ID = ? AND REVISION = ? AND DELETED_AT IS NULL AND (LEASE_HOLDER IS NULL OR LEASE_UNTIL <= ?)`, repository.table),
		holder, until.UTC(), id, revision, now.UTC())
}

func (repository *ScheduleRepository) Renew(ctx context.Context, id, holder string, until time.Time) (bool, error) {
	return repository.change(ctx, "renew", fmt.Sprintf(`UPDATE %s SET LEASE_UNTIL = ? WHERE SCHEDULE_ID = ? AND LEASE_HOLDER = ?`, repository.table), until.UTC(), id, holder)
}

func (repository *ScheduleRepository) BeginSend(ctx context.Context, id string, revision int64, holder string, now time.Time) (bool, error) {
	return repository.change(ctx, "mark sending", fmt.Sprintf(`UPDATE %s SET SENDING_AT = ? WHERE SCHEDULE_ID = ? AND REVISION = ? AND LEASE_HOLDER = ? AND LEASE_UNTIL > ? AND SENDING_AT IS NULL AND DELETED_AT IS NULL`, repository.table),
		now.UTC(), id, revision, holder, now.UTC())
}

func (repository *ScheduleRepository) Finish(ctx context.Context, schedule model.StoredSchedule, holder string) (bool, error) {
	return repository.change(ctx, "finish", fmt.Sprintf(`UPDATE %s SET DEFINITION = ?, UPDATED_AT = ?, REVISION = REVISION + 1, LEASE_HOLDER = NULL, LEASE_UNTIL = NULL, SENDING_AT = NULL WHERE SCHEDULE_ID = ? AND REVISION = ? AND LEASE_HOLDER = ? AND DELETED_AT IS NULL`, repository.table),
		string(schedule.Definition), schedule.UpdatedAt.UTC(), schedule.ID, schedule.Revision, holder)
}

func (repository *ScheduleRepository) Release(ctx context.Context, id, holder string) error {
	_, err := repository.change(ctx, "release", fmt.Sprintf(`UPDATE %s SET LEASE_HOLDER = NULL, LEASE_UNTIL = NULL, SENDING_AT = NULL WHERE SCHEDULE_ID = ? AND LEASE_HOLDER = ?`, repository.table), id, holder)
	return err
}

func (repository *ScheduleRepository) DeleteEnded(ctx context.Context, cutoff time.Time) (int64, error) {
	result, err := repository.db.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE DELETED_AT < ?`, repository.table), cutoff.UTC())
	if err != nil {
		return 0, fmt.Errorf("remove deleted schedules: %w", err)
	}
	return result.RowsAffected()
}

// Close releases the repository's connections.
func (repository *ScheduleRepository) Close() error { return repository.db.Close() }
