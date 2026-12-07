package model

import (
	"context"
)

// MaxExportRowLimit is the most rows any export may be configured to return.
const MaxExportRowLimit = 50_000_000

// ExportColumn describes one column of an export.
type ExportColumn struct {
	Header string
	Type   string
}

// ExportStream yields the rows of one export, one at a time.
type ExportStream interface {
	Columns() []ExportColumn
	// Next returns the next row, or ok=false when there are no more.
	Next() (row []any, ok bool, err error)
	// Truncated reports whether more rows matched than the limit allowed.
	// Valid once Next has returned ok=false.
	Truncated() bool
	QueryID() string
	Close() error
}

// RowExporter is implemented by providers that can stream a filtered result.
type RowExporter interface {
	// ValidateExport rejects a definition that could not be exported, without
	// running the export.
	ValidateExport(context.Context, QuerySpec) error
	OpenExport(ctx context.Context, spec QuerySpec, limit int64) (ExportStream, error)
}
