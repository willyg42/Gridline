package model

import (
	"context"
	"errors"
	"time"
)

// A Workbook is a workbook saved on the server: its owner, name and current
// content. Content is the workbook file (the same JSON a .gridline file holds);
// the server stores it without running anything from it. See
// docs/workbook-repository-design.md.
type Workbook struct {
	ID        string
	Owner     string
	Name      string
	Revision  int64
	Content   string
	CreatedAt time.Time
	UpdatedAt time.Time
	UpdatedBy string
	// VersionedAt is when the newest version-history entry was recorded.
	VersionedAt time.Time
	// DeletedAt is set while the workbook is in the trash.
	DeletedAt *time.Time
}

// A WorkbookVersion is an earlier copy of a workbook kept in its history.
type WorkbookVersion struct {
	WorkbookID string
	ID         string
	Revision   int64
	SavedAt    time.Time
	SavedBy    string
	Kind       string
	Content    string
}

// Kinds of version-history entry.
const (
	WorkbookSaveKind     = "save"
	WorkbookAutosaveKind = "autosave"
	WorkbookRestoreKind  = "restore"
)

// A WorkbookSave replaces a workbook's content if it is still at BaseRevision.
// An empty Name keeps the current name. Version, when set, is recorded in the
// history in the same change.
type WorkbookSave struct {
	ID           string
	Owner        string
	BaseRevision int64
	Name         string
	Content      string
	At           time.Time
	By           string
	Version      *WorkbookVersion
}

var (
	// ErrWorkbookConflict means the workbook was saved by someone else (or
	// another window) since the revision the save started from.
	ErrWorkbookConflict = errors.New("this workbook was changed since it was opened")
	// ErrWorkbookCapacity means the owner has as many workbooks as allowed.
	ErrWorkbookCapacity = errors.New("you have too many workbooks; delete some and try again")
)

// WorkbookRepository keeps server workbooks and their version history.
// Methods that change a workbook take the owner and change nothing for anyone
// else; reading by id returns the workbook whoever owns it, and the caller
// checks access.
type WorkbookRepository interface {
	// Create stores a new workbook and its first version, unless the owner
	// already has maxPerOwner workbooks (ErrWorkbookCapacity).
	Create(ctx context.Context, workbook Workbook, first WorkbookVersion, maxPerOwner int) error
	// Get returns a workbook, including one in the trash.
	Get(ctx context.Context, id string) (Workbook, bool, error)
	// ListOwned returns the owner's workbooks that are not in the trash,
	// newest first, without content.
	ListOwned(ctx context.Context, owner string) ([]Workbook, error)
	// Save applies a save. It returns the new revision, ErrWorkbookConflict when
	// the workbook is no longer at the base revision, or found=false when the
	// owner has no such workbook outside the trash. When a version is recorded,
	// history beyond keepVersions entries is deleted.
	Save(ctx context.Context, save WorkbookSave, keepVersions int) (revision int64, found bool, err error)
	// Trash moves the owner's workbook to the trash.
	Trash(ctx context.Context, id, owner string, at time.Time) (bool, error)
	// ListTrashed returns the owner's workbooks in the trash, most recently
	// deleted first, without content.
	ListTrashed(ctx context.Context, owner string) ([]Workbook, error)
	// Untrash takes the owner's workbook out of the trash. It reports false
	// when the owner has no such workbook in the trash.
	Untrash(ctx context.Context, id, owner string) (bool, error)
	// ListVersions returns a workbook's history, newest first, without content.
	ListVersions(ctx context.Context, id string) ([]WorkbookVersion, error)
	// GetVersion returns one entry of a workbook's history, with content.
	GetVersion(ctx context.Context, id, versionID string) (WorkbookVersion, bool, error)
	// DeleteTrashed permanently deletes workbooks, with their history and
	// shares, that were moved to the trash before cutoff.
	DeleteTrashed(ctx context.Context, cutoff time.Time) (int64, error)

	// SharedWith reports whether the workbook is shared with person. Names are
	// compared without regard to case, as Snowflake compares user names.
	SharedWith(ctx context.Context, id, person string) (bool, error)
	// ListShared returns workbooks shared with person that are not in the
	// trash, newest first, without content.
	ListShared(ctx context.Context, person string) ([]Workbook, error)
	// Shares returns the people a workbook is shared with.
	Shares(ctx context.Context, id string) ([]string, error)
	// SetShares replaces the people the owner's workbook is shared with. It
	// reports false when the owner has no such workbook outside the trash.
	SetShares(ctx context.Context, id, owner string, people []string, at time.Time) (bool, error)
}

// MaxWorkbookShares is how many people one workbook may be shared with.
const MaxWorkbookShares = 50
