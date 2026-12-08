package snowflake

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

type exactCountRecord struct {
	Source         string
	State          string
	Rows           *int64
	StartedAt      *time.Time
	CompletedAt    *time.Time
	ExpiresAt      *time.Time
	Message        string
	LeaseOwner     string
	LeaseExpiresAt *time.Time
}

type exactCountRepository interface {
	Get(context.Context, string) (exactCountRecord, bool, error)
	Claim(context.Context, string, string, time.Duration) (exactCountRecord, bool, error)
	MarkRunning(context.Context, string, string) (bool, error)
	Complete(context.Context, string, string, int64, time.Duration) error
	Fail(context.Context, string, string, string, time.Duration) error
}

// exactCountJob is one claimed count. key identifies it in the durable table:
// the source alone, or the person and the source when each person counts under
// their own identity. count runs it; release, if set, frees what count holds.
type exactCountJob struct {
	key     string
	owner   string
	count   func(context.Context) (int64, error)
	release func()
}

// prepareCount readies a claimed count while the request is still running, so
// anything that needs the requester (a connection opened with their token) is
// taken while it is valid.
type prepareCount func(context.Context) (count func(context.Context) (int64, error), release func(), err error)

type cachedExactCountRecord struct {
	record exactCountRecord
	found  bool
	readAt time.Time
}

type exactCountCoordinator struct {
	repository  exactCountRepository
	execute     func(context.Context, string) (int64, error)
	ttl         time.Duration
	timeout     time.Duration
	retryDelay  time.Duration
	owner       string
	logger      *slog.Logger
	jobs        chan exactCountJob
	context     context.Context
	cancel      context.CancelFunc
	mu          sync.Mutex
	queued      map[string]bool
	statusMu    sync.Mutex
	statusCache map[string]cachedExactCountRecord
	wait        sync.WaitGroup
}

func newExactCountCoordinator(repository exactCountRepository, execute func(context.Context, string) (int64, error), ttl, timeout time.Duration, logger *slog.Logger) (*exactCountCoordinator, error) {
	return newExactCountWorkers(repository, execute, ttl, timeout, logger, 1)
}

// newExactCountWorkers runs up to workers counts at once.
func newExactCountWorkers(repository exactCountRepository, execute func(context.Context, string) (int64, error), ttl, timeout time.Duration, logger *slog.Logger, workers int) (*exactCountCoordinator, error) {
	owner, err := model.NewID()
	if err != nil {
		return nil, fmt.Errorf("create count worker identity: %w", err)
	}
	workerContext, cancel := context.WithCancel(context.Background())
	coordinator := &exactCountCoordinator{
		repository:  repository,
		execute:     execute,
		ttl:         ttl,
		timeout:     timeout,
		retryDelay:  5 * time.Minute,
		owner:       owner,
		logger:      logger,
		jobs:        make(chan exactCountJob, 64),
		context:     workerContext,
		cancel:      cancel,
		queued:      make(map[string]bool),
		statusCache: make(map[string]cachedExactCountRecord),
	}
	for range max(1, workers) {
		coordinator.wait.Add(1)
		go coordinator.work()
	}
	return coordinator, nil
}

func (coordinator *exactCountCoordinator) SetLogger(logger *slog.Logger) {
	if logger != nil {
		coordinator.logger = logger
	}
}

func (coordinator *exactCountCoordinator) Request(ctx context.Context, source string) (model.ExactCountStatus, error) {
	return coordinator.requestWith(ctx, source, func(context.Context) (func(context.Context) (int64, error), func(), error) {
		return func(countContext context.Context) (int64, error) { return coordinator.execute(countContext, source) }, nil, nil
	})
}

// requestWith starts a count under key unless a current one exists. prepare is
// called only when this instance claimed the count.
func (coordinator *exactCountCoordinator) requestWith(ctx context.Context, key string, prepare prepareCount) (model.ExactCountStatus, error) {
	record, found, err := coordinator.readStatus(ctx, key)
	if err != nil {
		return model.ExactCountStatus{}, err
	}
	if found && exactCountRecordCurrent(record, time.Now()) {
		return publicExactCountStatus(record), nil
	}
	record, claimed, err := coordinator.repository.Claim(ctx, key, coordinator.owner, coordinator.timeout+time.Minute)
	if err != nil {
		return model.ExactCountStatus{}, err
	}
	if !claimed {
		return publicExactCountStatus(record), nil
	}
	coordinator.rememberStatus(key, record, true)
	giveUp := func(message string, retry time.Duration) {
		persistContext, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		_ = coordinator.repository.Fail(persistContext, key, coordinator.owner, message, retry)
		coordinator.invalidateStatus(key)
	}
	count, release, err := prepare(ctx)
	if err != nil {
		giveUp("Exact row count could not start. It can be retried shortly.", time.Minute)
		return model.ExactCountStatus{}, err
	}
	accepted, err := coordinator.enqueue(exactCountJob{key: key, owner: coordinator.owner, count: count, release: release})
	if !accepted && release != nil {
		release()
	}
	if err != nil {
		giveUp("Count capacity is temporarily unavailable.", time.Minute)
		return model.ExactCountStatus{}, err
	}
	return publicExactCountStatus(record), nil
}

func (coordinator *exactCountCoordinator) Status(ctx context.Context, source string) (model.ExactCountStatus, error) {
	record, found, err := coordinator.readStatus(ctx, source)
	if err != nil {
		return model.ExactCountStatus{}, err
	}
	if !found {
		return model.ExactCountStatus{State: model.ExactCountIdle}, nil
	}
	return publicExactCountStatus(record), nil
}

func (coordinator *exactCountCoordinator) readStatus(ctx context.Context, source string) (exactCountRecord, bool, error) {
	coordinator.statusMu.Lock()
	defer coordinator.statusMu.Unlock()
	if cached, ok := coordinator.statusCache[source]; ok && time.Since(cached.readAt) < 2*time.Second {
		return cached.record, cached.found, nil
	}
	record, found, err := coordinator.repository.Get(ctx, source)
	if err == nil {
		coordinator.statusCache[source] = cachedExactCountRecord{record: record, found: found, readAt: time.Now()}
	}
	return record, found, err
}

func (coordinator *exactCountCoordinator) rememberStatus(source string, record exactCountRecord, found bool) {
	coordinator.statusMu.Lock()
	coordinator.statusCache[source] = cachedExactCountRecord{record: record, found: found, readAt: time.Now()}
	coordinator.statusMu.Unlock()
}

func (coordinator *exactCountCoordinator) invalidateStatus(source string) {
	coordinator.statusMu.Lock()
	delete(coordinator.statusCache, source)
	coordinator.statusMu.Unlock()
}

func exactCountRecordCurrent(record exactCountRecord, now time.Time) bool {
	switch record.State {
	case model.ExactCountReady, model.ExactCountFailed:
		return record.ExpiresAt != nil && record.ExpiresAt.After(now)
	case model.ExactCountQueued, model.ExactCountRunning:
		return record.LeaseExpiresAt != nil && record.LeaseExpiresAt.After(now)
	default:
		return false
	}
}

func publicExactCountStatus(record exactCountRecord) model.ExactCountStatus {
	status := model.ExactCountStatus{
		State:       record.State,
		Rows:        record.Rows,
		StartedAt:   record.StartedAt,
		CompletedAt: record.CompletedAt,
		ExpiresAt:   record.ExpiresAt,
	}
	switch record.State {
	case model.ExactCountQueued, model.ExactCountRunning:
		status.RetryAfterMS = 2000
	case model.ExactCountFailed:
		status.Message = record.Message
	}
	return status
}

// enqueue reports whether the job was taken; a job already queued under the
// same key is not, and its resources stay with the caller.
func (coordinator *exactCountCoordinator) enqueue(job exactCountJob) (bool, error) {
	coordinator.mu.Lock()
	if coordinator.queued[job.key] {
		coordinator.mu.Unlock()
		return false, nil
	}
	coordinator.queued[job.key] = true
	coordinator.mu.Unlock()
	select {
	case coordinator.jobs <- job:
		return true, nil
	default:
		coordinator.mu.Lock()
		delete(coordinator.queued, job.key)
		coordinator.mu.Unlock()
		return false, errors.New("exact row count queue is full")
	}
}

func (coordinator *exactCountCoordinator) work() {
	defer coordinator.wait.Done()
	for {
		select {
		case <-coordinator.context.Done():
			return
		case job := <-coordinator.jobs:
			coordinator.run(job)
		}
	}
}

func (coordinator *exactCountCoordinator) run(job exactCountJob) {
	defer func() {
		if job.release != nil {
			job.release()
		}
		coordinator.mu.Lock()
		delete(coordinator.queued, job.key)
		coordinator.mu.Unlock()
	}()
	jobContext, cancel := context.WithTimeout(coordinator.context, coordinator.timeout)
	defer cancel()
	running, err := coordinator.repository.MarkRunning(jobContext, job.key, job.owner)
	if err != nil {
		coordinator.logger.Error("start exact row count", "source", job.key, "error", err)
		return
	}
	if !running {
		return
	}
	coordinator.invalidateStatus(job.key)
	rows, err := job.count(jobContext)
	persistContext, persistCancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer persistCancel()
	if err != nil {
		coordinator.logger.Error("exact row count failed", "source", job.key, "error", err)
		_ = coordinator.repository.Fail(persistContext, job.key, job.owner, "Exact row count failed. It can be retried shortly.", coordinator.retryDelay)
		coordinator.invalidateStatus(job.key)
		return
	}
	if err := coordinator.repository.Complete(persistContext, job.key, job.owner, rows, coordinator.ttl); err != nil {
		coordinator.logger.Error("persist exact row count", "source", job.key, "error", err)
		return
	}
	coordinator.invalidateStatus(job.key)
	coordinator.logger.Info("exact row count ready", "source", job.key, "rows", rows)
}

// Close stops the workers and releases what queued jobs still hold.
func (coordinator *exactCountCoordinator) Close() {
	coordinator.cancel()
	coordinator.wait.Wait()
	for {
		select {
		case job := <-coordinator.jobs:
			if job.release != nil {
				job.release()
			}
		default:
			return
		}
	}
}

type snowflakeExactCountRepository struct {
	db    *sql.DB
	table string
}

func (repository snowflakeExactCountRepository) Get(ctx context.Context, source string) (exactCountRecord, bool, error) {
	query := fmt.Sprintf(`SELECT STATE, ROW_COUNT, STARTED_AT, COMPLETED_AT, EXPIRES_AT, ERROR_MESSAGE, LEASE_OWNER, LEASE_EXPIRES_AT
FROM %s
WHERE SOURCE_IDENTIFIER = ?
ORDER BY UPDATED_AT DESC
LIMIT 1`, repository.table)
	var state string
	var rows sql.NullInt64
	var startedAt, completedAt, expiresAt, leaseExpiresAt sql.NullTime
	var message, leaseOwner sql.NullString
	err := repository.db.QueryRowContext(ctx, query, source).Scan(&state, &rows, &startedAt, &completedAt, &expiresAt, &message, &leaseOwner, &leaseExpiresAt)
	if errors.Is(err, sql.ErrNoRows) {
		return exactCountRecord{}, false, nil
	}
	if err != nil {
		return exactCountRecord{}, false, fmt.Errorf("read exact count cache: %w", err)
	}
	record := exactCountRecord{Source: source, State: strings.ToLower(state), Message: message.String, LeaseOwner: leaseOwner.String}
	if rows.Valid {
		record.Rows = &rows.Int64
	}
	record.StartedAt = nullableTime(startedAt)
	record.CompletedAt = nullableTime(completedAt)
	record.ExpiresAt = nullableTime(expiresAt)
	record.LeaseExpiresAt = nullableTime(leaseExpiresAt)
	return record, true, nil
}

func (repository snowflakeExactCountRepository) Claim(ctx context.Context, source, owner string, lease time.Duration) (exactCountRecord, bool, error) {
	query := fmt.Sprintf(`MERGE INTO %s AS target
USING (SELECT ? AS SOURCE_IDENTIFIER) AS incoming
ON target.SOURCE_IDENTIFIER = incoming.SOURCE_IDENTIFIER
WHEN MATCHED AND (
  (target.STATE IN ('READY', 'FAILED') AND (target.EXPIRES_AT IS NULL OR target.EXPIRES_AT <= CURRENT_TIMESTAMP()))
  OR (target.STATE IN ('QUEUED', 'RUNNING') AND (target.LEASE_EXPIRES_AT IS NULL OR target.LEASE_EXPIRES_AT <= CURRENT_TIMESTAMP()))
) THEN UPDATE SET
  STATE = 'QUEUED', ROW_COUNT = NULL, STARTED_AT = NULL, COMPLETED_AT = NULL,
  EXPIRES_AT = NULL, ERROR_MESSAGE = NULL, LEASE_OWNER = ?,
  LEASE_EXPIRES_AT = DATEADD('SECOND', ?, CURRENT_TIMESTAMP()), UPDATED_AT = CURRENT_TIMESTAMP()
WHEN NOT MATCHED THEN INSERT
  (SOURCE_IDENTIFIER, STATE, LEASE_OWNER, LEASE_EXPIRES_AT, UPDATED_AT)
VALUES
  (incoming.SOURCE_IDENTIFIER, 'QUEUED', ?, DATEADD('SECOND', ?, CURRENT_TIMESTAMP()), CURRENT_TIMESTAMP())`, repository.table)
	seconds := max(int64(1), int64(lease/time.Second))
	if _, err := repository.db.ExecContext(ctx, query, source, owner, seconds, owner, seconds); err != nil {
		return exactCountRecord{}, false, fmt.Errorf("claim exact count lease: %w", err)
	}
	record, found, err := repository.Get(ctx, source)
	if err != nil {
		return exactCountRecord{}, false, err
	}
	if !found {
		return exactCountRecord{}, false, errors.New("exact count lease disappeared after claim")
	}
	return record, record.State == model.ExactCountQueued && record.LeaseOwner == owner, nil
}

func (repository snowflakeExactCountRepository) MarkRunning(ctx context.Context, source, owner string) (bool, error) {
	query := fmt.Sprintf(`UPDATE %s
SET STATE = 'RUNNING', STARTED_AT = COALESCE(STARTED_AT, CURRENT_TIMESTAMP()), UPDATED_AT = CURRENT_TIMESTAMP()
WHERE SOURCE_IDENTIFIER = ? AND STATE = 'QUEUED' AND LEASE_OWNER = ? AND LEASE_EXPIRES_AT > CURRENT_TIMESTAMP()`, repository.table)
	result, err := repository.db.ExecContext(ctx, query, source, owner)
	if err != nil {
		return false, fmt.Errorf("mark exact count running: %w", err)
	}
	rows, err := result.RowsAffected()
	return rows > 0, err
}

func (repository snowflakeExactCountRepository) Complete(ctx context.Context, source, owner string, rows int64, ttl time.Duration) error {
	query := fmt.Sprintf(`UPDATE %s
SET STATE = 'READY', ROW_COUNT = ?, COMPLETED_AT = CURRENT_TIMESTAMP(),
    EXPIRES_AT = DATEADD('SECOND', ?, CURRENT_TIMESTAMP()), ERROR_MESSAGE = NULL,
    LEASE_OWNER = NULL, LEASE_EXPIRES_AT = NULL, UPDATED_AT = CURRENT_TIMESTAMP()
WHERE SOURCE_IDENTIFIER = ? AND LEASE_OWNER = ?`, repository.table)
	result, err := repository.db.ExecContext(ctx, query, rows, max(int64(1), int64(ttl/time.Second)), source, owner)
	if err != nil {
		return fmt.Errorf("complete exact count: %w", err)
	}
	affected, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("read completed exact count rows: %w", err)
	}
	if affected == 0 {
		return errors.New("exact count lease was lost before completion")
	}
	return nil
}

func (repository snowflakeExactCountRepository) Fail(ctx context.Context, source, owner, message string, retryDelay time.Duration) error {
	query := fmt.Sprintf(`UPDATE %s
SET STATE = 'FAILED', ERROR_MESSAGE = ?, EXPIRES_AT = DATEADD('SECOND', ?, CURRENT_TIMESTAMP()),
    LEASE_OWNER = NULL, LEASE_EXPIRES_AT = NULL, UPDATED_AT = CURRENT_TIMESTAMP()
WHERE SOURCE_IDENTIFIER = ? AND LEASE_OWNER = ?`, repository.table)
	result, err := repository.db.ExecContext(ctx, query, message, max(int64(1), int64(retryDelay/time.Second)), source, owner)
	if err != nil {
		return fmt.Errorf("fail exact count: %w", err)
	}
	if _, err := result.RowsAffected(); err != nil {
		return fmt.Errorf("read failed exact count rows: %w", err)
	}
	return nil
}

func nullableTime(value sql.NullTime) *time.Time {
	if !value.Valid {
		return nil
	}
	return &value.Time
}
