package server

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"

	"github.com/willyg42/gridline/internal/model"
)

// Runtime is everything a front end (the local web server or the
// desktop window) needs to serve the application.
type Runtime struct {
	Handler http.Handler
	Manager *connectionManager
	Logger  *slog.Logger
	Mode    string
	Managed bool
	close   []func()
	app     application
}

// A RuntimeOption changes how the application is built.
type RuntimeOption func(*application)

// WithSharedSessions keeps query sessions in a repository several instances
// share, instead of in this process. The runtime closes the repository.
func WithSharedSessions(repository model.QuerySessionRepository) RuntimeOption {
	return func(app *application) {
		app.sessions = newSharedQuerySessionStore(repository, sessionReadCache)
	}
}

// WithSharedExports keeps export download tickets in a repository several
// instances share, so a download may reach any instance. The runtime closes the
// repository.
func WithSharedExports(repository model.ExportTicketRepository) RuntimeOption {
	return func(app *application) {
		app.exports = newSharedExportStore(repository, true)
	}
}

// WithWorkbooks keeps workbooks on the server. It applies only to a runtime
// that verifies each caller (NewCallerRuntime); elsewhere every request runs as
// one identity and workbooks could not have separate owners. The runtime closes
// the repository.
func WithWorkbooks(repository model.WorkbookRepository) RuntimeOption {
	return func(app *application) {
		app.workbooks = newWorkbookStore(repository)
	}
}

// WithAuditLog keeps the audit log everyone shares in repository, which
// reviewers may read in full and anyone else for their own events. Like
// WithWorkbooks it applies only where each caller is verified. The runtime
// closes the repository.
func WithAuditLog(repository model.AuditRepository, reviewers []string) RuntimeOption {
	return func(app *application) {
		app.audit = newAuditLog(repository, reviewers)
	}
}

// WithHostedSchedules keeps everybody's scheduled exports in repository, and
// runs them on the server as the person each belongs to. It needs a
// CallerSource that can keep a person's access (HoldProvider). The runtime
// closes the repository.
func WithHostedSchedules(repository model.ScheduleRepository) RuntimeOption {
	return func(app *application) {
		app.hosted = newHostedSchedules(repository, "Snowflake")
	}
}

// WithSpendLedger keeps each person's estimated warehouse use in a file, so the
// day's figure, each workbook's figure and the daily alert follow them across
// browsers. An empty path keeps it in memory only.
func WithSpendLedger(path string) RuntimeOption {
	return func(app *application) {
		app.spend = newSpendLedger(path, app.logger)
	}
}

// DefaultSpendPath is where the ledger file lives, beside the saved connections.
func DefaultSpendPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "Gridline", "spend.json"), nil
}

// WithQueryHistory keeps each person's query history in the file at path (in
// memory when it is ""). It needs to know people apart, so a deployment that
// runs everyone as one identity goes without.
func WithQueryHistory(path string) RuntimeOption {
	return func(app *application) {
		app.history = newQueryHistory(path, app.logger)
	}
}

// DefaultHistoryPath is where the query history lives, beside the saved
// connections and apart from any workbook.
func DefaultHistoryPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "Gridline", "query-history.json"), nil
}

// WithExportSchedules keeps scheduled exports in the file at path (in memory
// when it is "") and writes their files to folder. Local runs only.
func WithExportSchedules(path, folder string) RuntimeOption {
	return func(app *application) {
		app.schedules = newScheduleStore(path, folder, app.logger)
	}
}

// WithMailServer lets schedules email their files, with the mail server's
// settings kept in the file at path (in memory when it is "") and its
// password in the profiles' credential store. Local runs only.
func WithMailServer(path string, profiles *ProfileStore) RuntimeOption {
	return func(app *application) {
		var secrets secretStore
		if profiles != nil {
			secrets = profiles.secrets
		}
		app.mail = newMailStore(path, secrets, app.logger)
	}
}

// DefaultMailPath is the mail server's settings file, beside the schedules.
func DefaultMailPath() (string, error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, "Gridline", "mail.json"), nil
}

// DefaultSchedulePaths are the schedules file, beside the saved connections,
// and the folder their exports are written to.
func DefaultSchedulePaths() (path, folder string, err error) {
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", "", err
	}
	return filepath.Join(dir, "Gridline", "schedules.json"), filepath.Join(dir, "Gridline", "Scheduled exports"), nil
}

// WithStagedExports lets Snowflake write very large exports in the background.
// Jobs are kept in repository, or in this process when it is nil. The runtime
// closes the repository.
func WithStagedExports(repository model.StagedExportRepository) RuntimeOption {
	return func(app *application) {
		if repository == nil {
			repository = newMemoryStagedRepository(stagedMemoryMaximum)
		}
		app.staged = newStagedExportStore(repository)
	}
}

// NewRuntime builds the HTTP application around a data provider.
func NewRuntime(provider model.TableProvider, mode string, managed bool, profiles *ProfileStore, logger *slog.Logger, options ...RuntimeOption) Runtime {
	if configurable, ok := provider.(interface{ SetLogger(*slog.Logger) }); ok {
		configurable.SetLogger(logger)
	}
	info := connectionInfo{State: "demo", Managed: managed}
	if managed {
		info.State = "connected"
	}
	manager := newConnectionManager(provider, info, profiles)
	app := application{connections: manager, logger: logger, aggregates: newAggregateResultCache()}
	return finishRuntime(app, mode, managed, options)
}

// NewCallerRuntime builds a hosted application that runs every query as the
// person who sent it (caller's rights). There is no shared service provider:
// each verified person gets their own, opened on first use.
func NewCallerRuntime(source CallerSource, logger *slog.Logger, options ...RuntimeOption) Runtime {
	if logger == nil {
		logger = slog.Default()
	}
	if configurable, ok := source.(interface{ SetLogger(*slog.Logger) }); ok {
		configurable.SetLogger(logger)
	}
	callers := newCallerIdentity(source, logger)
	people := newPersonProviders(callers.connector())
	manager := newConnectionManager(nil, connectionInfo{State: "connected", Managed: true}, nil)
	app := application{
		connections: manager, logger: logger, aggregates: newAggregateResultCache(),
		identify: callers.resolve, people: people, callers: callers,
	}
	runtime := finishRuntime(app, "snowflake", true, options)
	runtime.close = append(runtime.close, people.Close, func() { closeIfCloser(source) })
	return runtime
}

func finishRuntime(app application, mode string, managed bool, options []RuntimeOption) Runtime {
	app.supportMode, app.supportManaged = mode, managed
	for _, option := range options {
		option(&app)
	}
	if app.sessions == nil {
		app.sessions = newQuerySessionStore()
	}
	if app.exports == nil {
		app.exports = newExportStore()
	}
	if app.schedules != nil && managed {
		app.logger.Error("scheduled exports run only on local runs; they are turned off")
		app.schedules = nil
	}
	if app.history != nil && managed && app.callers == nil {
		app.logger.Error("the query history needs to know people apart; it is turned off")
		app.history = nil
	}
	if app.workbooks != nil && app.callers == nil {
		app.logger.Error("server workbooks need caller identity; they are turned off")
		closeIfCloser(app.workbooks.repository)
		app.workbooks = nil
	}
	if app.audit != nil && app.callers == nil {
		app.logger.Error("the shared audit log needs caller identity; it is turned off")
		closeIfCloser(app.audit.repository)
		app.audit = nil
	}
	if hosted := app.hosted; hosted != nil {
		var holder scheduleHolder
		if app.callers != nil {
			holder, _ = app.callers.source.(scheduleHolder)
		}
		if holder == nil {
			app.logger.Error("scheduled exports need caller identity; they are turned off")
			closeIfCloser(hosted.repository)
			app.hosted = nil
		} else {
			callers := app.callers
			hosted.open = func(ctx context.Context, person string) (model.TableProvider, error) {
				return holder.HoldProvider(ctx, person, callers.latestToken(person))
			}
			if mode == "demo" {
				hosted.place = "demo data"
			}
			hosted.attach(app)
		}
	}
	if app.signIn != nil && (managed || app.schedules == nil) {
		app.signIn = nil
	}
	if app.signIn != nil && app.signIn.start.Background {
		app.unattended = newUnattendedStart(app.connections, app.logger)
	}
	sessions, exports := app.sessions, app.exports
	runtime := Runtime{Handler: app.routes(), Manager: app.connections, Logger: app.logger, Mode: mode, Managed: managed, app: app}
	runtime.close = append(runtime.close, sessions.Close, func() { closeIfCloser(sessions.repository) },
		exports.Close, func() { closeIfCloser(exports.repository) })
	if staged := app.staged; staged != nil {
		runtime.close = append(runtime.close, staged.Close, func() { closeIfCloser(staged.repository) })
	}
	if hosted := app.hosted; hosted != nil {
		// Before the audit log, which its last runs write to.
		hosted.start()
		runtime.close = append(runtime.close, hosted.Close, func() { closeIfCloser(hosted.repository) })
	}
	if rules := app.rules; rules != nil {
		runtime.close = append(runtime.close, func() { closeIfCloser(rules.repository) })
	}
	if audit := app.audit; audit != nil {
		runtime.close = append(runtime.close, audit.Close, func() { closeIfCloser(audit.repository) })
	}
	if workbooks := app.workbooks; workbooks != nil {
		runtime.close = append(runtime.close, workbooks.Close, func() { closeIfCloser(workbooks.repository) })
	}
	if schedules := app.schedules; schedules != nil {
		app.startScheduler()
		app.unattended.begin()
		runtime.close = append(runtime.close, app.unattended.stop)
		runtime.close = append(runtime.close, schedules.Close)
	}
	return runtime
}

func closeIfCloser(value any) {
	if closer, ok := value.(interface{ Close() error }); ok {
		_ = closer.Close()
	}
}

// Close releases the runtime's connections.
func (runtime Runtime) Close() {
	for _, close := range runtime.close {
		close()
	}
	if runtime.Manager != nil {
		runtime.Manager.CloseAll()
	}
}
