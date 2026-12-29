package server

import (
	"context"
	"errors"
	"time"

	"github.com/willyg42/gridline/internal/model"
	"github.com/willyg42/gridline/internal/snowflake"
)

// Whose access a hosted schedule runs under: its owner's, and nobody else's.
// Snowflake lets a service act for a person only while that person is there,
// so while an owner uses Gridline, a few connections are opened as them and
// kept (snowflake.HoldProvider). Every scheduled query runs on those, and
// Snowflake checks the owner's roles, grants and policies at that moment. When
// they are gone, after a restart for one, the schedule waits until its owner
// opens Gridline again; it never runs as the service.

const (
	// ownerCheckEvery is how often a person's visit is looked at.
	ownerCheckEvery = time.Minute
	// accessRenewEvery is how old kept connections get before a visit
	// replaces them, so a long absence starts with fresh ones.
	accessRenewEvery = time.Hour
	// accessKeptFor is how long they are kept after the last visit: a month's
	// schedule runs, one whose owner no longer comes stops.
	accessKeptFor = 35 * 24 * time.Hour
	accessWait    = 45 * time.Second
	// maximumKeptOwners bounds the connections kept, a few for each person.
	maximumKeptOwners = 100
)

// scheduleHolder is a CallerSource that can keep a person's access.
type scheduleHolder interface {
	HoldProvider(ctx context.Context, person, callerToken string) (model.TableProvider, error)
}

// keptAccess is one person's kept connections. They are closed once nothing
// uses them after they were given up.
type keptAccess struct {
	provider model.TableProvider
	opened   time.Time
	users    int
	gone     bool
}

type scheduleOwner struct {
	schedules map[string]hostedSchedule
	ended     []endedSchedule
	loaded    time.Time
	access    *keptAccess
	visited   time.Time
	checked   time.Time
	checking  bool
	// again asks a look that is under way for another: something changed
	// after it began.
	again bool
	// changes counts what keep and forget did to schedules, so that a list
	// read before one of them never replaces it.
	changes int
}

func (owner *scheduleOwner) active() bool {
	for _, each := range owner.schedules {
		if !each.schedule.Paused && !each.schedule.heldBack() {
			return true
		}
	}
	return false
}

func (hosted *hostedSchedules) ownerLocked(person string) *scheduleOwner {
	owner := hosted.owners[person]
	if owner == nil {
		owner = &scheduleOwner{schedules: map[string]hostedSchedule{}}
		hosted.owners[person] = owner
	}
	return owner
}

// visited is called for each request of a verified person. Now and then it
// looks, in the background, whether they have schedules to keep access for.
func (hosted *hostedSchedules) visited(person string) {
	hosted.mu.Lock()
	defer hosted.mu.Unlock()
	owner := hosted.ownerLocked(person)
	now := hosted.now()
	owner.visited = now
	if hosted.closed || now.Sub(owner.checked) < ownerCheckEvery {
		return
	}
	if owner.checking {
		owner.again = true
		return
	}
	owner.checking, owner.checked = true, now
	hosted.work.Add(1)
	go func() {
		defer hosted.work.Done()
		for again := true; again; {
			hosted.keepAccess(person)
			hosted.mu.Lock()
			again = owner.again && !hosted.closed
			owner.again, owner.checking = false, again
			if again {
				owner.checked = hosted.now()
			}
			hosted.mu.Unlock()
		}
	}()
}

// lookAgain has the next visit look at once: a schedule was just made.
func (hosted *hostedSchedules) lookAgain(person string) {
	hosted.mu.Lock()
	hosted.ownerLocked(person).checked = time.Time{}
	hosted.mu.Unlock()
	hosted.visited(person)
}

func (hosted *hostedSchedules) keepAccess(person string) {
	ctx, cancel := context.WithTimeout(hosted.base, accessWait)
	defer cancel()
	hosted.mu.Lock()
	owner := hosted.ownerLocked(person)
	stale := hosted.now().Sub(owner.loaded) >= accessRenewEvery
	hosted.mu.Unlock()
	if stale {
		if err := hosted.load(ctx, person); err != nil {
			hosted.logger.Error("read a person's schedules", "error", err)
			return
		}
	}
	hosted.mu.Lock()
	active, access := owner.active(), owner.access
	kept := 0
	for _, each := range hosted.owners {
		if each.access != nil {
			kept++
		}
	}
	hosted.mu.Unlock()
	if !active {
		hosted.giveUp(person, access)
		return
	}
	if access != nil && hosted.now().Sub(access.opened) < accessRenewEvery {
		return
	}
	if access == nil && kept >= maximumKeptOwners {
		hosted.logger.Error("too many people have schedules here; this person's wait", "person", person, "most", maximumKeptOwners)
		return
	}
	provider, err := hosted.open(ctx, person)
	if err != nil {
		// The connections there are, if any, go on being used.
		hosted.logger.Error("open connections to keep for a person's schedules", "person", person, "error", err)
		return
	}
	hosted.mu.Lock()
	if hosted.closed {
		hosted.mu.Unlock()
		CloseProvider(provider)
		return
	}
	owner.access = &keptAccess{provider: provider, opened: hosted.now()}
	hosted.mu.Unlock()
	hosted.retire(access)
	hosted.wakeUp()
}

// use lends a person's kept access until done is called; nil when there is none.
func (hosted *hostedSchedules) use(person string) (access *keptAccess, done func()) {
	hosted.mu.Lock()
	defer hosted.mu.Unlock()
	owner := hosted.owners[person]
	if owner == nil || owner.access == nil {
		return nil, func() {}
	}
	access = owner.access
	access.users++
	return access, func() {
		hosted.mu.Lock()
		access.users--
		last := access.gone && access.users == 0
		hosted.mu.Unlock()
		if last {
			CloseProvider(access.provider)
		}
	}
}

// giveUp drops a person's access if it is still this one.
func (hosted *hostedSchedules) giveUp(person string, access *keptAccess) {
	if access == nil {
		return
	}
	hosted.mu.Lock()
	owner := hosted.owners[person]
	mine := owner != nil && owner.access == access
	if mine {
		owner.access = nil
		// Their next visit opens it again at once.
		owner.checked = time.Time{}
	}
	hosted.mu.Unlock()
	if mine {
		hosted.retire(access)
	}
}

func (hosted *hostedSchedules) retire(access *keptAccess) {
	if access == nil {
		return
	}
	hosted.mu.Lock()
	access.gone = true
	idle := access.users == 0
	hosted.mu.Unlock()
	if idle {
		CloseProvider(access.provider)
	}
}

// check asks whether kept access still works. ended says it never will again.
func (access *keptAccess) check(ctx context.Context) (ended bool, err error) {
	checker, ok := access.provider.(interface{ Check(context.Context) error })
	if !ok {
		return false, nil
	}
	ctx, cancel := context.WithTimeout(ctx, accessWait)
	defer cancel()
	err = checker.Check(ctx)
	return errors.Is(err, snowflake.ErrHoldEnded), err
}
