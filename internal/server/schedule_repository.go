package server

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// fileScheduleRepository keeps schedules in a file, or in memory when path is
// "", for tests and the hosted demo. A real deployment names a Snowflake table.
type fileScheduleRepository struct {
	mu        sync.Mutex
	path      string
	schedules map[string]model.StoredSchedule
}

func newFileScheduleRepository(path string) (*fileScheduleRepository, error) {
	repository := &fileScheduleRepository{path: path, schedules: map[string]model.StoredSchedule{}}
	if path == "" {
		return repository, nil
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return repository, nil
	}
	if err != nil {
		return nil, err
	}
	return repository, json.Unmarshal(data, &repository.schedules)
}

// change applies one change to a schedule if `expected` holds, and keeps it.
func (repository *fileScheduleRepository) change(id string, expected func(model.StoredSchedule) bool, apply func(*model.StoredSchedule)) (bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	before, found := repository.schedules[id]
	if !found || !expected(before) {
		return false, nil
	}
	after := before
	apply(&after)
	repository.schedules[id] = after
	if err := repository.saveLocked(); err != nil {
		repository.schedules[id] = before
		return false, err
	}
	return true, nil
}

func (repository *fileScheduleRepository) saveLocked() error {
	if repository.path == "" {
		return nil
	}
	data, err := json.Marshal(repository.schedules)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(repository.path), 0o700); err != nil {
		return err
	}
	return writeFileAtomically(repository.path, data)
}

func (repository *fileScheduleRepository) Create(_ context.Context, schedule model.StoredSchedule, maxAll int) error {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	active := 0
	for _, each := range repository.schedules {
		if each.DeletedAt == nil {
			active++
		}
	}
	if active >= maxAll {
		return model.ErrScheduleCapacity
	}
	repository.schedules[schedule.ID] = schedule
	if err := repository.saveLocked(); err != nil {
		delete(repository.schedules, schedule.ID)
		return err
	}
	return nil
}

func (repository *fileScheduleRepository) Get(_ context.Context, id string) (model.StoredSchedule, bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	schedule, found := repository.schedules[id]
	return schedule, found, nil
}

func (repository *fileScheduleRepository) list(wanted func(model.StoredSchedule) bool) []model.StoredSchedule {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	var out []model.StoredSchedule
	for _, schedule := range repository.schedules {
		if wanted(schedule) {
			out = append(out, schedule)
		}
	}
	slices.SortFunc(out, func(a, b model.StoredSchedule) int {
		if order := a.CreatedAt.Compare(b.CreatedAt); order != 0 {
			return order
		}
		return strings.Compare(a.ID, b.ID)
	})
	return out
}

func (repository *fileScheduleRepository) ListOwned(_ context.Context, owner string) ([]model.StoredSchedule, error) {
	return repository.list(func(schedule model.StoredSchedule) bool { return schedule.Owner == owner }), nil
}

func (repository *fileScheduleRepository) ListActive(_ context.Context, limit int) ([]model.StoredSchedule, error) {
	out := repository.list(func(schedule model.StoredSchedule) bool { return schedule.DeletedAt == nil })
	return out[:min(len(out), limit)], nil
}

func (repository *fileScheduleRepository) Save(_ context.Context, schedule model.StoredSchedule) (bool, error) {
	return repository.change(schedule.ID, func(stored model.StoredSchedule) bool {
		return stored.Revision == schedule.Revision && stored.DeletedAt == nil
	}, func(stored *model.StoredSchedule) {
		stored.Definition, stored.UpdatedAt, stored.DeletedAt = schedule.Definition, schedule.UpdatedAt, schedule.DeletedAt
		stored.Revision++
	})
}

func (repository *fileScheduleRepository) Claim(_ context.Context, id string, revision int64, holder string, until, now time.Time) (bool, error) {
	return repository.change(id, func(stored model.StoredSchedule) bool {
		return stored.Revision == revision && stored.DeletedAt == nil && (stored.Holder == "" || !stored.LeaseUntil.After(now))
	}, func(stored *model.StoredSchedule) { stored.Holder, stored.LeaseUntil = holder, until })
}

func (repository *fileScheduleRepository) Renew(_ context.Context, id, holder string, until time.Time) (bool, error) {
	return repository.change(id, func(stored model.StoredSchedule) bool { return stored.Holder == holder }, func(stored *model.StoredSchedule) { stored.LeaseUntil = until })
}

func (repository *fileScheduleRepository) BeginSend(_ context.Context, id string, revision int64, holder string, now time.Time) (bool, error) {
	return repository.change(id, func(stored model.StoredSchedule) bool {
		return stored.Revision == revision && stored.Holder == holder && stored.LeaseUntil.After(now) && stored.SendingAt == nil && stored.DeletedAt == nil
	}, func(stored *model.StoredSchedule) { stored.SendingAt = &now })
}

func released(stored *model.StoredSchedule) {
	stored.Holder, stored.LeaseUntil, stored.SendingAt = "", time.Time{}, nil
}

func (repository *fileScheduleRepository) Finish(_ context.Context, schedule model.StoredSchedule, holder string) (bool, error) {
	return repository.change(schedule.ID, func(stored model.StoredSchedule) bool {
		return stored.Revision == schedule.Revision && stored.Holder == holder && stored.DeletedAt == nil
	}, func(stored *model.StoredSchedule) {
		stored.Definition, stored.UpdatedAt = schedule.Definition, schedule.UpdatedAt
		stored.Revision++
		released(stored)
	})
}

func (repository *fileScheduleRepository) Release(_ context.Context, id, holder string) error {
	_, err := repository.change(id, func(stored model.StoredSchedule) bool { return stored.Holder == holder }, released)
	return err
}

func (repository *fileScheduleRepository) DeleteEnded(_ context.Context, cutoff time.Time) (int64, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	var removed int64
	for id, schedule := range repository.schedules {
		if schedule.DeletedAt != nil && schedule.DeletedAt.Before(cutoff) {
			delete(repository.schedules, id)
			removed++
		}
	}
	if removed == 0 {
		return 0, nil
	}
	return removed, repository.saveLocked()
}
