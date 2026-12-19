package model

import (
	"context"
	"time"
)

// RowCountChange is a source's row count at an earlier time beside its count now.
type RowCountChange struct {
	Source string    `json:"source"`
	Since  time.Time `json:"since"`
	Then   int64     `json:"then"`
	Now    int64     `json:"now"`
}

// RowCountComparer is implemented by providers that can count a source as it
// was at an earlier time and as it is now. It runs two counts, so it is only
// ever started by an explicit request.
type RowCountComparer interface {
	CompareRowCounts(ctx context.Context, source string, since time.Time) (RowCountChange, error)
}
