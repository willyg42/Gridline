package snowflake

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// TableRuleRepository keeps the table rules in the Snowflake table named by
// GRIDLINE_RULES_TABLE, so every instance keeps to the same ones. It only ever
// inserts and selects. Changes are ordered by Snowflake's clock, never an
// instance's own, so one running fast cannot undo a later restriction; of two
// at the same instant the restriction stands.
type TableRuleRepository struct {
	db    *sql.DB
	table string
}

// OpenTableRuleRepository connects with the deployment's own identity and
// checks the table can be read.
func OpenTableRuleRepository(settings Settings, table string) (*TableRuleRepository, error) {
	db, table, err := openStateTable(settings, table, "GRIDLINE_RULES_TABLE")
	if err != nil {
		return nil, err
	}
	repository, err := newTableRuleRepository(db, table)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	return repository, nil
}

func newTableRuleRepository(db *sql.DB, table string) (*TableRuleRepository, error) {
	if err := checkStateTable(db, table, "CHANGE_ID", "table rules"); err != nil {
		return nil, err
	}
	return &TableRuleRepository{db: db, table: table}, nil
}

// maximumRuleChanges bounds the changes read; past it nothing is read, rather
// than some restriction being left out.
const maximumRuleChanges = 10_000

func (repository *TableRuleRepository) Changes(ctx context.Context) ([]model.TableRuleChange, error) {
	rows, err := repository.db.QueryContext(ctx, fmt.Sprintf(`SELECT CHANGED_AT, PERSON, SOURCE, COLUMN_NAME, COLUMN_LABEL, RESTRICTED FROM %s ORDER BY CHANGED_AT, RESTRICTED, CHANGE_ID LIMIT %d`, repository.table, maximumRuleChanges+1))
	if err != nil {
		return nil, fmt.Errorf("read table rules: %w", err)
	}
	defer rows.Close()
	var changes []model.TableRuleChange
	for rows.Next() {
		var change model.TableRuleChange
		var at time.Time
		var label sql.NullString
		if err := rows.Scan(&at, &change.By, &change.Source, &change.Column, &label, &change.Restricted); err != nil {
			return nil, fmt.Errorf("read table rules: %w", err)
		}
		change.At, change.Label = utcWall(at), label.String
		changes = append(changes, change)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read table rules: %w", err)
	}
	if len(changes) > maximumRuleChanges {
		return nil, fmt.Errorf("read table rules: more than %d changes are kept", maximumRuleChanges)
	}
	return changes, nil
}

func (repository *TableRuleRepository) Append(ctx context.Context, change model.TableRuleChange) error {
	id, err := model.NewID()
	if err != nil {
		return err
	}
	query := fmt.Sprintf(`INSERT INTO %s (CHANGE_ID, CHANGED_AT, PERSON, SOURCE, COLUMN_NAME, COLUMN_LABEL, RESTRICTED) SELECT ?, SYSDATE(), ?, ?, ?, ?, ?`, repository.table)
	if _, err := repository.db.ExecContext(ctx, query, id, change.By, change.Source, change.Column, change.Label, change.Restricted); err != nil {
		return fmt.Errorf("store table rule: %w", err)
	}
	return nil
}
