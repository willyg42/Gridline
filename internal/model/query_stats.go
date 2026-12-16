package model

import (
	"context"
	"errors"
)

// QueryStats is what Snowflake recorded about one query a person ran: how much
// data it read. Figures Snowflake has not reported are zero.
type QueryStats struct {
	QueryID      string `json:"queryId"`
	BytesScanned int64  `json:"bytesScanned"`
	RowsProduced int64  `json:"rowsProduced"`
}

// ErrQueryStatsUnavailable means the query is not in the recent history this
// person can read (too old, run by someone else, or not yet recorded).
var ErrQueryStatsUnavailable = errors.New("Snowflake has no recent record of that query for this user")

// QueryStatsProvider is implemented by providers that can look up how much data
// a query of the current person read.
type QueryStatsProvider interface {
	QueryStats(ctx context.Context, source, queryID string) (QueryStats, error)
}
