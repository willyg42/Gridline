package model

import (
	"errors"
	"fmt"
	"strings"
)

// ErrSearchDisabled is returned when a request searches a source that has no
// search columns configured. Search is off by default because searching many
// columns of a large table is costly; the message tells the person what to do.
var ErrSearchDisabled = errors.New("search is not turned on for this table; whoever runs Gridline can turn it on by setting SNOWFLAKE_SEARCH_COLUMNS to the columns to search")

// MaximumSearchColumns bounds how many columns one search may cover, so a
// person who chooses columns cannot turn every keystroke into a scan of a very
// wide table.
const MaximumSearchColumns = 16

// ValidateSearchColumns checks the columns a request asks to search (an empty
// list means the table's default). Names are cleaned of surrounding space and
// repeats; whether each exists is checked by the provider against the table.
func ValidateSearchColumns(columns []string) ([]string, error) {
	if len(columns) == 0 {
		return nil, nil
	}
	if len(columns) > MaximumSearchColumns {
		return nil, fmt.Errorf("a search can cover at most %d columns", MaximumSearchColumns)
	}
	seen := map[string]bool{}
	cleaned := make([]string, 0, len(columns))
	for _, name := range columns {
		name = strings.TrimSpace(name)
		if name == "" || len(name) > 255 {
			return nil, errors.New("search columns must be column names")
		}
		if !seen[name] {
			seen[name] = true
			cleaned = append(cleaned, name)
		}
	}
	return cleaned, nil
}
