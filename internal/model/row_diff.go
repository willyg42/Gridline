package model

import (
	"context"
	"errors"
	"strings"
	"time"
)

// A row diff says which rows of a source were added, removed or changed between
// an earlier time and now, matching rows by the columns the person names as
// identifying them. It is a full comparison of two reads of the source, so it
// runs only when asked, and it returns counts plus a small sample of each kind.
const (
	RowDiffSample  = 25
	RowDiffMaxKeys = 4
)

// ChangedRow is a row present then and now with different values. Columns lists
// the keys of the columns that differ.
type ChangedRow struct {
	Now     []any    `json:"now"`
	Then    []any    `json:"then"`
	Columns []string `json:"columns"`
}

// RowDiff is the result of comparing a source with itself at an earlier time.
type RowDiff struct {
	Source  string    `json:"source"`
	Since   time.Time `json:"since"`
	Keys    []string  `json:"keys"`
	Columns []Column  `json:"columns"`
	Added   int64     `json:"added"`
	Removed int64     `json:"removed"`
	Changed int64     `json:"changed"`
	// DuplicateKeys is the largest number of rows, then or now, that share a key
	// with another row. Above zero the chosen columns do not identify rows
	// uniquely and the counts are not reliable.
	DuplicateKeys int64 `json:"duplicateKeys"`
	// Samples hold at most RowDiffSample rows each, in key order. Added rows are
	// shown as they are now, removed rows as they were then.
	AddedRows   [][]any      `json:"addedRows"`
	RemovedRows [][]any      `json:"removedRows"`
	ChangedRows []ChangedRow `json:"changedRows"`
	ElapsedMS   int64        `json:"elapsedMs"`
}

// RowDiffer is implemented by providers that can compare a source with itself
// at an earlier time.
type RowDiffer interface {
	CompareRows(ctx context.Context, source string, since time.Time, keys []string) (RowDiff, error)
}

// ValidateRowDiffKeys checks the columns named as identifying a row.
func ValidateRowDiffKeys(keys []string) error {
	if len(keys) == 0 {
		return errors.New("choose the column or columns that identify a row")
	}
	if len(keys) > RowDiffMaxKeys {
		return errors.New("choose at most four columns to identify a row")
	}
	seen := map[string]bool{}
	for _, key := range keys {
		trimmed := strings.ToLower(strings.TrimSpace(key))
		if trimmed == "" {
			return errors.New("a key column is empty")
		}
		if seen[trimmed] {
			return errors.New("a key column is named twice")
		}
		seen[trimmed] = true
	}
	return nil
}
