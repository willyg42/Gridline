package snowflake

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"io"
	"os"
	"path"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

// fakeBackground records submitted statements instead of running them.
type fakeBackground struct {
	queries []string
	args    [][]any
	states  map[string]model.StagedQueryState
	gets    []string
	folders []string
	getErr  error
}

func (fake *fakeBackground) submit(_ context.Context, _ *sql.DB, query string, args ...any) (string, error) {
	fake.queries = append(fake.queries, query)
	fake.args = append(fake.args, args)
	return "01b2c3d4-0000-1111-0000-00000000000" + string(rune('0'+len(fake.queries))), nil
}

func (fake *fakeBackground) state(_ context.Context, _ *sql.DB, queryID string) (model.StagedQueryState, error) {
	return fake.states[queryID], nil
}

func (fake *fakeBackground) get(_ context.Context, _ *sql.DB, stagePath, folder string) error {
	fake.gets = append(fake.gets, stagePath)
	fake.folders = append(fake.folders, folder)
	if fake.getErr != nil {
		return fake.getErr
	}
	return os.WriteFile(filepath.Join(folder, path.Base(stagePath)), []byte("a,b\n1,2\n"), 0o600)
}

func TestOpenStagedFileReadsATemporaryCopyAndRemovesIt(t *testing.T) {
	provider := seekTestProvider()
	background := &fakeBackground{}
	provider.queries = background
	job := strings.Repeat("a", 32)
	file, size, err := provider.OpenStagedFile(context.Background(), job, "orders.csv")
	if err != nil {
		t.Fatal(err)
	}
	content, err := io.ReadAll(file)
	if err != nil || string(content) != "a,b\n1,2\n" || size != 8 {
		t.Fatalf("content = %q size = %d err = %v", content, size, err)
	}
	if background.gets[0] != "@~/gridline-exports/"+job+"/orders.csv" {
		t.Fatalf("get = %s", background.gets[0])
	}
	if err := file.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(background.folders[0]); !os.IsNotExist(err) {
		t.Fatalf("the copy must be removed: %v", err)
	}
}

func TestOpenStagedFileRemovesTheFolderWhenTheCopyFails(t *testing.T) {
	provider := seekTestProvider()
	background := &fakeBackground{getErr: errors.New("access denied")}
	provider.queries = background
	if _, _, err := provider.OpenStagedFile(context.Background(), strings.Repeat("a", 32), "orders.csv"); err == nil {
		t.Fatal("expected an error")
	}
	if _, err := os.Stat(background.folders[0]); !os.IsNotExist(err) {
		t.Fatalf("the folder must be removed: %v", err)
	}
}

func TestOpenStagedFileRefusesNamesItDidNotList(t *testing.T) {
	provider := seekTestProvider()
	background := &fakeBackground{}
	provider.queries = background
	for _, name := range []string{"../secret.csv", "a/b.csv", ".hidden", "a'b.csv", ""} {
		if _, _, err := provider.OpenStagedFile(context.Background(), strings.Repeat("a", 32), name); err == nil {
			t.Fatalf("%q was accepted", name)
		}
	}
	if _, _, err := provider.OpenStagedFile(context.Background(), "not-a-job", "orders.csv"); err == nil {
		t.Fatal("a bad job id was accepted")
	}
	if len(background.gets) != 0 {
		t.Fatalf("nothing may be read: %v", background.gets)
	}
}

func TestAbandonedDownloadsAreRemovedAfterADay(t *testing.T) {
	area := t.TempDir()
	old, fresh, other := filepath.Join(area, "export-old"), filepath.Join(area, "export-new"), filepath.Join(area, "keep")
	for _, folder := range []string{old, fresh, other} {
		if err := os.Mkdir(folder, 0o700); err != nil {
			t.Fatal(err)
		}
	}
	now := time.Now()
	for _, folder := range []string{old, other} {
		if err := os.Chtimes(folder, now.Add(-25*time.Hour), now.Add(-25*time.Hour)); err != nil {
			t.Fatal(err)
		}
	}
	removeAbandonedDownloads(area, now)
	for folder, kept := range map[string]bool{old: false, fresh: true, other: true} {
		if _, err := os.Stat(folder); (err == nil) != kept {
			t.Fatalf("%s kept = %v, want %v", folder, err == nil, kept)
		}
	}
}

func TestStartStagedExportNumbersRowsInTheExportOrder(t *testing.T) {
	provider := seekTestProvider()
	background := &fakeBackground{}
	provider.queries = background
	_, err := provider.StartStagedExport(context.Background(), model.QuerySpec{
		Columns: []string{"Region", "NetSales"}, Search: "we",
		Filters: []model.Filter{{Column: "NetSales", Operator: "greater_than", Value: "10"}},
	}, 5000, false)
	if err != nil {
		t.Fatal(err)
	}
	query, args := background.queries[0], background.args[0]
	for _, expected := range []string{
		`ROW_NUMBER() OVER (ORDER BY "OrderId" ASC NULLS LAST) AS "GRIDLINE_ROW_NUMBER"`,
		`ORDER BY "OrderId" ASC NULLS LAST`, "\nLIMIT ?",
	} {
		if !strings.Contains(query, expected) {
			t.Fatalf("missing %q in\n%s", expected, query)
		}
	}
	if strings.Contains(query, "OFFSET") {
		t.Fatalf("a staged export reads from the start:\n%s", query)
	}
	if strings.Count(query, "?") != len(args) || args[len(args)-1] != int64(5001) {
		t.Fatalf("one row more than the limit, every value bound: %d placeholders, args %#v", strings.Count(query, "?"), args)
	}
}

func TestStagedExportWithoutAnOrderHasNoRowNumber(t *testing.T) {
	provider := seekTestProvider()
	provider.cursorColumns = nil
	background := &fakeBackground{}
	provider.queries = background
	if _, err := provider.StartStagedExport(context.Background(), model.QuerySpec{Columns: []string{"Region"}}, 10, false); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(background.queries[0], "ROW_NUMBER") {
		t.Fatalf("unordered rows need no numbers:\n%s", background.queries[0])
	}
	plan, _ := provider.stagedPlan(context.Background(), model.QuerySpec{Columns: []string{"Region"}}, 10)
	statement, err := stagedCopy(plan, model.StagedWrite{JobID: strings.Repeat("a", 32), ResultID: "01b2-c3", Format: "parquet", FileName: "orders.parquet", RowLimit: 10})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(statement, "TABLE(RESULT_SCAN('01b2-c3')) LIMIT 10)") || !strings.Contains(statement, "TYPE = PARQUET") {
		t.Fatalf("copy = %s", statement)
	}
}

func TestStagedCopyWritesCSVWithHeadersOrderAndFormulaGuard(t *testing.T) {
	provider := seekTestProvider()
	job := strings.Repeat("0f", 16)
	write := model.StagedWrite{JobID: job, ResultID: "01b2c3d4-0000-1111", Format: "csv", FileName: "orders.csv", RowLimit: 100,
		Spec: model.QuerySpec{Columns: []string{"Region", "NetSales"}}}
	plan, err := provider.stagedPlan(context.Background(), write.Spec, write.RowLimit)
	if err != nil {
		t.Fatal(err)
	}
	statement, err := stagedCopy(plan, write)
	if err != nil {
		t.Fatal(err)
	}
	for _, expected := range []string{
		"COPY INTO @~/gridline-exports/" + job + "/orders.csv\n",
		`IFF(LEFT($1, 1) IN ('=', '+', '-', '@', CHR(9), CHR(13)), '''' || $1, $1) AS "Region"`,
		`$2 AS "NetSales"`,
		// The order is by OrderId, which is not selected; the row number follows the exported columns.
		`FROM TABLE(RESULT_SCAN('01b2c3d4-0000-1111')) WHERE $3 <= 100 ORDER BY $3)`,
		`FIELD_OPTIONALLY_ENCLOSED_BY = '"'`, "HEADER = TRUE SINGLE = TRUE MAX_FILE_SIZE = 5368709120 OVERWRITE = TRUE",
	} {
		if !strings.Contains(statement, expected) {
			t.Fatalf("missing %q in\n%s", expected, statement)
		}
	}
	if strings.Contains(statement, "$3 AS") || strings.Contains(statement, "?") {
		t.Fatalf("only exported columns, and no bind parameters:\n%s", statement)
	}
	if strings.Contains(statement, "IFF(LEFT($2") {
		t.Fatal("a number column must not be changed: a negative number has to stay a number")
	}
}

func TestStagedCopyWritesJSONLinesAsOneObjectPerRow(t *testing.T) {
	provider := seekTestProvider()
	write := model.StagedWrite{JobID: strings.Repeat("a", 32), ResultID: "01b2", Format: "jsonl", FileName: "orders.jsonl", RowLimit: 5,
		Spec: model.QuerySpec{Columns: []string{"Region"}}}
	plan, _ := provider.stagedPlan(context.Background(), write.Spec, write.RowLimit)
	statement, err := stagedCopy(plan, write)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(statement, `SELECT OBJECT_CONSTRUCT_KEEP_NULL('Region', $1) FROM`) || strings.Contains(statement, "HEADER") {
		t.Fatalf("copy = %s", statement)
	}
	if got := stringLiteral(`it's a \ path`); got != `'it''s a \\ path'` {
		t.Fatalf("literal = %s", got)
	}
}

func TestWriteStagedExportRefusesAnythingItDidNotGenerate(t *testing.T) {
	provider := seekTestProvider()
	provider.queries = &fakeBackground{}
	good := model.StagedWrite{JobID: strings.Repeat("a", 32), ResultID: "01b2c3d4-0000-1111-0000-000000000001", Format: "csv", FileName: "orders.csv", RowLimit: 5}
	for name, change := range map[string]func(*model.StagedWrite){
		"job":    func(w *model.StagedWrite) { w.JobID = "../other" },
		"query":  func(w *model.StagedWrite) { w.ResultID = "x'); DROP TABLE T; --" },
		"file":   func(w *model.StagedWrite) { w.FileName = "a b.csv" },
		"format": func(w *model.StagedWrite) { w.Format = "xlsx"; w.FileName = "orders.xlsx" },
	} {
		write := good
		change(&write)
		if _, err := provider.WriteStagedExport(context.Background(), write); err == nil {
			t.Fatalf("%s: a bad value must be refused", name)
		}
	}
	if _, err := provider.WriteStagedExport(context.Background(), good); err != nil {
		t.Fatal(err)
	}
	if err := provider.RemoveStagedFiles(context.Background(), "a/../b"); err == nil {
		t.Fatal("a bad job id must not reach REMOVE")
	}
	if err := provider.CancelQuery(context.Background(), "1; DROP"); err == nil {
		t.Fatal("a bad query id must not reach the cancel call")
	}
}

func TestStagedFilesRemoveAndCancel(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "LIST @~/gridline-exports/", Columns: []string{"name", "size", "md5", "last_modified"},
			Rows: [][]driver.Value{{"gridline-exports/" + strings.Repeat("a", 32) + "/orders.csv", int64(2048), "x", "y"}}},
		fakesql.Response{Match: "REMOVE @~/gridline-exports/"},
		fakesql.Response{Match: "SYSTEM$CANCEL_QUERY", Columns: []string{"A"}, Rows: [][]driver.Value{{"cancelled"}}},
	)
	provider := seekTestProvider()
	provider.db = db
	job := strings.Repeat("a", 32)
	files, err := provider.StagedFiles(context.Background(), job)
	if err != nil || len(files) != 1 || files[0] != (model.StagedFile{Name: "orders.csv", Size: 2048}) {
		t.Fatalf("files = %#v err = %v", files, err)
	}
	if err := provider.RemoveStagedFiles(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	if fake.LastCall().Query != "REMOVE @~/gridline-exports/"+job+"/" {
		t.Fatalf("remove = %s", fake.LastCall().Query)
	}
	if err := provider.CancelQuery(context.Background(), "01b2c3d4-0000-1111-0000-000000000001"); err != nil {
		t.Fatal(err)
	}
	if got := fake.LastCall().ArgValues(); len(got) != 1 || got[0] != "01b2c3d4-0000-1111-0000-000000000001" {
		t.Fatalf("the query id is bound: %#v", got)
	}
}

func TestStagedQueryStateRefusesABadQueryID(t *testing.T) {
	provider := seekTestProvider()
	provider.queries = &fakeBackground{states: map[string]model.StagedQueryState{"01b2c3d4-0000-1111-0000-000000000001": {Done: true, Rows: 7}}}
	if _, err := provider.StagedQueryState(context.Background(), "not an id"); err == nil {
		t.Fatal("a bad query id must be refused")
	}
	state, err := provider.StagedQueryState(context.Background(), "01b2c3d4-0000-1111-0000-000000000001")
	if err != nil || !state.Done || state.Rows != 7 {
		t.Fatalf("state = %+v err = %v", state, err)
	}
}

const jobTable = `GRIDLINE_APP.APP.EXPORT_TICKETS_JOBS`

func TestStagedRepositoryEnforcesLimitsInOneStatement(t *testing.T) {
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"JOB_ID"}},
		fakesql.Response{Match: "INSERT INTO", Affected: 1, Times: 1},
		fakesql.Response{Match: "INSERT INTO", Affected: 0},
	)
	repository, err := newStagedExportRepository(db, jobTable)
	if err != nil {
		t.Fatal(err)
	}
	job := model.StagedExport{ID: strings.Repeat("a", 32), Owner: "ANA", Phase: model.StagedQuerying, CreatedAt: time.Now(), ExpiresAt: time.Now().Add(time.Hour)}
	limits := model.StagedLimits{Running: 2, Kept: 10}
	if err := repository.Create(context.Background(), job, limits); err != nil {
		t.Fatal(err)
	}
	insert := fake.LastCall()
	if !strings.Contains(insert.Query, "WHERE OWNER = ? AND PHASE IN (?, ?, ?)) < ?") {
		t.Fatalf("insert = %s", insert.Query)
	}
	args := insert.ArgValues()
	if args[len(args)-1] != int64(2) || args[7] != int64(10) {
		t.Fatalf("limits are bound: %#v", args)
	}
	if err := repository.Create(context.Background(), job, limits); !errors.Is(err, model.ErrStagedExportCapacity) {
		t.Fatalf("a full owner gets the capacity error, got %v", err)
	}
}

func TestStagedRepositoryAdvancesOnlyFromTheExpectedPhase(t *testing.T) {
	created := time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	db, fake := fakesql.New(t,
		fakesql.Response{Match: "LIMIT 0", Columns: []string{"JOB_ID"}},
		fakesql.Response{Match: "UPDATE", Affected: 0, Times: 1},
		fakesql.Response{Match: "UPDATE", Affected: 1},
		fakesql.Response{Match: "SELECT JOB_ID", Columns: []string{"JOB_ID", "OWNER", "DEFINITION", "CREATED_AT", "EXPIRES_AT"},
			Rows: [][]driver.Value{{"j1", "ANA", `{"phase":"writing","fileName":"orders.csv","resultId":"01b2"}`, created, created.Add(stagedTestDay)}}},
	)
	repository, err := newStagedExportRepository(db, jobTable)
	if err != nil {
		t.Fatal(err)
	}
	job := model.StagedExport{ID: "j1", Owner: "ANA", Phase: model.StagedWriting}
	if stored, err := repository.Advance(context.Background(), job, model.StagedQuerying); err != nil || stored {
		t.Fatalf("a job another instance moved must not be stored: %v %v", stored, err)
	}
	if stored, err := repository.Advance(context.Background(), job, model.StagedQuerying); err != nil || !stored {
		t.Fatalf("stored = %v err = %v", stored, err)
	}
	if !strings.HasSuffix(fake.LastCall().Query, "WHERE JOB_ID = ? AND OWNER = ? AND PHASE = ?") {
		t.Fatalf("update = %s", fake.LastCall().Query)
	}
	if got := fake.LastCall().ArgValues(); got[len(got)-1] != model.StagedQuerying || got[len(got)-2] != "ANA" {
		t.Fatalf("the update checks owner and phase: %#v", got)
	}
	read, found, err := repository.Get(context.Background(), "j1", "ANA")
	if err != nil || !found || read.Phase != model.StagedWriting || read.ResultID != "01b2" || !read.CreatedAt.Equal(created) || read.Owner != "ANA" {
		t.Fatalf("job = %+v found = %v err = %v", read, found, err)
	}
}

const stagedTestDay = 24 * time.Hour

func TestStagedCopyOfAPartCutsTheOrderedRowsByRange(t *testing.T) {
	provider := seekTestProvider()
	job := strings.Repeat("0f", 16)
	write := model.StagedWrite{JobID: job, ResultID: "01b2c3d4-0000-1111", Format: "csv", FileName: "orders-part-002.csv", RowLimit: 100,
		FromRow: 40, ToRow: 80, Spec: model.QuerySpec{Columns: []string{"Region", "NetSales"}}}
	plan, err := provider.stagedPlan(context.Background(), write.Spec, write.RowLimit)
	if err != nil {
		t.Fatal(err)
	}
	statement, err := stagedCopy(plan, write)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(statement, "WHERE $3 > 40 AND $3 <= 80 ORDER BY $3)") || !strings.Contains(statement, "/orders-part-002.csv\n") {
		t.Fatalf("part = %s", statement)
	}
	// A part never runs past the export's own limit.
	write.ToRow = 500
	statement, _ = stagedCopy(plan, write)
	if !strings.Contains(statement, "$3 > 40 AND $3 <= 100 ORDER BY") {
		t.Fatalf("limit = %s", statement)
	}
}

func TestStagedCopyOfAPartNeedsARowOrder(t *testing.T) {
	provider := seekTestProvider()
	provider.cursorColumns = nil
	write := model.StagedWrite{JobID: strings.Repeat("a", 32), ResultID: "01b2-c3", Format: "csv", FileName: "orders-part-001.csv", RowLimit: 10, FromRow: 0, ToRow: 5}
	plan, _ := provider.stagedPlan(context.Background(), model.QuerySpec{Columns: []string{"Region"}}, 10)
	if _, err := stagedCopy(plan, write); !errors.Is(err, model.ErrStagedNotSplittable) {
		t.Fatalf("err = %v", err)
	}
}

func TestStagedExportWithoutAnOrderCanBeNumberedForParts(t *testing.T) {
	provider := seekTestProvider()
	provider.cursorColumns = nil
	background := &fakeBackground{}
	provider.queries = background
	if _, err := provider.StartStagedExport(context.Background(), model.QuerySpec{Columns: []string{"Region"}}, 10, true); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(background.queries[0], "ROW_NUMBER() OVER (ORDER BY SEQ8())") {
		t.Fatalf("the number is added when asked for:\n%s", background.queries[0])
	}
	plan, _ := provider.stagedPlan(context.Background(), model.QuerySpec{Columns: []string{"Region"}}, 10)
	write := model.StagedWrite{JobID: strings.Repeat("a", 32), ResultID: "01b2-c3", Format: "csv", FileName: "orders-part-001.csv", RowLimit: 10, FromRow: 0, ToRow: 5, Numbered: true}
	statement, err := stagedCopy(plan, write)
	if err != nil || !strings.Contains(statement, "WHERE $2 > 0 AND $2 <= 5 ORDER BY $2)") {
		t.Fatalf("part of a numbered result: %v\n%s", err, statement)
	}
}
