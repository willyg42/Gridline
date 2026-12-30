package server

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// The hosted experience on demo data, for looking at and for tests
// (GRIDLINE_DEMO_HOSTED=on): several made-up people share one server on this
// computer, with workbooks, schedules and the audit log in files. Whoever
// opens the page chooses who to be, so this proves nothing about anybody: main
// refuses it with real data and on any address but this computer's own.

const demoPersonCookie = "gridline_demo_person"

// DemoPerson is one of the people to be.
type DemoPerson struct {
	Name string `json:"name"`
	Role string `json:"role"`
}

var demoPeople = []DemoPerson{
	{Name: "ANA_RUIZ", Role: "HR analyst"},
	{Name: "BEN_COLE", Role: "Sales manager"},
	{Name: "CARLA_DIAZ", Role: "Data steward, reviews the audit log"},
}

// DemoReviewer is the demo person who may read everybody's events.
const DemoReviewer = "CARLA_DIAZ"

func demoIdentity(r *http.Request) (Principal, error) {
	if cookie, err := r.Cookie(demoPersonCookie); err == nil {
		for _, person := range demoPeople {
			if person.Name == cookie.Value {
				return Principal{ID: person.Name}, nil
			}
		}
	}
	return Principal{ID: demoPeople[0].Name}, nil
}

// demoCallers stands in for Snowflake's sign-in: everybody reads the demo data.
type demoCallers struct{}

func (demoCallers) CurrentUser(context.Context, string) (string, error) {
	return "", errors.New("the demo has no sign-in")
}

func (demoCallers) OpenProvider(_ context.Context, person string, _ func() string) (model.TableProvider, error) {
	return demo.Provider{User: person}, nil
}

func (demoCallers) HoldProvider(_ context.Context, person, _ string) (model.TableProvider, error) {
	return demo.Provider{User: person}, nil
}

// DemoHostedOptions keeps the demo's workbooks, schedules and audit log in
// files in dir.
func DemoHostedOptions(dir string) ([]RuntimeOption, error) {
	audit, err := newFileAuditRepository(filepath.Join(dir, "audit-log.jsonl"))
	if err != nil {
		return nil, err
	}
	workbooks, err := newFileWorkbookRepository(filepath.Join(dir, "workbooks.json"))
	if err != nil {
		return nil, err
	}
	schedules, err := newFileScheduleRepository(filepath.Join(dir, "schedules.json"))
	if err != nil {
		return nil, err
	}
	return []RuntimeOption{WithAuditLog(audit, []string{DemoReviewer}), WithWorkbooks(workbooks), WithHostedSchedules(schedules),
		WithTableRules(&fileRuleRepository{path: filepath.Join(dir, "table-rules.jsonl")}, []string{DemoReviewer})}, nil
}

// DefaultDemoHostedDir is where the hosted demo keeps its files; deleting the
// folder starts it afresh.
func DefaultDemoHostedDir() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "Gridline", "Hosted demo"), nil
}

// NewDemoHostedRuntime builds the hosted application on demo data.
func NewDemoHostedRuntime(logger *slog.Logger, options ...RuntimeOption) Runtime {
	callers := newCallerIdentity(demoCallers{}, logger)
	people := newPersonProviders(callers.connector())
	app := application{
		connections: newConnectionManager(nil, connectionInfo{State: "demo", Managed: true}, nil), logger: logger, aggregates: newAggregateResultCache(),
		identify: demoIdentity, people: people, callers: callers, demoPeople: demoPeople,
	}
	runtime := finishRuntime(app, "demo", true, options)
	runtime.close = append(runtime.close, people.Close)
	return runtime
}

// handleDemoPerson chooses who to be, in the hosted demo only.
func (app application) handleDemoPerson(w http.ResponseWriter, r *http.Request) {
	var request struct {
		Name string `json:"name"`
	}
	if len(app.demoPeople) == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "people sign in through Snowflake here"})
		return
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&request); err != nil ||
		!slices.ContainsFunc(app.demoPeople, func(person DemoPerson) bool { return person.Name == request.Name }) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "choose one of the demo's people"})
		return
	}
	http.SetCookie(w, &http.Cookie{Name: demoPersonCookie, Value: request.Name, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode})
	w.WriteHeader(http.StatusNoContent)
}

// fileWorkbookRepository is the in-memory workbook store, written to a file
// after each change, so the hosted demo keeps its workbooks over a restart.
type fileWorkbookRepository struct {
	*memoryWorkbookRepository
	path string
}

type savedWorkbooks struct {
	Workbooks map[string]model.Workbook          `json:"workbooks"`
	Versions  map[string][]model.WorkbookVersion `json:"versions"`
	Shares    map[string][]string                `json:"shares"`
}

func newFileWorkbookRepository(path string) (*fileWorkbookRepository, error) {
	repository := &fileWorkbookRepository{memoryWorkbookRepository: newMemoryWorkbookRepository(1000), path: path}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return repository, nil
	}
	if err != nil {
		return nil, err
	}
	saved := savedWorkbooks{Workbooks: repository.workbooks, Versions: repository.versions, Shares: repository.shares}
	return repository, json.Unmarshal(data, &saved)
}

func (repository *fileWorkbookRepository) keep(err error) error {
	if err != nil {
		return err
	}
	repository.mu.Lock()
	defer repository.mu.Unlock()
	data, err := json.Marshal(savedWorkbooks{Workbooks: repository.workbooks, Versions: repository.versions, Shares: repository.shares})
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(repository.path), 0o700); err != nil {
		return err
	}
	return writeFileAtomically(repository.path, data)
}

func (repository *fileWorkbookRepository) Create(ctx context.Context, workbook model.Workbook, first model.WorkbookVersion, maxPerOwner int) error {
	return repository.keep(repository.memoryWorkbookRepository.Create(ctx, workbook, first, maxPerOwner))
}

func (repository *fileWorkbookRepository) Save(ctx context.Context, save model.WorkbookSave, keepVersions int) (int64, bool, error) {
	revision, found, err := repository.memoryWorkbookRepository.Save(ctx, save, keepVersions)
	return revision, found, repository.keep(err)
}

func (repository *fileWorkbookRepository) Trash(ctx context.Context, id, owner string, at time.Time) (bool, error) {
	done, err := repository.memoryWorkbookRepository.Trash(ctx, id, owner, at)
	return done, repository.keep(err)
}

func (repository *fileWorkbookRepository) Untrash(ctx context.Context, id, owner string) (bool, error) {
	done, err := repository.memoryWorkbookRepository.Untrash(ctx, id, owner)
	return done, repository.keep(err)
}

func (repository *fileWorkbookRepository) DeleteTrashed(ctx context.Context, cutoff time.Time) (int64, error) {
	removed, err := repository.memoryWorkbookRepository.DeleteTrashed(ctx, cutoff)
	if removed == 0 {
		return 0, err
	}
	return removed, repository.keep(err)
}

func (repository *fileWorkbookRepository) SetShares(ctx context.Context, id, owner string, people []string, at time.Time) (bool, error) {
	done, err := repository.memoryWorkbookRepository.SetShares(ctx, id, owner, people, at)
	return done, repository.keep(err)
}
