package snowflake

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/snowflakedb/gosnowflake/v2"

	"github.com/willyg42/gridline/internal/model"
)

// Staged exports (docs/staged-exports-design.md). The export query runs in the
// background; once it is done its result is copied into the user stage of the
// identity that ran it, which no other identity can read. The copy has no bind
// parameters: it reads the finished result by query id and every other part of
// it is generated here, so nothing from the request reaches it as text.

const (
	stagedExportArea = "@~/gridline-exports/"
	// stagedMaxFileSize is the largest single file Snowflake writes.
	stagedMaxFileSize = 5 * 1024 * 1024 * 1024
	stagedRowNumber   = "GRIDLINE_ROW_NUMBER"
)

var (
	stagedJobID    = regexp.MustCompile(`^[0-9a-f]{16,64}$`)
	stagedQueryID  = regexp.MustCompile(`^[0-9A-Fa-f-]{16,64}$`)
	stagedFileName = regexp.MustCompile(`^[A-Za-z0-9_-]{1,72}\.(csv|tsv|jsonl|parquet)$`)
	// stagedListedName is a file name as the stage lists it, which may carry a
	// suffix Snowflake added.
	stagedListedName = regexp.MustCompile(`^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,119}$`)
)

// stagedDownloadArea is the folder, under the system's temporary folder, that
// holds files while they are passed on to the browser.
const stagedDownloadArea = "gridline-downloads"

// backgroundQueries submits statements without waiting for them and reads
// their state later, from any connection of the same identity. It also copies
// stage files to this machine.
type backgroundQueries interface {
	submit(ctx context.Context, db *sql.DB, query string, args ...any) (string, error)
	state(ctx context.Context, db *sql.DB, queryID string) (model.StagedQueryState, error)
	// get copies one stage file into a local folder.
	get(ctx context.Context, db *sql.DB, stagePath, folder string) error
}

// driverQueries uses the Snowflake driver's asynchronous mode and query
// monitoring.
type driverQueries struct{}

func (driverQueries) submit(ctx context.Context, db *sql.DB, query string, args ...any) (string, error) {
	queryIDs := make(chan string, 1)
	ctx = gosnowflake.WithQueryIDChan(gosnowflake.WithAsyncMode(ctx), queryIDs)
	if _, err := db.ExecContext(ctx, query, args...); err != nil {
		return "", err
	}
	queryID := receivedQueryID(queryIDs)
	if queryID == "unavailable" {
		return "", errors.New("Snowflake did not report a query id for the export")
	}
	return queryID, nil
}

func (driverQueries) state(ctx context.Context, db *sql.DB, queryID string) (model.StagedQueryState, error) {
	conn, err := db.Conn(ctx)
	if err != nil {
		return model.StagedQueryState{}, err
	}
	defer conn.Close()
	var result model.StagedQueryState
	err = conn.Raw(func(raw any) error {
		monitor, ok := raw.(gosnowflake.SnowflakeConnection)
		if !ok {
			return errors.New("the Snowflake connection cannot report query status")
		}
		status, err := monitor.GetQueryStatus(ctx, queryID)
		if err == nil {
			result = model.StagedQueryState{Done: true, Rows: status.ProducedRows}
			return nil
		}
		var reported *gosnowflake.SnowflakeError
		if !errors.As(err, &reported) {
			return err
		}
		switch {
		case reported.Number == gosnowflake.ErrQueryIsRunning:
			// Still running.
		case reported.Number == gosnowflake.ErrQueryReportedError,
			reported.Number == gosnowflake.ErrQueryStatus && len(reported.MessageArgs) > 0:
			result = model.StagedQueryState{Failed: true, Problem: reported.Error()}
		case reported.Number == gosnowflake.ErrQueryStatus:
			// No status yet: the query was only just submitted.
		default:
			return err
		}
		return nil
	})
	return result, err
}

func (driverQueries) get(ctx context.Context, db *sql.DB, stagePath, folder string) error {
	// The driver writes the file straight to disk; reading it into a stream
	// would hold the whole file in memory.
	target := filepath.ToSlash(folder)
	if strings.ContainsAny(target, "'\\") {
		return errors.New("the download folder cannot be named in a Snowflake statement")
	}
	_, err := db.ExecContext(ctx, "GET "+stagePath+" 'file://"+target+"/'")
	return err
}

func (provider *Provider) background() backgroundQueries {
	if provider.queries != nil {
		return provider.queries
	}
	return driverQueries{}
}

func (provider *Provider) StartStagedExport(ctx context.Context, spec model.QuerySpec, limit int64, numbered bool) (string, error) {
	plan, err := provider.stagedPlan(ctx, spec, limit)
	if err != nil {
		return "", err
	}
	query, args := stagedQuery(plan, limit, numbered)
	queryID, err := provider.background().submit(ctx, provider.db, query, args...)
	if err != nil {
		return "", fmt.Errorf("start Snowflake export: %w", err)
	}
	return queryID, nil
}

func (provider *Provider) stagedPlan(ctx context.Context, spec model.QuerySpec, limit int64) (offsetQueryPlan, error) {
	scoped, spec, err := provider.providerForSpec(ctx, spec)
	if err != nil {
		return offsetQueryPlan{}, err
	}
	planSpec, err := scoped.exportSpec(spec, limit, model.MaxStagedExportRowLimit)
	if err != nil {
		return offsetQueryPlan{}, err
	}
	return scoped.buildOffsetQueryPlan(planSpec)
}

// stagedQuery is the export's rows, with a row number in the export's order
// when it has one, and one row more than the limit.
func stagedQuery(plan offsetQueryPlan, limit int64, numbered bool) (string, []any) {
	selectSQL := plan.selectSQL
	args := append([]any{}, plan.projectionArgs...)
	if plan.windowOrder != "" {
		selectSQL += ", ROW_NUMBER() OVER (ORDER BY " + plan.windowOrder + ") AS " + quoteSnowflakeIdentifier(stagedRowNumber)
		args = append(args, plan.windowArgs...)
	} else if numbered {
		// The number is stored in the result, so every later read of it sees the
		// same numbers, whatever order the rows were produced in.
		selectSQL += ", ROW_NUMBER() OVER (ORDER BY SEQ8()) AS " + quoteSnowflakeIdentifier(stagedRowNumber)
	}
	args = append(args, plan.whereArgs...)
	args = append(args, plan.orderArgs...)
	args = append(args, limit+1)
	return "SELECT " + selectSQL + "\n" + plan.whereSQL + "\nLIMIT ?", args
}

func (provider *Provider) StagedQueryState(ctx context.Context, queryID string) (model.StagedQueryState, error) {
	if !stagedQueryID.MatchString(queryID) {
		return model.StagedQueryState{}, errors.New("not a Snowflake query id")
	}
	state, err := provider.background().state(ctx, provider.db, queryID)
	if err != nil {
		return model.StagedQueryState{}, fmt.Errorf("read Snowflake export status: %w", err)
	}
	return state, nil
}

func (provider *Provider) WriteStagedExport(ctx context.Context, write model.StagedWrite) (string, error) {
	if !stagedJobID.MatchString(write.JobID) || !stagedQueryID.MatchString(write.ResultID) || !stagedFileName.MatchString(write.FileName) {
		return "", errors.New("the export cannot be written")
	}
	plan, err := provider.stagedPlan(ctx, write.Spec, write.RowLimit)
	if err != nil {
		return "", err
	}
	statement, err := stagedCopy(plan, write)
	if err != nil {
		return "", err
	}
	queryID, err := provider.background().submit(ctx, provider.db, statement)
	if err != nil {
		return "", fmt.Errorf("write Snowflake export: %w", err)
	}
	return queryID, nil
}

// stagedCopy copies a finished export query's result into one file in the
// user stage, with the export's headers and order, cut at the limit. Columns
// are read by position, so it does not depend on how the query named them.
func stagedCopy(plan offsetQueryPlan, write model.StagedWrite) (string, error) {
	var columns []string
	var returned []model.ExportColumn
	for _, projection := range plan.Projections {
		if projection.returned {
			returned = append(returned, exportColumn(projection.column))
		}
	}
	shown, at := model.ShownHeaders(returned), 0
	for index, projection := range plan.Projections {
		if !projection.returned {
			continue
		}
		header, heading := returned[at].Header, shown[at]
		at++
		value := fmt.Sprintf("$%d", index+1)
		switch write.Format {
		case "csv", "tsv":
			if projection.column.Type == "text" || projection.column.Type == "status" {
				// The same guard as streamed CSV: text that a spreadsheet program
				// would treat as a formula gets a leading apostrophe.
				value = fmt.Sprintf("IFF(LEFT(%[1]s, 1) IN ('=', '+', '-', '@', CHR(9), CHR(13)), '''' || %[1]s, %[1]s)", value)
			}
			columns = append(columns, value+" AS "+quoteSnowflakeIdentifier(heading))
		case "parquet":
			columns = append(columns, value+" AS "+quoteSnowflakeIdentifier(header))
		case "jsonl":
			columns = append(columns, stringLiteral(header), value)
		default:
			return "", fmt.Errorf("a large export cannot be written as %q", write.Format)
		}
	}
	if len(columns) == 0 {
		return "", errors.New("the export has no columns")
	}
	selectSQL := strings.Join(columns, ", ")
	if write.Format == "jsonl" {
		selectSQL = "OBJECT_CONSTRUCT_KEEP_NULL(" + selectSQL + ")"
	}
	tail := fmt.Sprintf(" LIMIT %d", write.RowLimit)
	if plan.windowOrder != "" || write.Numbered {
		position := len(plan.Projections) + 1
		tail = fmt.Sprintf(" WHERE $%[1]d <= %[2]d ORDER BY $%[1]d", position, write.RowLimit)
		if write.ToRow > 0 {
			tail = fmt.Sprintf(" WHERE $%[1]d > %[2]d AND $%[1]d <= %[3]d ORDER BY $%[1]d", position, write.FromRow, min(write.ToRow, write.RowLimit))
		}
	} else if write.ToRow > 0 {
		// Without a row number, two copies of the same result could cut it
		// differently, so a part could repeat or miss rows.
		return "", model.ErrStagedNotSplittable
	}
	fileFormat := map[string]string{
		"csv":     `TYPE = CSV FIELD_DELIMITER = ',' FIELD_OPTIONALLY_ENCLOSED_BY = '"' NULL_IF = ('') EMPTY_FIELD_AS_NULL = FALSE COMPRESSION = NONE`,
		"tsv":     `TYPE = CSV FIELD_DELIMITER = '\t' FIELD_OPTIONALLY_ENCLOSED_BY = '"' NULL_IF = ('') EMPTY_FIELD_AS_NULL = FALSE COMPRESSION = NONE`,
		"jsonl":   `TYPE = JSON COMPRESSION = NONE`,
		"parquet": `TYPE = PARQUET`,
	}[write.Format]
	header := " HEADER = TRUE"
	if write.Format == "jsonl" {
		header = ""
	}
	return fmt.Sprintf("COPY INTO %s%s/%s\nFROM (SELECT %s FROM TABLE(RESULT_SCAN('%s'))%s)\nFILE_FORMAT = (%s)%s SINGLE = TRUE MAX_FILE_SIZE = %d OVERWRITE = TRUE",
		stagedExportArea, write.JobID, write.FileName, selectSQL, write.ResultID, tail, fileFormat, header, int64(stagedMaxFileSize)), nil
}

// stringLiteral quotes text as a Snowflake string, where a backslash also
// starts an escape.
func stringLiteral(text string) string {
	return "'" + strings.ReplaceAll(strings.ReplaceAll(text, `\`, `\\`), "'", "''") + "'"
}

func (provider *Provider) StagedFiles(ctx context.Context, jobID string) ([]model.StagedFile, error) {
	if !stagedJobID.MatchString(jobID) {
		return nil, errors.New("not an export id")
	}
	rows, err := provider.db.QueryContext(ctx, "LIST "+stagedExportArea+jobID+"/")
	if err != nil {
		return nil, fmt.Errorf("list Snowflake export files: %w", err)
	}
	defer rows.Close()
	columns, err := rows.Columns()
	if err != nil || len(columns) < 2 {
		return nil, fmt.Errorf("list Snowflake export files: unexpected columns %v %w", columns, err)
	}
	var files []model.StagedFile
	for rows.Next() {
		values, err := scanRowValues(rows, len(columns))
		if err != nil {
			return nil, err
		}
		size, err := strconv.ParseInt(fmt.Sprint(values[1]), 10, 64)
		if err != nil {
			return nil, fmt.Errorf("list Snowflake export files: size %v", values[1])
		}
		files = append(files, model.StagedFile{Name: path.Base(fmt.Sprint(values[0])), Size: size})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("list Snowflake export files: %w", err)
	}
	return files, nil
}

// OpenStagedFile copies one export file from the stage into a temporary folder
// on this machine, as the identity that wrote it, and opens it. Closing the
// file removes the copy.
func (provider *Provider) OpenStagedFile(ctx context.Context, jobID, name string) (io.ReadCloser, int64, error) {
	if !stagedJobID.MatchString(jobID) || !stagedListedName.MatchString(name) {
		return nil, 0, errors.New("not an export file")
	}
	area := filepath.Join(os.TempDir(), stagedDownloadArea)
	if err := os.MkdirAll(area, 0o700); err != nil {
		return nil, 0, fmt.Errorf("prepare the download folder: %w", err)
	}
	removeAbandonedDownloads(area, time.Now())
	folder, err := os.MkdirTemp(area, "export-")
	if err != nil {
		return nil, 0, fmt.Errorf("prepare the download folder: %w", err)
	}
	if err := provider.background().get(ctx, provider.db, stagedExportArea+jobID+"/"+name, folder); err != nil {
		os.RemoveAll(folder)
		return nil, 0, fmt.Errorf("read Snowflake export file: %w", err)
	}
	file, err := os.Open(filepath.Join(folder, name))
	if err != nil {
		os.RemoveAll(folder)
		return nil, 0, fmt.Errorf("read Snowflake export file: %w", err)
	}
	info, err := file.Stat()
	if err != nil {
		file.Close()
		os.RemoveAll(folder)
		return nil, 0, fmt.Errorf("read Snowflake export file: %w", err)
	}
	return &downloadedFile{File: file, folder: folder}, info.Size(), nil
}

// downloadedFile is a temporary copy that is removed when it is closed.
type downloadedFile struct {
	*os.File
	folder string
}

func (file *downloadedFile) Close() error {
	err := file.File.Close()
	if removeErr := os.RemoveAll(file.folder); err == nil {
		err = removeErr
	}
	return err
}

// removeAbandonedDownloads removes copies left by a process that stopped while
// passing a file on. No download takes a day.
func removeAbandonedDownloads(area string, now time.Time) {
	entries, err := os.ReadDir(area)
	if err != nil {
		return
	}
	for _, entry := range entries {
		info, err := entry.Info()
		if err == nil && entry.IsDir() && strings.HasPrefix(entry.Name(), "export-") && now.Sub(info.ModTime()) > 24*time.Hour {
			os.RemoveAll(filepath.Join(area, entry.Name()))
		}
	}
}

func (provider *Provider) RemoveStagedFiles(ctx context.Context, jobID string) error {
	if !stagedJobID.MatchString(jobID) {
		return errors.New("not an export id")
	}
	if _, err := provider.db.ExecContext(ctx, "REMOVE "+stagedExportArea+jobID+"/"); err != nil {
		return fmt.Errorf("remove Snowflake export files: %w", err)
	}
	return nil
}

func (provider *Provider) CancelQuery(ctx context.Context, queryID string) error {
	if !stagedQueryID.MatchString(queryID) {
		return errors.New("not a Snowflake query id")
	}
	var answer string
	if err := provider.db.QueryRowContext(ctx, "SELECT SYSTEM$CANCEL_QUERY(?)", queryID).Scan(&answer); err != nil {
		return fmt.Errorf("cancel Snowflake export: %w", err)
	}
	return nil
}
