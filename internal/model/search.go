package model

import "errors"

// ErrSearchDisabled is returned when a request searches a source that has no
// search columns configured. Search is off by default because searching many
// columns of a large table is costly; the message tells the person what to do.
var ErrSearchDisabled = errors.New("search is not turned on for this table; whoever runs Gridline can turn it on by setting SNOWFLAKE_SEARCH_COLUMNS to the columns to search")
