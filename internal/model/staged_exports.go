package model

import (
	"context"
	"errors"
	"io"
	"time"
)

// A staged export has Snowflake write the file instead of streaming rows
// through the server: the query runs in the background, then its result is
// copied into a stage only the identity that ran it can read. See
// docs/staged-exports-design.md.

// The phases of a staged export. Querying and writing are running phases; the
// others are final.
const (
	StagedQuerying  = "querying"
	StagedWriting   = "writing"
	StagedReady     = "ready"
	StagedFailed    = "failed"
	StagedCancelled = "cancelled"
)

// StagedRunning reports whether a phase is still running in Snowflake.
func StagedRunning(phase string) bool { return phase == StagedQuerying || phase == StagedWriting }

// StagedFile is one finished file in the stage.
type StagedFile struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
}

// StagedExport is one export job. QueryID is the running statement: the query
// while querying, the copy while writing. ResultID is the finished query whose
// result the copy reads.
type StagedExport struct {
	ID        string       `json:"-"`
	Owner     string       `json:"-"`
	Spec      QuerySpec    `json:"spec"`
	FileName  string       `json:"fileName"`
	Format    string       `json:"format"`
	RowLimit  int64        `json:"rowLimit"`
	Phase     string       `json:"phase"`
	QueryID   string       `json:"queryId,omitempty"`
	ResultID  string       `json:"resultId,omitempty"`
	Rows      int64        `json:"rows,omitempty"`
	Truncated bool         `json:"truncated,omitempty"`
	Files     []StagedFile `json:"files,omitempty"`
	Problem   string       `json:"problem,omitempty"`
	CreatedAt time.Time    `json:"-"`
	ExpiresAt time.Time    `json:"-"`
}

// StagedLimits bounds how many jobs one person may have.
type StagedLimits struct {
	Running int
	Kept    int
}

// ErrStagedExportCapacity means the person already has as many jobs as allowed.
var ErrStagedExportCapacity = errors.New("too many large exports; remove a finished one or wait for one to finish")

// StagedExportRepository keeps staged export jobs. Every read and change is by
// owner, so another person's job is never found.
type StagedExportRepository interface {
	// Create stores a new job, or returns ErrStagedExportCapacity.
	Create(ctx context.Context, job StagedExport, limits StagedLimits) error
	Get(ctx context.Context, id, owner string) (StagedExport, bool, error)
	ListOwned(ctx context.Context, owner string) ([]StagedExport, error)
	// Advance stores the job only if its stored phase is still from, so two
	// instances moving the same job on cannot both do it. It reports whether it
	// stored the job.
	Advance(ctx context.Context, job StagedExport, from string) (bool, error)
	Delete(ctx context.Context, id, owner string) (bool, error)
	// ListExpired returns up to limit jobs, of anyone, that expired by now.
	ListExpired(ctx context.Context, now time.Time, limit int) ([]StagedExport, error)
}

// StagedQueryState is what Snowflake reports about a background statement.
type StagedQueryState struct {
	Done   bool
	Failed bool
	// Rows is the number of rows the statement produced, once done.
	Rows int64
	// Problem is Snowflake's message for a failed statement. It is logged, not
	// shown.
	Problem string
}

// StagedWrite asks for the finished result of an export query to be written to
// the stage.
type StagedWrite struct {
	JobID    string
	Spec     QuerySpec
	ResultID string
	Format   string
	FileName string
	RowLimit int64
}

// StagedExporter is implemented by providers that can have the warehouse write
// export files. Every method runs as the person the provider belongs to, and
// the files are readable only by that identity.
type StagedExporter interface {
	// StartStagedExport submits the export's query without waiting and returns
	// its query id. It asks for one row more than the limit, to tell when the
	// result was cut short.
	StartStagedExport(ctx context.Context, spec QuerySpec, limit int64) (string, error)
	StagedQueryState(ctx context.Context, queryID string) (StagedQueryState, error)
	// WriteStagedExport submits the copy of a finished query into the stage and
	// returns its query id.
	WriteStagedExport(ctx context.Context, write StagedWrite) (string, error)
	StagedFiles(ctx context.Context, jobID string) ([]StagedFile, error)
	// OpenStagedFile reads one finished file from the stage and reports its
	// size. Closing it releases anything kept while reading, such as a
	// temporary copy.
	OpenStagedFile(ctx context.Context, jobID, name string) (io.ReadCloser, int64, error)
	RemoveStagedFiles(ctx context.Context, jobID string) error
	CancelQuery(ctx context.Context, queryID string) error
}
