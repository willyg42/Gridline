package model

import (
	"context"
	"errors"
	"time"
)

// A StoredSchedule is a scheduled export of a hosted deployment as its table
// keeps it. Definition is opaque here: the server writes and reads it. It
// holds a structured export, never SQL, and no credentials.
type StoredSchedule struct {
	ID    string
	Owner string
	// Revision counts the changes of Definition, so that two instances never
	// write over each other's.
	Revision   int64
	Definition []byte
	CreatedAt  time.Time
	UpdatedAt  time.Time
	// DeletedAt is set on a schedule deleted, whose Definition is then only
	// what is kept of its runs.
	DeletedAt *time.Time
	// Holder is the run that has the schedule, until LeaseUntil unless it
	// says it is still at work. SendingAt is when that run began to send: a
	// run found with it set, its lease over, may have sent its email.
	Holder     string
	LeaseUntil time.Time
	SendingAt  *time.Time
}

// ErrScheduleCapacity is when a deployment or a person has as many schedules
// as they may.
var ErrScheduleCapacity = errors.New("too many scheduled exports")

// ScheduleRepository keeps schedules where several instances share them. Each
// change says what it expects to find and answers false when it is not so.
type ScheduleRepository interface {
	// Create stores a new schedule unless the deployment has maxAll already.
	Create(ctx context.Context, schedule StoredSchedule, maxAll int) error
	Get(ctx context.Context, id string) (StoredSchedule, bool, error)
	// ListOwned are a person's schedules, deleted ones included.
	ListOwned(ctx context.Context, owner string) ([]StoredSchedule, error)
	// ListActive are everybody's that are not deleted, at most limit.
	ListActive(ctx context.Context, limit int) ([]StoredSchedule, error)
	// Save writes Definition, UpdatedAt and DeletedAt if the schedule is still
	// at Revision and not deleted, and moves it to the next one. A lease stays.
	Save(ctx context.Context, schedule StoredSchedule) (bool, error)
	// Claim gives a run the schedule until `until` if it is still at revision,
	// not deleted, and no other run has it at now.
	Claim(ctx context.Context, id string, revision int64, holder string, until, now time.Time) (bool, error)
	// Renew lets the holder keep it longer.
	Renew(ctx context.Context, id, holder string, until time.Time) (bool, error)
	// BeginSend marks that the holder is about to send, once, if the schedule
	// is still at revision, not deleted, and its lease is not over at now.
	BeginSend(ctx context.Context, id string, revision int64, holder string, now time.Time) (bool, error)
	// Finish is Save by the holder, which also gives the schedule back.
	Finish(ctx context.Context, schedule StoredSchedule, holder string) (bool, error)
	// Release gives it back unchanged.
	Release(ctx context.Context, id, holder string) error
	// DeleteEnded removes what is kept of schedules deleted before cutoff.
	DeleteEnded(ctx context.Context, cutoff time.Time) (int64, error)
}
