package snowflake

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// StagedExportRepository keeps staged export jobs in a Snowflake table beside
// the export ticket table (GRIDLINE_EXPORT_TABLE with _JOBS added), so any
// instance can move a job on. Like the other state tables it is written with
// the deployment's own identity; the files themselves are not, and stay in the
// stage of the identity that ran each export.
type StagedExportRepository struct {
	db    *sql.DB
	table string
}

// OpenStagedExportRepository connects with the deployment's own identity and
// checks the jobs table beside exportTable can be read.
func OpenStagedExportRepository(settings Settings, exportTable string) (*StagedExportRepository, error) {
	db, table, err := openStateTable(settings, exportTable, "GRIDLINE_EXPORT_TABLE")
	if err != nil {
		return nil, err
	}
	repository, err := newStagedExportRepository(db, siblingTable(table, "_JOBS"))
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	return repository, nil
}

func newStagedExportRepository(db *sql.DB, table string) (*StagedExportRepository, error) {
	if err := checkStateTable(db, table, "JOB_ID", "export job"); err != nil {
		return nil, err
	}
	return &StagedExportRepository{db: db, table: table}, nil
}

func (repository *StagedExportRepository) Create(ctx context.Context, job model.StagedExport, limits model.StagedLimits) error {
	definition, err := json.Marshal(job)
	if err != nil {
		return fmt.Errorf("encode export job: %w", err)
	}
	// The counts and the insert are one statement, so the limits hold without a
	// separate read.
	query := fmt.Sprintf(`INSERT INTO %[1]s (JOB_ID, OWNER, PHASE, DEFINITION, CREATED_AT, EXPIRES_AT)
SELECT ?, ?, ?, ?, ?, ?
WHERE (SELECT COUNT(*) FROM %[1]s WHERE OWNER = ?) < ?
  AND (SELECT COUNT(*) FROM %[1]s WHERE OWNER = ? AND PHASE IN (?, ?, ?)) < ?`, repository.table)
	result, err := repository.db.ExecContext(ctx, query, job.ID, job.Owner, job.Phase, string(definition), job.CreatedAt.UTC(), job.ExpiresAt.UTC(),
		job.Owner, limits.Kept, job.Owner, model.StagedQuerying, model.StagedWriting, model.StagedSplitting, limits.Running)
	if err != nil {
		return fmt.Errorf("store export job: %w", err)
	}
	if affected, err := result.RowsAffected(); err != nil || affected == 0 {
		if err != nil {
			return err
		}
		return model.ErrStagedExportCapacity
	}
	return nil
}

const stagedJobColumns = `JOB_ID, OWNER, DEFINITION, CREATED_AT, EXPIRES_AT`

func scanStagedJob(row rowScanner) (model.StagedExport, error) {
	var id, owner, definition string
	var created, expires time.Time
	if err := row.Scan(&id, &owner, &definition, &created, &expires); err != nil {
		return model.StagedExport{}, err
	}
	var job model.StagedExport
	if err := json.Unmarshal([]byte(definition), &job); err != nil {
		return model.StagedExport{}, fmt.Errorf("decode export job: %w", err)
	}
	job.ID, job.Owner, job.CreatedAt, job.ExpiresAt = id, owner, utcWall(created), utcWall(expires)
	return job, nil
}

func (repository *StagedExportRepository) Get(ctx context.Context, id, owner string) (model.StagedExport, bool, error) {
	query := fmt.Sprintf(`SELECT %s FROM %s WHERE JOB_ID = ? AND OWNER = ? LIMIT 1`, stagedJobColumns, repository.table)
	job, err := scanStagedJob(repository.db.QueryRowContext(ctx, query, id, owner))
	if errors.Is(err, sql.ErrNoRows) {
		return model.StagedExport{}, false, nil
	}
	if err != nil {
		return model.StagedExport{}, false, fmt.Errorf("read export job: %w", err)
	}
	return job, true, nil
}

func (repository *StagedExportRepository) list(ctx context.Context, query string, args ...any) ([]model.StagedExport, error) {
	rows, err := repository.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("list export jobs: %w", err)
	}
	defer rows.Close()
	var jobs []model.StagedExport
	for rows.Next() {
		job, err := scanStagedJob(rows)
		if err != nil {
			return nil, err
		}
		jobs = append(jobs, job)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list export jobs: %w", err)
	}
	return jobs, nil
}

func (repository *StagedExportRepository) ListOwned(ctx context.Context, owner string) ([]model.StagedExport, error) {
	return repository.list(ctx, fmt.Sprintf(`SELECT %s FROM %s WHERE OWNER = ? ORDER BY CREATED_AT DESC LIMIT 100`, stagedJobColumns, repository.table), owner)
}

func (repository *StagedExportRepository) Advance(ctx context.Context, job model.StagedExport, from string) (bool, error) {
	definition, err := json.Marshal(job)
	if err != nil {
		return false, fmt.Errorf("encode export job: %w", err)
	}
	query := fmt.Sprintf(`UPDATE %s SET PHASE = ?, DEFINITION = ? WHERE JOB_ID = ? AND OWNER = ? AND PHASE = ?`, repository.table)
	result, err := repository.db.ExecContext(ctx, query, job.Phase, string(definition), job.ID, job.Owner, from)
	if err != nil {
		return false, fmt.Errorf("update export job: %w", err)
	}
	affected, err := result.RowsAffected()
	return affected > 0, err
}

func (repository *StagedExportRepository) Delete(ctx context.Context, id, owner string) (bool, error) {
	result, err := repository.db.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE JOB_ID = ? AND OWNER = ?`, repository.table), id, owner)
	if err != nil {
		return false, fmt.Errorf("delete export job: %w", err)
	}
	affected, err := result.RowsAffected()
	return affected > 0, err
}

func (repository *StagedExportRepository) ListExpired(ctx context.Context, now time.Time, limit int) ([]model.StagedExport, error) {
	return repository.list(ctx, fmt.Sprintf(`SELECT %s FROM %s WHERE EXPIRES_AT <= ? ORDER BY EXPIRES_AT LIMIT %d`, stagedJobColumns, repository.table, max(limit, 1)), now.UTC())
}

// Close releases the repository's connections.
func (repository *StagedExportRepository) Close() error { return repository.db.Close() }
