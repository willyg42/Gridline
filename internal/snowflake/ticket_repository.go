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

// TicketRepository keeps export download tickets in a Snowflake table, so the
// download may reach a different Gridline instance from the one that issued
// it. Like SessionRepository it is written with the deployment's own identity.
type TicketRepository struct {
	db    *sql.DB
	table string
}

// OpenTicketRepository connects with the deployment's own identity and checks
// the table can be read.
func OpenTicketRepository(settings Settings, table string) (*TicketRepository, error) {
	db, table, err := openStateTable(settings, table, "GRIDLINE_EXPORT_TABLE")
	if err != nil {
		return nil, err
	}
	repository, err := newTicketRepository(db, table)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	return repository, nil
}

func newTicketRepository(db *sql.DB, table string) (*TicketRepository, error) {
	if err := checkStateTable(db, table, "TICKET_ID", "export ticket"); err != nil {
		return nil, err
	}
	return &TicketRepository{db: db, table: table}, nil
}

func (repository *TicketRepository) Create(ctx context.Context, ticket model.ExportTicket) error {
	definition, err := json.Marshal(ticket)
	if err != nil {
		return fmt.Errorf("encode export ticket: %w", err)
	}
	query := fmt.Sprintf(`INSERT INTO %s (TICKET_ID, OWNER, DEFINITION, EXPIRES_AT) VALUES (?, ?, ?, ?)`, repository.table)
	if _, err := repository.db.ExecContext(ctx, query, ticket.ID, ticket.Owner, string(definition), ticket.ExpiresAt.UTC()); err != nil {
		return fmt.Errorf("store export ticket: %w", err)
	}
	return nil
}

// Take reads the owner's unexpired ticket and then deletes it. Only the request
// whose delete removed the row gets the ticket, so two instances taking the same
// ticket at once cannot both use it.
func (repository *TicketRepository) Take(ctx context.Context, id, owner string, now time.Time) (model.ExportTicket, bool, error) {
	query := fmt.Sprintf(`SELECT DEFINITION, EXPIRES_AT FROM %s WHERE TICKET_ID = ? AND OWNER = ? AND EXPIRES_AT > ? LIMIT 1`, repository.table)
	var definition string
	var expires time.Time
	err := repository.db.QueryRowContext(ctx, query, id, owner, now.UTC()).Scan(&definition, &expires)
	if errors.Is(err, sql.ErrNoRows) {
		return model.ExportTicket{}, false, nil
	}
	if err != nil {
		return model.ExportTicket{}, false, fmt.Errorf("read export ticket: %w", err)
	}
	result, err := repository.db.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE TICKET_ID = ? AND OWNER = ?`, repository.table), id, owner)
	if err != nil {
		return model.ExportTicket{}, false, fmt.Errorf("use export ticket: %w", err)
	}
	if affected, err := result.RowsAffected(); err != nil || affected == 0 {
		return model.ExportTicket{}, false, err
	}
	var ticket model.ExportTicket
	if err := json.Unmarshal([]byte(definition), &ticket); err != nil {
		return model.ExportTicket{}, false, fmt.Errorf("decode export ticket: %w", err)
	}
	ticket.ID, ticket.Owner, ticket.ExpiresAt = id, owner, utcWall(expires)
	return ticket, true, nil
}

func (repository *TicketRepository) DeleteExpired(ctx context.Context, now time.Time) (int64, error) {
	result, err := repository.db.ExecContext(ctx, fmt.Sprintf(`DELETE FROM %s WHERE EXPIRES_AT <= ?`, repository.table), now.UTC())
	if err != nil {
		return 0, fmt.Errorf("delete expired export tickets: %w", err)
	}
	return result.RowsAffected()
}

// Close releases the repository's connections.
func (repository *TicketRepository) Close() error { return repository.db.Close() }
