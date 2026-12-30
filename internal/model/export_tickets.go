package model

import (
	"context"
	"time"
)

// An ExportTicket is a validated export waiting to be downloaded: who may
// download it, what to export, and until when. Any server instance can serve
// the download from this alone. See docs/shared-state-design.md.
type ExportTicket struct {
	// ForEveryone says of each column restricted for everyone by which rule, for
	// the file's record and message.
	ForEveryone map[string]string `json:"-"`
	ID          string            `json:"-"`
	Owner       string            `json:"-"`
	// Connection is the added connection the export reads from ("" for the
	// main one). A download link carries no header, so the ticket remembers it.
	Connection string `json:"connection,omitempty"`
	// AsOf is the time the export reads the table as of (RFC 3339), if pinned.
	AsOf         string     `json:"asOf,omitempty"`
	Spec         QuerySpec  `json:"spec"`
	Pivot        *PivotSpec `json:"pivot,omitempty"`
	MeasureNames []string   `json:"measureNames,omitempty"`
	// PivotOptions make a pivot's file match it as shown.
	PivotOptions PivotExportOptions `json:"pivotOptions,omitzero"`
	// Edits are the cells typed into the grid, written as an extra sheet of an
	// Excel file. They live in the browser, so the request carries them.
	Edits []ExportEdit `json:"edits,omitempty"`
	// NotesLeftOut counts the cell notes on the sheet exported, which live in
	// the workbook and are not written; the file's record says so.
	NotesLeftOut int `json:"notesLeftOut,omitempty"`
	// TypedLeftOut counts the cells typed over on that sheet that the file
	// does not list (a file type with no Edits sheet, or a pivot).
	TypedLeftOut int `json:"typedLeftOut,omitempty"`
	// HiddenColumns are the columns hidden on that sheet.
	HiddenColumns []string `json:"hiddenColumns,omitempty"`
	// ComparedLeftOut says that the values of the table the pivot is compared
	// with are not in the file, and why.
	ComparedLeftOut *ComparedLeftOut `json:"comparedLeftOut,omitempty"`
	// RestrictedLeftOut counts the sheet's restricted columns, and
	// RestrictedColumns are their keys. The file's record says which of them
	// the file uses and which it leaves out.
	RestrictedLeftOut int      `json:"restrictedLeftOut,omitempty"`
	RestrictedColumns []string `json:"restrictedColumns,omitempty"`
	// RestrictedCompared are the restricted columns of the table a pivot is
	// compared with, by that table's keys.
	RestrictedCompared []string `json:"restrictedCompared,omitempty"`
	// TakenOut is what a restriction took out besides those columns.
	TakenOut *RestrictedTakenOut `json:"takenOut,omitempty"`
	// Rules are the sheet's conditional formatting rules, which an Excel file
	// carries where it can; its record names the others.
	Rules []ExportRule `json:"rules,omitempty"`
	// Sheet names an Excel file's data sheet: the worksheet tab exported.
	Sheet string `json:"sheet,omitempty"`
	// Labels name the source's fields as the grid does, for the file's record
	// (keyed by column key). The server fills them from the source's own
	// columns; a request never sets them.
	Labels map[string]string `json:"-"`
	// CompareLabels name a compared table's fields the same way.
	CompareLabels map[string]string `json:"-"`
	// SourceTypes are the source's columns' types as the warehouse declares
	// them, by key, so the record can say which table column each field is.
	SourceTypes map[string]string `json:"-"`
	// Partial is, for a pivot that keeps its partial periods, the whole
	// periods of its date fields, so an Excel file can mark the others
	// "(partial)" as the pivot does. The server fills it.
	Partial *WholePeriods `json:"-"`
	// NoWhole, when given, is filled as the export opens if partial periods
	// were to be left out but no period is loaded in full: the file then keeps
	// the partial ones, as the pivot does, and a scheduled email says so.
	NoWhole *WholePeriods `json:"-"`
	// Covered is, for a pivot by a period, the days each date field's rows
	// cover (First to Last): its whole periods when only they are kept, else
	// the data's first and last day. A total of all rows names them, as the
	// rows listed (a Top 25) may cover fewer. The server fills it.
	Covered *WholePeriods `json:"-"`
	// DataEnd is where the data of a pivot by a period ends, when the read of
	// its dates tells. The server fills it.
	DataEnd *DataEnd `json:"-"`
	// FlagFields are, for an Excel pivot, all its row and column fields: the
	// file then has the pivot's F and U beside the values that ask for them.
	// The server fills it.
	FlagFields []string `json:"-"`
	// TextPartial is set for a CSV or TSV file of a pivot: the periods it keeps
	// that the data covers only in part are written here, for its Partial
	// period column.
	TextPartial *WholePeriods `json:"-"`
	// AddUpRows, for a level of subtotals over the rows a Top N keeps, is how
	// many row fields its lines are added up by. The server fills it.
	AddUpRows int `json:"-"`
	// TotalsLevel says it reads a level of a pivot's totals, not its cells.
	// The server fills it.
	TotalsLevel bool `json:"-"`
	// Identity is who the warehouse ran the export as, for its record, when
	// the provider can say. The server fills it; a request never sets it.
	Identity *WarehouseIdentity `json:"-"`
	// Compute is the warehouse the export runs on, for its record's credit
	// estimate, when the provider can say. The server fills it.
	Compute   *ExportCompute `json:"-"`
	FileName  string         `json:"fileName"`
	Format    string         `json:"format"`
	RowLimit  int64          `json:"rowLimit"`
	ExpiresAt time.Time      `json:"-"`
}

// ExportCompute is a warehouse, its size and the size's published rate.
type ExportCompute struct {
	Warehouse      string
	Size           string
	CreditsPerHour float64
}

// ExportEdit is one typed cell: where it is and what was typed.
type ExportEdit struct {
	Worksheet string `json:"worksheet"`
	Row       string `json:"row"`
	Column    string `json:"column"`
	Kind      string `json:"kind"`
	Typed     string `json:"typed"`
}

// ExportTicketRepository keeps export tickets. Take returns a ticket once, only
// to its owner and only before it expires, and removes it; every other case
// reports not found.
type ExportTicketRepository interface {
	Create(ctx context.Context, ticket ExportTicket) error
	Take(ctx context.Context, id, owner string, now time.Time) (ExportTicket, bool, error)
	DeleteExpired(ctx context.Context, now time.Time) (int64, error)
}
