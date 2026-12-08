package snowflake

import (
	"context"
	"database/sql/driver"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/fakesql"
	"github.com/willyg42/gridline/internal/model"
)

const workbookTable = "GRIDLINE_APP.APP.WORKBOOKS"

var tableChecks = []fakesql.Response{
	{Match: "SELECT WORKBOOK_ID FROM " + workbookTable + " LIMIT 0", Columns: []string{"WORKBOOK_ID"}},
	{Match: "SELECT VERSION_ID FROM " + workbookTable + "_VERSIONS LIMIT 0", Columns: []string{"VERSION_ID"}},
}

func openFakeWorkbooks(t *testing.T, responses ...fakesql.Response) (*WorkbookRepository, *fakesql.Database) {
	t.Helper()
	db, fake := fakesql.New(t, append(append([]fakesql.Response(nil), tableChecks...), responses...)...)
	repository, err := newWorkbookRepository(db, workbookTable)
	if err != nil {
		t.Fatal(err)
	}
	return repository, fake
}

// queries lists the statements run after the table checks, shortened to their
// first words.
func queries(fake *fakesql.Database) []string {
	var list []string
	for _, call := range fake.Calls[len(tableChecks):] {
		words := strings.Fields(call.Query)
		list = append(list, strings.Join(words[:min(len(words), 3)], " "))
	}
	return list
}

func TestTheHistoryTableSitsBesideTheWorkbookTable(t *testing.T) {
	if got := siblingTable("DB.APP.WORKBOOKS", "_VERSIONS"); got != "DB.APP.WORKBOOKS_VERSIONS" {
		t.Fatal(got)
	}
	if got := siblingTable(`DB.APP."Workbooks"`, "_VERSIONS"); got != `DB.APP."Workbooks_VERSIONS"` {
		t.Fatal(got)
	}
}

func TestCreatingAWorkbookStoresItAndItsFirstVersionTogether(t *testing.T) {
	repository, fake := openFakeWorkbooks(t,
		fakesql.Response{Match: "INSERT INTO " + workbookTable + " (", Affected: 1},
		fakesql.Response{Match: "INSERT INTO " + workbookTable + "_VERSIONS", Affected: 1},
	)
	at := time.Date(2026, 12, 8, 4, 0, 0, 0, time.FixedZone("CST", -6*3600))
	workbook := model.Workbook{ID: "w1", Owner: "ANA", Name: "Plan", Revision: 1, Content: "{}", CreatedAt: at, UpdatedAt: at, UpdatedBy: "ANA", VersionedAt: at}
	if err := repository.Create(context.Background(), workbook, model.WorkbookVersion{WorkbookID: "w1", ID: "v1", Revision: 1, SavedAt: at, Kind: "save"}, 500); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(queries(fake), " | "); got != "BEGIN | INSERT INTO "+workbookTable+" | INSERT INTO "+workbookTable+"_VERSIONS | COMMIT" {
		t.Fatalf("statements = %s", got)
	}
	insert := fake.Calls[len(tableChecks)+1]
	if !strings.Contains(insert.Query, "WHERE (SELECT COUNT(*) FROM "+workbookTable+" WHERE OWNER = ?) < ?") {
		t.Fatalf("the per-person limit is part of the insert: %s", insert.Query)
	}
	args := insert.ArgValues()
	if args[1] != "ANA" || args[9] != "ANA" || args[10] != int64(500) {
		t.Fatalf("args = %v", args)
	}
	if created := args[5].(time.Time); created.Location() != time.UTC || !created.Equal(at) {
		t.Fatalf("times are stored as UTC: %v", created)
	}
}

func TestCreatingBeyondTheLimitStoresNothing(t *testing.T) {
	repository, fake := openFakeWorkbooks(t, fakesql.Response{Match: "INSERT INTO " + workbookTable + " (", Affected: 0})
	err := repository.Create(context.Background(), model.Workbook{ID: "w1", Owner: "ANA"}, model.WorkbookVersion{}, 500)
	if !errors.Is(err, model.ErrWorkbookCapacity) {
		t.Fatalf("err = %v", err)
	}
	if got := strings.Join(queries(fake), " | "); got != "BEGIN | INSERT INTO "+workbookTable+" | ROLLBACK" {
		t.Fatalf("statements = %s", got)
	}
}

func TestASaveChangesOnlyTheRevisionItStartedFrom(t *testing.T) {
	repository, fake := openFakeWorkbooks(t,
		fakesql.Response{Match: "UPDATE " + workbookTable + " SET CONTENT", Affected: 1},
		fakesql.Response{Match: "INSERT INTO " + workbookTable + "_VERSIONS", Affected: 1},
		fakesql.Response{Match: "DELETE FROM " + workbookTable + "_VERSIONS", Affected: 0},
	)
	at := time.Date(2026, 12, 8, 16, 0, 0, 0, time.UTC)
	save := model.WorkbookSave{ID: "w1", Owner: "ANA", BaseRevision: 7, Content: "{}", At: at, By: "ANA",
		Version: &model.WorkbookVersion{WorkbookID: "w1", ID: "v8", Revision: 8, SavedAt: at, SavedBy: "ANA", Kind: "save", Content: "{}"}}
	revision, found, err := repository.Save(context.Background(), save, 100)
	if err != nil || !found || revision != 8 {
		t.Fatalf("revision = %d, found = %v, err = %v", revision, found, err)
	}
	update := fake.Calls[len(tableChecks)+1]
	if !strings.Contains(update.Query, "WHERE WORKBOOK_ID = ? AND OWNER = ? AND REVISION = ? AND DELETED_AT IS NULL") {
		t.Fatalf("update = %s", update.Query)
	}
	if args := update.ArgValues(); args[4] != true || args[6] != "w1" || args[7] != "ANA" || args[8] != int64(7) {
		t.Fatalf("args = %v", args)
	}
	prune := fake.Calls[len(tableChecks)+3]
	if !strings.Contains(prune.Query, "LIMIT 100)") {
		t.Fatalf("history is pruned to the newest 100: %s", prune.Query)
	}
	if got := queries(fake); got[len(got)-1] != "COMMIT" {
		t.Fatalf("statements = %v", got)
	}
}

func TestAnAutosaveWithoutAVersionWritesOnlyTheWorkbook(t *testing.T) {
	repository, fake := openFakeWorkbooks(t, fakesql.Response{Match: "UPDATE " + workbookTable, Affected: 1})
	save := model.WorkbookSave{ID: "w1", Owner: "ANA", BaseRevision: 2, Content: "{}", At: time.Now(), By: "ANA"}
	if _, _, err := repository.Save(context.Background(), save, 100); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(queries(fake), " | "); got != "BEGIN | UPDATE "+workbookTable+" SET | COMMIT" {
		t.Fatalf("statements = %s", got)
	}
}

func TestAStaleSaveIsAConflictAndAMissingWorkbookIsNotFound(t *testing.T) {
	repository, fake := openFakeWorkbooks(t,
		fakesql.Response{Match: "UPDATE " + workbookTable, Affected: 0},
		fakesql.Response{Match: "SELECT REVISION", Columns: []string{"REVISION"}, Rows: [][]driver.Value{{int64(9)}}, Times: 1},
		fakesql.Response{Match: "SELECT REVISION", Columns: []string{"REVISION"}},
	)
	save := model.WorkbookSave{ID: "w1", Owner: "ANA", BaseRevision: 7, Content: "{}", At: time.Now(), By: "ANA",
		Version: &model.WorkbookVersion{ID: "v8"}}
	if _, found, err := repository.Save(context.Background(), save, 100); !errors.Is(err, model.ErrWorkbookConflict) || !found {
		t.Fatalf("stale save: found = %v, err = %v", found, err)
	}
	if got := queries(fake); got[len(got)-1] != "ROLLBACK" {
		t.Fatalf("a conflict rolls back: %v", got)
	}
	if _, found, err := repository.Save(context.Background(), save, 100); err != nil || found {
		t.Fatalf("missing workbook: found = %v, err = %v", found, err)
	}
	for _, query := range queries(fake) {
		if strings.HasPrefix(query, "INSERT") {
			t.Fatal("no version is recorded for a save that did not happen")
		}
	}
}

func TestAWorkbookIsReadWithUTCTimes(t *testing.T) {
	wall := time.Date(2026, 12, 8, 16, 0, 0, 0, time.FixedZone("local", 3600))
	repository, _ := openFakeWorkbooks(t, fakesql.Response{Match: "SELECT WORKBOOK_ID, OWNER",
		Columns: []string{"WORKBOOK_ID", "OWNER", "NAME", "REVISION", "CREATED_AT", "UPDATED_AT", "UPDATED_BY", "VERSIONED_AT", "DELETED_AT", "CONTENT"},
		Rows:    [][]driver.Value{{"w1", "ANA", "Plan", int64(3), wall, wall, "ANA", wall, wall, `{"format":"gridline-workbook"}`}}})
	workbook, found, err := repository.Get(context.Background(), "w1")
	if err != nil || !found {
		t.Fatalf("found = %v, err = %v", found, err)
	}
	want := time.Date(2026, 12, 8, 16, 0, 0, 0, time.UTC)
	if !workbook.UpdatedAt.Equal(want) || workbook.DeletedAt == nil || !workbook.DeletedAt.Equal(want) || workbook.Revision != 3 || workbook.Content == "" {
		t.Fatalf("workbook = %+v", workbook)
	}
}

func TestEmptyingTheTrashDeletesHistoryFirst(t *testing.T) {
	repository, fake := openFakeWorkbooks(t,
		fakesql.Response{Match: "DELETE FROM " + workbookTable + "_VERSIONS", Affected: 4},
		fakesql.Response{Match: "DELETE FROM " + workbookTable + " WHERE DELETED_AT", Affected: 2},
	)
	removed, err := repository.DeleteTrashed(context.Background(), time.Now())
	if err != nil || removed != 2 {
		t.Fatalf("removed = %d, err = %v", removed, err)
	}
	if got := strings.Join(queries(fake), " | "); got != "BEGIN | DELETE FROM "+workbookTable+"_VERSIONS | DELETE FROM "+workbookTable+" | COMMIT" {
		t.Fatalf("statements = %s", got)
	}
}
