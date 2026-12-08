package snowflake

import (
	"context"
	"errors"
	"fmt"
	"strconv"
)

// personCountLimit is how many background counts one person may have queued or
// running at once. Each holds one of their pooled connections.
const personCountLimit = 2

var errPersonCountsBusy = errors.New("two row counts are already running for you; try again when one finishes")

// personCounts makes background exact counts per person in a caller's-rights
// deployment. The shared count table is Gridline's own bookkeeping, written as
// the service; each count runs as the person, and its key names them, so one
// person's count (which their row access policies shaped) is never shown to
// another.
type personCounts struct {
	person string
	slots  chan struct{}
}

func newPersonCounts(person string) *personCounts {
	return &personCounts{person: person, slots: make(chan struct{}, personCountLimit)}
}

// key is the person's quoted name, a space, then the source. A source
// identifier never contains a space outside quotes, so a person's key can never
// equal a source alone (the key a single-identity deployment uses), and the
// quoted name cannot run into the source.
func (counts *personCounts) key(source string) string {
	return strconv.Quote(counts.person) + " " + source
}

// prepare opens the connection the count will run on while the person's request
// is still in progress, so it logs in with the token that request carried. A
// count may wait in the queue and then run for many minutes, far longer than a
// caller token is valid; an open connection keeps working after that.
func (counts *personCounts) prepare(scoped *Provider) prepareCount {
	return func(ctx context.Context) (func(context.Context) (int64, error), func(), error) {
		select {
		case counts.slots <- struct{}{}:
		default:
			return nil, nil, errPersonCountsBusy
		}
		conn, err := scoped.db.Conn(ctx)
		if err != nil {
			<-counts.slots
			return nil, nil, fmt.Errorf("open a connection for the row count: %w", err)
		}
		source := scoped.source
		count := func(countContext context.Context) (int64, error) {
			var rows int64
			if err := conn.QueryRowContext(countContext, fmt.Sprintf("SELECT COUNT(*) FROM %s", source)).Scan(&rows); err != nil {
				return 0, fmt.Errorf("count Snowflake source rows: %w", err)
			}
			return rows, nil
		}
		release := func() {
			_ = conn.Close()
			<-counts.slots
		}
		return count, release, nil
	}
}
