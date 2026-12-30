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
	StagedQuerying = "querying"
	StagedWriting  = "writing"
	// StagedSplitting is the moment between two parts of a split export, while
	// one instance has claimed the next part and has yet to submit its copy.
	StagedSplitting = "splitting"
	StagedReady     = "ready"
	StagedFailed    = "failed"
	StagedCancelled = "cancelled"
)

// StagedRunning reports whether a phase is still running in Snowflake.
func StagedRunning(phase string) bool {
	return phase == StagedQuerying || phase == StagedWriting || phase == StagedSplitting
}

// ErrStagedNotSplittable means the export's rows have no order a part can be
// cut by, so the result can only be written as one file.
var ErrStagedNotSplittable = errors.New("this export has no row order to split by")

// StagedFile is one finished file in the stage.
type StagedFile struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
}

// StagedExport is one export job. QueryID is the running statement: the query
// while querying, the copy while writing. ResultID is the finished query whose
// result the copy reads.
type StagedExport struct {
	ID    string    `json:"-"`
	Owner string    `json:"-"`
	Spec  QuerySpec `json:"spec"`
	// RestrictedColumns are the columns the workbook restricts, by key, for
	// the job's record to say which the file uses and which it leaves out.
	RestrictedColumns []string `json:"restrictedColumns,omitempty"`
	// RulesAtStart are the table rules in force when the file was made, set by
	// the server: a column restricted later keeps the file from being
	// downloaded.
	RulesAtStart []string `json:"rulesAtStart,omitempty"`
	// What the sheet keeps from the file, and the names of the table's fields
	// and their declared types, for the job's record.
	HiddenColumns []string          `json:"hiddenColumns,omitempty"`
	NotesLeftOut  int               `json:"notesLeftOut,omitempty"`
	TypedLeftOut  int               `json:"typedLeftOut,omitempty"`
	Labels        map[string]string `json:"labels,omitempty"`
	SourceTypes   map[string]string `json:"sourceTypes,omitempty"`
	// Connection names the added connection the job runs on; empty is the main
	// one. Every later step (checking, downloading, removing) uses it.
	Connection string `json:"connection,omitempty"`
	// AsOf, when set (RFC 3339), is the time the export reads the table as of.
	// Every query the job submits, including a rerun, carries it.
	AsOf      string       `json:"asOf,omitempty"`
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
	// A result too large for one file is written as parts, one after another,
	// each a range of the ordered rows. Part is the one being written (1-based),
	// PartRows how many rows a part holds, Written the rows in finished parts.
	// All are zero for an export written as one file.
	Part     int   `json:"part,omitempty"`
	PartRows int64 `json:"partRows,omitempty"`
	Written  int64 `json:"written,omitempty"`
	// Numbered is set when the query was run again with a row number added,
	// because the first run had no order to cut parts by.
	Numbered bool `json:"numbered,omitempty"`
	// Probing is set while a small sample of an ordered, very large result is
	// written to measure how big its rows are, before the real write.
	Probing bool `json:"probing,omitempty"`
	// Halved is set once a part has been retried at half the size.
	Halved    bool      `json:"halved,omitempty"`
	CreatedAt time.Time `json:"-"`
	ExpiresAt time.Time `json:"-"`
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
	// ToRow, when above zero, writes only rows FromRow+1 to ToRow of the
	// ordered result, as one part of a split export.
	FromRow, ToRow int64
	// Numbered says the query carries a row number although the export has no
	// order of its own.
	Numbered bool
}

// StagedExporter is implemented by providers that can have the warehouse write
// export files. Every method runs as the person the provider belongs to, and
// the files are readable only by that identity.
type StagedExporter interface {
	// StartStagedExport submits the export's query without waiting and returns
	// its query id. It asks for one row more than the limit, to tell when the
	// result was cut short.
	// numbered adds a row number even when the export has no order, so the
	// result can be written in parts.
	StartStagedExport(ctx context.Context, spec QuerySpec, limit int64, numbered bool) (string, error)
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
