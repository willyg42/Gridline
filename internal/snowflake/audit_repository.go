package snowflake

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// AuditRepository keeps the shared audit log in the Snowflake table named by
// GRIDLINE_AUDIT_TABLE. It only ever inserts and selects, so the service role
// needs no UPDATE or DELETE on the table and cannot rewrite what it wrote.
// Like the other state tables it uses the deployment's own identity and UTC
// times in TIMESTAMP_NTZ columns.
type AuditRepository struct {
	db    *sql.DB
	table string
}

// OpenAuditRepository connects with the deployment's own identity and checks
// the table can be read.
func OpenAuditRepository(settings Settings, table string) (*AuditRepository, error) {
	db, table, err := openStateTable(settings, table, "GRIDLINE_AUDIT_TABLE")
	if err != nil {
		return nil, err
	}
	repository, err := newAuditRepository(db, table)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	return repository, nil
}

func newAuditRepository(db *sql.DB, table string) (*AuditRepository, error) {
	if err := checkStateTable(db, table, "EVENT_ID", "audit log"); err != nil {
		return nil, err
	}
	return &AuditRepository{db: db, table: table}, nil
}

const auditColumns = `EVENT_ID, HAPPENED_AT, PERSON, ACTION, SUBJECT, SUBJECT_ID, SOURCE, SOURCE_COLUMNS, RESTRICTED_COLUMNS, PEOPLE, DETAIL, OUTCOME, ROW_COUNT, QUERY_ID`

func (repository *AuditRepository) Append(ctx context.Context, event model.AuditEvent) error {
	columns, err := json.Marshal(append([]string{}, event.Columns...))
	if err != nil {
		return fmt.Errorf("encode audit event: %w", err)
	}
	restricted, err := json.Marshal(append([]string{}, event.Restricted...))
	if err != nil {
		return fmt.Errorf("encode audit event: %w", err)
	}
	people, err := json.Marshal(append([]string{}, event.People...))
	if err != nil {
		return fmt.Errorf("encode audit event: %w", err)
	}
	var rows any
	if event.Rows != nil {
		rows = *event.Rows
	}
	// The insert is skipped when the event is there already: one kept for
	// another try may have been written though its answer was lost.
	query := fmt.Sprintf(`INSERT INTO %[1]s (%[2]s) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM %[1]s WHERE EVENT_ID = ?)`, repository.table, auditColumns)
	if _, err := repository.db.ExecContext(ctx, query, event.ID, event.At.UTC(), event.Person, event.Action, event.Subject, event.SubjectID, event.Source,
		string(columns), string(restricted), string(people), event.Detail, event.Outcome, rows, event.QueryID, event.ID); err != nil {
		return fmt.Errorf("append audit event: %w", err)
	}
	return nil
}

func (repository *AuditRepository) List(ctx context.Context, filter model.AuditFilter) ([]model.AuditEvent, error) {
	var where []string
	var args []any
	add := func(condition string, values ...any) {
		where = append(where, condition)
		args = append(args, values...)
	}
	if filter.Only != "" {
		add("PERSON = ?", filter.Only)
	}
	if filter.Person != "" {
		add("CONTAINS(UPPER(PERSON), UPPER(?))", filter.Person)
	}
	if filter.Source != "" {
		add("CONTAINS(UPPER(SOURCE), UPPER(?))", filter.Source)
	}
	if filter.Action != "" {
		add("ACTION = ?", filter.Action)
	}
	if filter.Restricted {
		add("RESTRICTED_COLUMNS <> ?", "[]")
	}
	if !filter.From.IsZero() {
		add("HAPPENED_AT >= ?", filter.From.UTC())
	}
	if !filter.To.IsZero() {
		add("HAPPENED_AT < ?", filter.To.UTC())
	}
	if !filter.BeforeAt.IsZero() {
		add("(HAPPENED_AT < ? OR (HAPPENED_AT = ? AND EVENT_ID < ?))", filter.BeforeAt.UTC(), filter.BeforeAt.UTC(), filter.BeforeID)
	}
	query := fmt.Sprintf(`SELECT %s FROM %s`, auditColumns, repository.table)
	if len(where) > 0 {
		query += " WHERE " + strings.Join(where, " AND ")
	}
	query += fmt.Sprintf(" ORDER BY HAPPENED_AT DESC, EVENT_ID DESC LIMIT %d", max(filter.Limit, 1))
	rows, err := repository.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("read audit log: %w", err)
	}
	defer rows.Close()
	var events []model.AuditEvent
	for rows.Next() {
		var event model.AuditEvent
		var at time.Time
		var subject, subjectID, source, columns, restricted, people, detail, outcome, queryID sql.NullString
		var count sql.NullInt64
		if err := rows.Scan(&event.ID, &at, &event.Person, &event.Action, &subject, &subjectID, &source, &columns, &restricted, &people, &detail, &outcome, &count, &queryID); err != nil {
			return nil, fmt.Errorf("read audit log: %w", err)
		}
		event.At = utcWall(at)
		event.Subject, event.SubjectID, event.Source, event.Detail, event.Outcome, event.QueryID = subject.String, subjectID.String, source.String, detail.String, outcome.String, queryID.String
		for _, list := range []struct {
			text string
			into *[]string
		}{{columns.String, &event.Columns}, {restricted.String, &event.Restricted}, {people.String, &event.People}} {
			if list.text == "" {
				continue
			}
			if err := json.Unmarshal([]byte(list.text), list.into); err != nil {
				return nil, fmt.Errorf("read audit log: %w", err)
			}
		}
		if count.Valid {
			event.Rows = &count.Int64
		}
		events = append(events, event)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read audit log: %w", err)
	}
	return events, nil
}

// Close releases the repository's connections.
func (repository *AuditRepository) Close() error { return repository.db.Close() }
