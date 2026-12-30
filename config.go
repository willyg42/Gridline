package main

import (
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strings"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
	"github.com/willyg42/gridline/internal/server"
	"github.com/willyg42/gridline/internal/snowflake"
)

func providerFromEnvironment() (model.TableProvider, string, error) {
	mode := strings.ToLower(strings.TrimSpace(envOr("APP_DATA_MODE", "demo")))
	switch mode {
	case "demo":
		return demo.Provider{}, "demo", nil
	case "snowflake":
		provider, err := newSnowflakeProviderFromEnv()
		if err != nil {
			return nil, "snowflake", err
		}
		return provider, "snowflake", nil
	default:
		return nil, mode, fmt.Errorf("APP_DATA_MODE must be demo or snowflake, got %q", mode)
	}
}

// callerIdentityFromEnv reports whether a hosted deployment runs each query as
// the person who sent it. It is off unless GRIDLINE_IDENTITY=caller.
func callerIdentityFromEnv() (bool, error) {
	switch strings.ToLower(strings.TrimSpace(envOr("GRIDLINE_IDENTITY", "service"))) {
	case "service":
		return false, nil
	case "caller":
		if mode := strings.ToLower(strings.TrimSpace(envOr("APP_DATA_MODE", "demo"))); mode != "snowflake" {
			return false, errors.New("GRIDLINE_IDENTITY=caller needs APP_DATA_MODE=snowflake")
		}
		return true, nil
	default:
		return false, fmt.Errorf("GRIDLINE_IDENTITY must be service or caller, got %q", os.Getenv("GRIDLINE_IDENTITY"))
	}
}

// sharedStateOptionsFromEnv keeps query sessions (GRIDLINE_SESSION_TABLE) and
// export download tickets (GRIDLINE_EXPORT_TABLE) in shared Snowflake tables,
// so several instances can serve one deployment, and keeps workbooks on the
// server (GRIDLINE_WORKBOOK_TABLE), which needs caller identity so that each
// workbook has a verified owner.
func sharedStateOptionsFromEnv(caller bool) ([]server.RuntimeOption, error) {
	sessionTable := strings.TrimSpace(os.Getenv("GRIDLINE_SESSION_TABLE"))
	exportTable := strings.TrimSpace(os.Getenv("GRIDLINE_EXPORT_TABLE"))
	workbookTable := strings.TrimSpace(os.Getenv("GRIDLINE_WORKBOOK_TABLE"))
	auditTable := strings.TrimSpace(os.Getenv("GRIDLINE_AUDIT_TABLE"))
	reviewers, err := server.ParseReviewers(os.Getenv("GRIDLINE_AUDIT_REVIEWERS"))
	if err != nil {
		return nil, err
	}
	if len(reviewers) > 0 && auditTable == "" {
		return nil, errors.New("GRIDLINE_AUDIT_REVIEWERS needs GRIDLINE_AUDIT_TABLE, the log they review")
	}
	rulesTable := strings.TrimSpace(os.Getenv("GRIDLINE_RULES_TABLE"))
	stewards, err := server.ParseStewards(os.Getenv("GRIDLINE_STEWARDS"))
	if err != nil {
		return nil, err
	}
	if (rulesTable == "") != (len(stewards) == 0) {
		return nil, errors.New("GRIDLINE_RULES_TABLE and GRIDLINE_STEWARDS go together: the table keeps the rules and the stewards may change them")
	}
	if rulesTable != "" && !caller {
		return nil, errors.New("GRIDLINE_RULES_TABLE needs GRIDLINE_IDENTITY=caller, so that only a verified steward changes a rule")
	}
	staged, err := stagedExportsFromEnv()
	if err != nil {
		return nil, err
	}
	scheduleTable := strings.TrimSpace(os.Getenv("GRIDLINE_SCHEDULE_TABLE"))
	mail, err := server.MailFromEnvironment(os.Getenv)
	if err != nil {
		return nil, err
	}
	if scheduleTable != "" && !caller {
		return nil, errors.New("GRIDLINE_SCHEDULE_TABLE needs GRIDLINE_IDENTITY=caller, so that a schedule only ever reads what its owner may")
	}
	if scheduleTable != "" && mail == nil {
		return nil, errors.New("GRIDLINE_SCHEDULE_TABLE needs GRIDLINE_MAIL_HOST: a hosted deployment only emails its scheduled exports")
	}
	if scheduleTable == "" && mail != nil {
		return nil, errors.New("GRIDLINE_MAIL_HOST is for scheduled exports on a hosted deployment, which need GRIDLINE_SCHEDULE_TABLE; on your own computer the mail server is set in File > Scheduled exports")
	}
	if sessionTable == "" && exportTable == "" && workbookTable == "" && auditTable == "" && scheduleTable == "" && rulesTable == "" {
		if staged {
			// Jobs kept in this process: one instance.
			return []server.RuntimeOption{server.WithStagedExports(nil)}, nil
		}
		return nil, nil
	}
	if workbookTable != "" && !caller {
		return nil, errors.New("GRIDLINE_WORKBOOK_TABLE needs GRIDLINE_IDENTITY=caller, so that every workbook has a verified owner")
	}
	if auditTable != "" && !caller {
		return nil, errors.New("GRIDLINE_AUDIT_TABLE needs GRIDLINE_IDENTITY=caller, so that every event names a verified person")
	}
	if mode := strings.ToLower(strings.TrimSpace(envOr("APP_DATA_MODE", "demo"))); mode != "snowflake" {
		return nil, errors.New("GRIDLINE_SESSION_TABLE, GRIDLINE_EXPORT_TABLE, GRIDLINE_WORKBOOK_TABLE, GRIDLINE_AUDIT_TABLE, GRIDLINE_SCHEDULE_TABLE and GRIDLINE_RULES_TABLE need APP_DATA_MODE=snowflake")
	}
	settings, err := snowflakeSettingsFromEnv()
	if err != nil {
		return nil, err
	}
	var options []server.RuntimeOption
	if sessionTable != "" {
		repository, err := snowflake.OpenSessionRepository(settings, sessionTable)
		if err != nil {
			return nil, err
		}
		options = append(options, server.WithSharedSessions(repository))
	}
	if exportTable != "" {
		repository, err := snowflake.OpenTicketRepository(settings, exportTable)
		if err != nil {
			return nil, err
		}
		options = append(options, server.WithSharedExports(repository))
	}
	if staged {
		var jobs model.StagedExportRepository
		if exportTable != "" {
			repository, err := snowflake.OpenStagedExportRepository(settings, exportTable)
			if err != nil {
				return nil, err
			}
			jobs = repository
		}
		options = append(options, server.WithStagedExports(jobs))
	}
	if workbookTable != "" {
		repository, err := snowflake.OpenWorkbookRepository(settings, workbookTable)
		if err != nil {
			return nil, err
		}
		options = append(options, server.WithWorkbooks(repository))
	}
	if auditTable != "" {
		repository, err := snowflake.OpenAuditRepository(settings, auditTable)
		if err != nil {
			return nil, err
		}
		options = append(options, server.WithAuditLog(repository, reviewers))
	}
	if rulesTable != "" {
		repository, err := snowflake.OpenTableRuleRepository(settings, rulesTable)
		if err != nil {
			return nil, err
		}
		options = append(options, server.WithTableRules(repository, stewards))
	}
	if scheduleTable != "" {
		repository, err := snowflake.OpenScheduleRepository(settings, scheduleTable)
		if err != nil {
			return nil, err
		}
		options = append(options, server.WithHostedSchedules(repository), server.WithOperatorMail(mail))
	}
	return options, nil
}

// demoHosted says whether to show the hosted experience on demo data.
func demoHosted() bool {
	return strings.EqualFold(strings.TrimSpace(os.Getenv("GRIDLINE_DEMO_HOSTED")), "on")
}

// newDemoHostedRuntime shows a hosted deployment on demo data, with several
// people to choose from. It is refused with real data.
func newDemoHostedRuntime(logger *slog.Logger) (server.Runtime, error) {
	if mode := strings.ToLower(strings.TrimSpace(envOr("APP_DATA_MODE", "demo"))); mode != "demo" {
		return server.Runtime{}, errors.New("GRIDLINE_DEMO_HOSTED lets anyone choose who to be, so it runs only with APP_DATA_MODE=demo")
	}
	dir, err := server.DefaultDemoHostedDir()
	if err != nil {
		return server.Runtime{}, err
	}
	options, err := server.DemoHostedOptions(dir)
	if err != nil {
		return server.Runtime{}, err
	}
	mail, err := server.MailFromEnvironment(os.Getenv)
	if err != nil {
		return server.Runtime{}, err
	}
	if mail != nil {
		options = append(options, server.WithOperatorMail(mail))
	}
	return server.NewDemoHostedRuntime(logger, append(options, server.WithVersion(version))...), nil
}

// stagedExportsFromEnv reads GRIDLINE_EXPORT_STAGED: on lets Snowflake write
// very large exports in the background (docs/staged-exports-design.md).
func stagedExportsFromEnv() (bool, error) {
	switch value := strings.ToLower(strings.TrimSpace(os.Getenv("GRIDLINE_EXPORT_STAGED"))); value {
	case "", "off":
		return false, nil
	case "on":
		return true, nil
	default:
		return false, fmt.Errorf("GRIDLINE_EXPORT_STAGED must be on or off, got %q", value)
	}
}

func newSnowflakeProviderFromEnv() (*snowflake.Provider, error) {
	settings, err := snowflakeSettingsFromEnv()
	if err != nil {
		return nil, err
	}
	return snowflake.NewProvider(settings)
}

func snowflakeSettingsFromEnv() (snowflake.Settings, error) {
	rowEstimate, err := snowflake.ParseOptionalInt64(os.Getenv("SNOWFLAKE_APPROXIMATE_ROWS"))
	if err != nil {
		return snowflake.Settings{}, fmt.Errorf("SNOWFLAKE_APPROXIMATE_ROWS: %w", err)
	}
	cursorColumns := strings.TrimSpace(os.Getenv("SNOWFLAKE_CURSOR_COLUMNS"))
	if cursorColumns == "" {
		cursorColumns = strings.TrimSpace(os.Getenv("SNOWFLAKE_CURSOR_COLUMN"))
	}
	settings := snowflake.Settings{
		AuthMode: strings.ToLower(envOr("SNOWFLAKE_AUTH_MODE", "key_pair")),
		Account:  os.Getenv("SNOWFLAKE_ACCOUNT"), Host: os.Getenv("SNOWFLAKE_HOST"), User: os.Getenv("SNOWFLAKE_USER"),
		TokenFilePath: os.Getenv("SNOWFLAKE_TOKEN_FILE"),
		Password:      os.Getenv("SNOWFLAKE_PASSWORD"), Passcode: os.Getenv("SNOWFLAKE_PASSCODE"), AccessToken: os.Getenv("SNOWFLAKE_PAT"),
		PrivateKeyFile: os.Getenv("SNOWFLAKE_PRIVATE_KEY_FILE"), PrivateKeyPEM: os.Getenv("SNOWFLAKE_PRIVATE_KEY"),
		PassphraseFile: os.Getenv("SNOWFLAKE_PRIVATE_KEY_PASSPHRASE_FILE"), Passphrase: os.Getenv("SNOWFLAKE_PRIVATE_KEY_PASSPHRASE"),
		Database: os.Getenv("SNOWFLAKE_DATABASE"), Schema: os.Getenv("SNOWFLAKE_SCHEMA"),
		Warehouse: os.Getenv("SNOWFLAKE_WAREHOUSE"), Role: os.Getenv("SNOWFLAKE_ROLE"),
		Source: os.Getenv("SNOWFLAKE_SOURCE"), CursorColumns: cursorColumns,
		SearchColumns: os.Getenv("SNOWFLAKE_SEARCH_COLUMNS"), CountMode: strings.ToLower(envOr("SNOWFLAKE_COUNT_MODE", "exact")),
		CountCacheTable: os.Getenv("SNOWFLAKE_COUNT_CACHE_TABLE"),
		CountCacheTTL:   envOr("SNOWFLAKE_COUNT_CACHE_TTL", "24h"), CountTimeout: envOr("SNOWFLAKE_COUNT_TIMEOUT", "30m"),
		ApproximateRows: rowEstimate,
	}
	return settings, nil
}
