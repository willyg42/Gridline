package snowflake

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// WorkbookRepository keeps server workbooks in Snowflake tables: the
// workbooks table named by GRIDLINE_WORKBOOK_TABLE, and beside it a
// version-history table (suffix _VERSIONS) and a shares table (suffix
// _SHARES). Like the other state tables it is written with the deployment's
// own identity and stores times as UTC in TIMESTAMP_NTZ columns. See
// docs/workbook-repository-design.md.
type WorkbookRepository struct {
	db       *sql.DB
	table    string
	versions string
	shares   string
}

// OpenWorkbookRepository connects with the deployment's own identity and checks
// the three tables can be read.
func OpenWorkbookRepository(settings Settings, table string) (*WorkbookRepository, error) {
	db, table, err := openStateTable(settings, table, "GRIDLINE_WORKBOOK_TABLE")
	if err != nil {
		return nil, err
	}
	repository, err := newWorkbookRepository(db, table)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	return repository, nil
}

func newWorkbookRepository(db *sql.DB, table string) (*WorkbookRepository, error) {
	versions := siblingTable(table, "_VERSIONS")
	if err := checkStateTable(db, table, "WORKBOOK_ID", "workbook"); err != nil {
		return nil, err
	}
	if err := checkStateTable(db, versions, "VERSION_ID", "workbook version"); err != nil {
		return nil, err
	}
	shares := siblingTable(table, "_SHARES")
	if err := checkStateTable(db, shares, "PERSON", "workbook share"); err != nil {
		return nil, err
	}
	return &WorkbookRepository{db: db, table: table, versions: versions, shares: shares}, nil
}

// siblingTable names a table beside table, in the same schema, with suffix
// added to its name (inside the quotes of a quoted name).
func siblingTable(table, suffix string) string {
	if strings.HasSuffix(table, `"`) {
		return table[:len(table)-1] + suffix + `"`
	}
	return table + suffix
}

func (repository *WorkbookRepository) Create(ctx context.Context, workbook model.Workbook, first model.WorkbookVersion, maxPerOwner int) error {
	return repository.inTransaction(ctx, "create workbook", func(tx *sql.Tx) error {
		// The count and the insert are one statement, so the limit holds without
		// a separate read.
		query := fmt.Sprintf(`INSERT INTO %[1]s (WORKBOOK_ID, OWNER, NAME, REVISION, CONTENT, CREATED_AT, UPDATED_AT, UPDATED_BY, VERSIONED_AT)
SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM %[1]s WHERE OWNER = ?) < ?`, repository.table)
		result, err := tx.ExecContext(ctx, query, workbook.ID, workbook.Owner, workbook.Name, workbook.Revision, workbook.Content,
			workbook.CreatedAt.UTC(), workbook.UpdatedAt.UTC(), workbook.UpdatedBy, workbook.VersionedAt.UTC(), workbook.Owner, maxPerOwner)
		if err != nil {
			return err
		}
		if affected, err := result.RowsAffected(); err != nil || affected == 0 {
			if err != nil {
				return err
			}
			return model.ErrWorkbookCapacity
		}
		return repository.insertVersion(ctx, tx, first)
	})
}

func (repository *WorkbookRepository) insertVersion(ctx context.Context, tx *sql.Tx, version model.WorkbookVersion) error {
	query := fmt.Sprintf(`INSERT INTO %s (WORKBOOK_ID, VERSION_ID, REVISION, SAVED_AT, SAVED_BY, KIND, CONTENT) VALUES (?, ?, ?, ?, ?, ?, ?)`, repository.versions)
	_, err := tx.ExecContext(ctx, query, version.WorkbookID, version.ID, version.Revision, version.SavedAt.UTC(), version.SavedBy, version.Kind, version.Content)
	return err
}

const workbookColumns = `WORKBOOK_ID, OWNER, NAME, REVISION, CREATED_AT, UPDATED_AT, UPDATED_BY, VERSIONED_AT, DELETED_AT`

type rowScanner interface{ Scan(...any) error }

func scanWorkbook(row rowScanner, extra ...any) (model.Workbook, error) {
	var workbook model.Workbook
	var created, updated, versioned time.Time
	var deleted sql.NullTime
	destinations := append([]any{&workbook.ID, &workbook.Owner, &workbook.Name, &workbook.Revision, &created, &updated, &workbook.UpdatedBy, &versioned, &deleted}, extra...)
	if err := row.Scan(destinations...); err != nil {
		return model.Workbook{}, err
	}
	workbook.CreatedAt, workbook.UpdatedAt, workbook.VersionedAt = utcWall(created), utcWall(updated), utcWall(versioned)
	if deleted.Valid {
		at := utcWall(deleted.Time)
		workbook.DeletedAt = &at
	}
	return workbook, nil
}

func (repository *WorkbookRepository) Get(ctx context.Context, id string) (model.Workbook, bool, error) {
	query := fmt.Sprintf(`SELECT %s, CONTENT FROM %s WHERE WORKBOOK_ID = ? LIMIT 1`, workbookColumns, repository.table)
	var content string
	workbook, err := scanWorkbook(repository.db.QueryRowContext(ctx, query, id), &content)
	if errors.Is(err, sql.ErrNoRows) {
		return model.Workbook{}, false, nil
	}
	if err != nil {
		return model.Workbook{}, false, fmt.Errorf("read workbook: %w", err)
	}
	workbook.Content = content
	return workbook, true, nil
}

func (repository *WorkbookRepository) ListOwned(ctx context.Context, owner string) ([]model.Workbook, error) {
	query := fmt.Sprintf(`SELECT %s FROM %s WHERE OWNER = ? AND DELETED_AT IS NULL ORDER BY UPDATED_AT DESC`, workbookColumns, repository.table)
	rows, err := repository.db.QueryContext(ctx, query, owner)
	if err != nil {
		return nil, fmt.Errorf("list workbooks: %w", err)
	}
	defer rows.Close()
	var list []model.Workbook
	for rows.Next() {
		workbook, err := scanWorkbook(rows)
		if err != nil {
			return nil, fmt.Errorf("list workbooks: %w", err)
		}
		list = append(list, workbook)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list workbooks: %w", err)
	}
	return list, nil
}

func (repository *WorkbookRepository) Save(ctx context.Context, save model.WorkbookSave, keepVersions int) (int64, bool, error) {
	found := true
	err := repository.inTransaction(ctx, "save workbook", func(tx *sql.Tx) error {
		versioned := save.Version != nil
		// Only a save that starts from the current revision changes the row, so
		// two saves from the same revision cannot both succeed.
		query := fmt.Sprintf(`UPDATE %s SET CONTENT = ?, NAME = COALESCE(NULLIF(?, ''), NAME), REVISION = REVISION + 1, UPDATED_AT = ?, UPDATED_BY = ?,
VERSIONED_AT = CASE WHEN ? THEN ? ELSE VERSIONED_AT END
WHERE WORKBOOK_ID = ? AND OWNER = ? AND REVISION = ? AND DELETED_AT IS NULL`, repository.table)
		result, err := tx.ExecContext(ctx, query, save.Content, save.Name, save.At.UTC(), save.By, versioned, save.At.UTC(), save.ID, save.Owner, save.BaseRevision)
		if err != nil {
			return err
		}
		affected, err := result.RowsAffected()
		if err != nil {
			return err
		}
		if affected == 0 {
			var revision int64
			check := fmt.Sprintf(`SELECT REVISION FROM %s WHERE WORKBOOK_ID = ? AND OWNER = ? AND DELETED_AT IS NULL`, repository.table)
			err := tx.QueryRowContext(ctx, check, save.ID, save.Owner).Scan(&revision)
			if errors.Is(err, sql.ErrNoRows) {
				found = false
				return errNothingSaved
			}
			if err != nil {
				return err
			}
			return model.ErrWorkbookConflict
		}
		if !versioned {
			return nil
		}
		if err := repository.insertVersion(ctx, tx, *save.Version); err != nil {
			return err
		}
		prune := fmt.Sprintf(`DELETE FROM %[1]s WHERE WORKBOOK_ID = ? AND VERSION_ID NOT IN (
SELECT VERSION_ID FROM %[1]s WHERE WORKBOOK_ID = ? ORDER BY SAVED_AT DESC, REVISION DESC LIMIT %[2]d)`, repository.versions, max(keepVersions, 1))
		_, err = tx.ExecContext(ctx, prune, save.ID, save.ID)
		return err
	})
	if errors.Is(err, errNothingSaved) {
		return 0, false, nil
	}
	if errors.Is(err, model.ErrWorkbookConflict) {
		return 0, true, err
	}
	if err != nil {
		return 0, found, err
	}
	return save.BaseRevision + 1, true, nil
}

// errNothingSaved rolls back a save of a workbook that was not found.
var errNothingSaved = errors.New("workbook not found")

func (repository *WorkbookRepository) Trash(ctx context.Context, id, owner string, at time.Time) (bool, error) {
	query := fmt.Sprintf(`UPDATE %s SET DELETED_AT = ? WHERE WORKBOOK_ID = ? AND OWNER = ? AND DELETED_AT IS NULL`, repository.table)
	result, err := repository.db.ExecContext(ctx, query, at.UTC(), id, owner)
	if err != nil {
		return false, fmt.Errorf("delete workbook: %w", err)
	}
	affected, err := result.RowsAffected()
	return affected > 0, err
}

func (repository *WorkbookRepository) ListTrashed(ctx context.Context, owner string) ([]model.Workbook, error) {
	query := fmt.Sprintf(`SELECT %s FROM %s WHERE OWNER = ? AND DELETED_AT IS NOT NULL ORDER BY DELETED_AT DESC`, workbookColumns, repository.table)
	rows, err := repository.db.QueryContext(ctx, query, owner)
	if err != nil {
		return nil, fmt.Errorf("list the workbook trash: %w", err)
	}
	defer rows.Close()
	var list []model.Workbook
	for rows.Next() {
		workbook, err := scanWorkbook(rows)
		if err != nil {
			return nil, fmt.Errorf("list the workbook trash: %w", err)
		}
		list = append(list, workbook)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list the workbook trash: %w", err)
	}
	return list, nil
}

func (repository *WorkbookRepository) Untrash(ctx context.Context, id, owner string) (bool, error) {
	query := fmt.Sprintf(`UPDATE %s SET DELETED_AT = NULL WHERE WORKBOOK_ID = ? AND OWNER = ? AND DELETED_AT IS NOT NULL`, repository.table)
	result, err := repository.db.ExecContext(ctx, query, id, owner)
	if err != nil {
		return false, fmt.Errorf("restore workbook: %w", err)
	}
	affected, err := result.RowsAffected()
	return affected > 0, err
}

func (repository *WorkbookRepository) ListVersions(ctx context.Context, id string) ([]model.WorkbookVersion, error) {
	query := fmt.Sprintf(`SELECT VERSION_ID, REVISION, SAVED_AT, SAVED_BY, KIND FROM %s WHERE WORKBOOK_ID = ? ORDER BY SAVED_AT DESC, REVISION DESC`, repository.versions)
	rows, err := repository.db.QueryContext(ctx, query, id)
	if err != nil {
		return nil, fmt.Errorf("list workbook versions: %w", err)
	}
	defer rows.Close()
	var list []model.WorkbookVersion
	for rows.Next() {
		version := model.WorkbookVersion{WorkbookID: id}
		var saved time.Time
		if err := rows.Scan(&version.ID, &version.Revision, &saved, &version.SavedBy, &version.Kind); err != nil {
			return nil, fmt.Errorf("list workbook versions: %w", err)
		}
		version.SavedAt = utcWall(saved)
		list = append(list, version)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list workbook versions: %w", err)
	}
	return list, nil
}

func (repository *WorkbookRepository) GetVersion(ctx context.Context, id, versionID string) (model.WorkbookVersion, bool, error) {
	query := fmt.Sprintf(`SELECT VERSION_ID, REVISION, SAVED_AT, SAVED_BY, KIND, CONTENT FROM %s WHERE WORKBOOK_ID = ? AND VERSION_ID = ? LIMIT 1`, repository.versions)
	version := model.WorkbookVersion{WorkbookID: id}
	var saved time.Time
	err := repository.db.QueryRowContext(ctx, query, id, versionID).Scan(&version.ID, &version.Revision, &saved, &version.SavedBy, &version.Kind, &version.Content)
	if errors.Is(err, sql.ErrNoRows) {
		return model.WorkbookVersion{}, false, nil
	}
	if err != nil {
		return model.WorkbookVersion{}, false, fmt.Errorf("read workbook version: %w", err)
	}
	version.SavedAt = utcWall(saved)
	return version, true, nil
}

func (repository *WorkbookRepository) DeleteTrashed(ctx context.Context, cutoff time.Time) (int64, error) {
	var removed int64
	err := repository.inTransaction(ctx, "empty the workbook trash", func(tx *sql.Tx) error {
		versions := fmt.Sprintf(`DELETE FROM %s WHERE WORKBOOK_ID IN (SELECT WORKBOOK_ID FROM %s WHERE DELETED_AT < ?)`, repository.versions, repository.table)
		if _, err := tx.ExecContext(ctx, versions, cutoff.UTC()); err != nil {
			return err
		}
		shares := fmt.Sprintf(`DELETE FROM %s WHERE WORKBOOK_ID IN (SELECT WORKBOOK_ID FROM %s WHERE DELETED_AT < ?)`, repository.shares, repository.table)
		if _, err := tx.ExecContext(ctx, shares, cutoff.UTC()); err != nil {
			return err
		}
		result, err := tx.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE DELETED_AT < ?`, repository.table), cutoff.UTC())
		if err != nil {
			return err
		}
		removed, err = result.RowsAffected()
		return err
	})
	return removed, err
}

// inTransaction runs work in a transaction, committing only if it succeeds.
// The model's own errors are returned as they are; others are labelled with
// operation.
func (repository *WorkbookRepository) inTransaction(ctx context.Context, operation string, work func(*sql.Tx) error) error {
	tx, err := repository.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("%s: %w", operation, err)
	}
	if err := work(tx); err != nil {
		_ = tx.Rollback()
		if errors.Is(err, model.ErrWorkbookCapacity) || errors.Is(err, model.ErrWorkbookConflict) || errors.Is(err, errNothingSaved) {
			return err
		}
		return fmt.Errorf("%s: %w", operation, err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("%s: %w", operation, err)
	}
	return nil
}

func (repository *WorkbookRepository) SharedWith(ctx context.Context, id, person string) (bool, error) {
	query := fmt.Sprintf(`SELECT 1 FROM %s WHERE WORKBOOK_ID = ? AND UPPER(PERSON) = UPPER(?) LIMIT 1`, repository.shares)
	var found int
	err := repository.db.QueryRowContext(ctx, query, id, person).Scan(&found)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("read workbook share: %w", err)
	}
	return true, nil
}

func (repository *WorkbookRepository) ListShared(ctx context.Context, person string) ([]model.Workbook, error) {
	query := fmt.Sprintf(`SELECT %s FROM %s WHERE DELETED_AT IS NULL AND WORKBOOK_ID IN (SELECT WORKBOOK_ID FROM %s WHERE UPPER(PERSON) = UPPER(?)) ORDER BY UPDATED_AT DESC`,
		workbookColumns, repository.table, repository.shares)
	rows, err := repository.db.QueryContext(ctx, query, person)
	if err != nil {
		return nil, fmt.Errorf("list shared workbooks: %w", err)
	}
	defer rows.Close()
	var list []model.Workbook
	for rows.Next() {
		workbook, err := scanWorkbook(rows)
		if err != nil {
			return nil, fmt.Errorf("list shared workbooks: %w", err)
		}
		list = append(list, workbook)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list shared workbooks: %w", err)
	}
	return list, nil
}

func (repository *WorkbookRepository) Shares(ctx context.Context, id string) ([]string, error) {
	rows, err := repository.db.QueryContext(ctx, fmt.Sprintf(`SELECT PERSON FROM %s WHERE WORKBOOK_ID = ? ORDER BY PERSON`, repository.shares), id)
	if err != nil {
		return nil, fmt.Errorf("read workbook shares: %w", err)
	}
	defer rows.Close()
	people := []string{}
	for rows.Next() {
		var person string
		if err := rows.Scan(&person); err != nil {
			return nil, fmt.Errorf("read workbook shares: %w", err)
		}
		people = append(people, person)
	}
	return people, rows.Err()
}

func (repository *WorkbookRepository) SetShares(ctx context.Context, id, owner string, people []string, at time.Time) (bool, error) {
	found := false
	err := repository.inTransaction(ctx, "share workbook", func(tx *sql.Tx) error {
		var one int
		check := fmt.Sprintf(`SELECT 1 FROM %s WHERE WORKBOOK_ID = ? AND OWNER = ? AND DELETED_AT IS NULL`, repository.table)
		err := tx.QueryRowContext(ctx, check, id, owner).Scan(&one)
		if errors.Is(err, sql.ErrNoRows) {
			return errNothingSaved
		}
		if err != nil {
			return err
		}
		found = true
		if _, err := tx.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE WORKBOOK_ID = ?`, repository.shares), id); err != nil {
			return err
		}
		if len(people) == 0 {
			return nil
		}
		values := make([]string, 0, len(people))
		args := make([]any, 0, len(people)*3)
		for _, person := range people {
			values = append(values, "(?, ?, ?)")
			args = append(args, id, person, at.UTC())
		}
		insert := fmt.Sprintf(`INSERT INTO %s (WORKBOOK_ID, PERSON, GRANTED_AT) VALUES %s`, repository.shares, strings.Join(values, ", "))
		_, err = tx.ExecContext(ctx, insert, args...)
		return err
	})
	if errors.Is(err, errNothingSaved) {
		return false, nil
	}
	return found && err == nil, err
}

// Close releases the repository's connections.
func (repository *WorkbookRepository) Close() error { return repository.db.Close() }
