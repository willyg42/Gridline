package snowflake

import (
	"context"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

type memoryExactCountRepository struct {
	mu     sync.Mutex
	record exactCountRecord
	found  bool
}

func (repository *memoryExactCountRepository) Get(_ context.Context, _ string) (exactCountRecord, bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	return repository.record, repository.found, nil
}

func (repository *memoryExactCountRepository) Claim(_ context.Context, source, owner string, lease time.Duration) (exactCountRecord, bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	if repository.found && exactCountRecordCurrent(repository.record, time.Now()) {
		return repository.record, false, nil
	}
	expiresAt := time.Now().Add(lease)
	repository.record = exactCountRecord{Source: source, State: model.ExactCountQueued, LeaseOwner: owner, LeaseExpiresAt: &expiresAt}
	repository.found = true
	return repository.record, true, nil
}

func (repository *memoryExactCountRepository) MarkRunning(_ context.Context, source, owner string) (bool, error) {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	if repository.record.Source != source || repository.record.LeaseOwner != owner || repository.record.State != model.ExactCountQueued {
		return false, nil
	}
	now := time.Now()
	repository.record.State = model.ExactCountRunning
	repository.record.StartedAt = &now
	return true, nil
}

func (repository *memoryExactCountRepository) Complete(_ context.Context, source, owner string, rows int64, ttl time.Duration) error {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	if repository.record.Source != source || repository.record.LeaseOwner != owner {
		return nil
	}
	now := time.Now()
	expiresAt := now.Add(ttl)
	repository.record.State = model.ExactCountReady
	repository.record.Rows = &rows
	repository.record.CompletedAt = &now
	repository.record.ExpiresAt = &expiresAt
	repository.record.LeaseOwner = ""
	repository.record.LeaseExpiresAt = nil
	return nil
}

func (repository *memoryExactCountRepository) Fail(_ context.Context, source, owner, message string, retryDelay time.Duration) error {
	repository.mu.Lock()
	defer repository.mu.Unlock()
	if repository.record.Source != source || repository.record.LeaseOwner != owner {
		return nil
	}
	expiresAt := time.Now().Add(retryDelay)
	repository.record.State = model.ExactCountFailed
	repository.record.Message = message
	repository.record.ExpiresAt = &expiresAt
	repository.record.LeaseOwner = ""
	repository.record.LeaseExpiresAt = nil
	return nil
}

func TestExactCountCoordinatorCompletesAndReusesDurableResult(t *testing.T) {
	repository := &memoryExactCountRepository{}
	var executions int
	coordinator, err := newExactCountCoordinator(repository, func(context.Context, string) (int64, error) {
		executions++
		return 1_976_628_555, nil
	}, time.Hour, time.Second, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	defer coordinator.Close()

	status, err := coordinator.Request(context.Background(), `"ANALYTICS_DB"."FACT"."ORDERSUMMARY"`)
	if err != nil || status.State != model.ExactCountQueued {
		t.Fatalf("request status = %#v, %v", status, err)
	}
	deadline := time.Now().Add(time.Second)
	for status.State != model.ExactCountReady && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
		status, err = coordinator.Status(context.Background(), `"ANALYTICS_DB"."FACT"."ORDERSUMMARY"`)
		if err != nil {
			t.Fatal(err)
		}
	}
	if status.State != model.ExactCountReady || status.Rows == nil || *status.Rows != 1_976_628_555 {
		t.Fatalf("unexpected ready status: %#v", status)
	}
	status, err = coordinator.Request(context.Background(), `"ANALYTICS_DB"."FACT"."ORDERSUMMARY"`)
	if err != nil || status.State != model.ExactCountReady || executions != 1 {
		t.Fatalf("cached request = %#v, %v; executions = %d", status, err, executions)
	}
}

func TestExactCountCoordinatorPublishesSanitizedFailure(t *testing.T) {
	repository := &memoryExactCountRepository{}
	coordinator, err := newExactCountCoordinator(repository, func(context.Context, string) (int64, error) {
		return 0, context.DeadlineExceeded
	}, time.Hour, time.Second, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	defer coordinator.Close()
	if _, err := coordinator.Request(context.Background(), `"DB"."SCHEMA"."TABLE"`); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(time.Second)
	status := model.ExactCountStatus{}
	for status.State != model.ExactCountFailed && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
		status, err = coordinator.Status(context.Background(), `"DB"."SCHEMA"."TABLE"`)
		if err != nil {
			t.Fatal(err)
		}
	}
	if status.State != model.ExactCountFailed || status.Message == "" || status.Message == context.DeadlineExceeded.Error() {
		t.Fatalf("unexpected failure status: %#v", status)
	}
}
