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
	{Match: "SELECT PERSON FROM " + workbookTable + "_SHARES LIMIT 0", Columns: []string{"PERSON"}},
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

func TestTheTrashListsAndRestoresOnlyTheOwnersWorkbooks(t *testing.T) {
	wall := time.Date(2026, 12, 8, 16, 0, 0, 0, time.FixedZone("local", 3600))
	repository, fake := openFakeWorkbooks(t,
		fakesql.Response{Match: "DELETED_AT IS NOT NULL ORDER BY DELETED_AT DESC",
			Columns: []string{"WORKBOOK_ID", "OWNER", "NAME", "REVISION", "CREATED_AT", "UPDATED_AT", "UPDATED_BY", "VERSIONED_AT", "DELETED_AT"},
			Rows:    [][]driver.Value{{"w1", "ANA", "Plan", int64(3), wall, wall, "ANA", wall, wall}}},
		fakesql.Response{Match: "SET DELETED_AT = NULL", Affected: 1, Times: 1},
		fakesql.Response{Match: "SET DELETED_AT = NULL", Affected: 0},
	)
	trashed, err := repository.ListTrashed(context.Background(), "ANA")
	if err != nil || len(trashed) != 1 || trashed[0].DeletedAt == nil || !trashed[0].DeletedAt.Equal(time.Date(2026, 12, 8, 16, 0, 0, 0, time.UTC)) {
		t.Fatalf("trashed = %+v, err = %v", trashed, err)
	}
	list := fake.Calls[len(tableChecks)]
	if !strings.Contains(list.Query, "WHERE OWNER = ? AND DELETED_AT IS NOT NULL") || list.ArgValues()[0] != "ANA" {
		t.Fatalf("list = %s %v", list.Query, list.ArgValues())
	}
	if restored, err := repository.Untrash(context.Background(), "w1", "ANA"); err != nil || !restored {
		t.Fatalf("restored = %v, err = %v", restored, err)
	}
	untrash := fake.Calls[len(tableChecks)+1]
	if !strings.Contains(untrash.Query, "WHERE WORKBOOK_ID = ? AND OWNER = ? AND DELETED_AT IS NOT NULL") {
		t.Fatalf("untrash = %s", untrash.Query)
	}
	if restored, err := repository.Untrash(context.Background(), "w1", "BEN"); err != nil || restored {
		t.Fatalf("nothing to restore: restored = %v, err = %v", restored, err)
	}
}

func TestVersionsAreListedNewestFirstWithoutContent(t *testing.T) {
	wall := time.Date(2026, 12, 8, 16, 0, 0, 0, time.FixedZone("local", 3600))
	repository, fake := openFakeWorkbooks(t,
		fakesql.Response{Match: "SELECT VERSION_ID, REVISION, SAVED_AT, SAVED_BY, KIND FROM " + workbookTable + "_VERSIONS",
			Columns: []string{"VERSION_ID", "REVISION", "SAVED_AT", "SAVED_BY", "KIND"},
			Rows:    [][]driver.Value{{"v2", int64(2), wall, "ANA", "autosave"}, {"v1", int64(1), wall, "ANA", "save"}}},
		fakesql.Response{Match: "SELECT VERSION_ID, REVISION, SAVED_AT, SAVED_BY, KIND, CONTENT", Times: 1,
			Columns: []string{"VERSION_ID", "REVISION", "SAVED_AT", "SAVED_BY", "KIND", "CONTENT"},
			Rows:    [][]driver.Value{{"v1", int64(1), wall, "ANA", "save", "{}"}}},
		fakesql.Response{Match: "SELECT VERSION_ID, REVISION, SAVED_AT, SAVED_BY, KIND, CONTENT",
			Columns: []string{"VERSION_ID", "REVISION", "SAVED_AT", "SAVED_BY", "KIND", "CONTENT"}},
	)
	versions, err := repository.ListVersions(context.Background(), "w1")
	if err != nil || len(versions) != 2 || versions[0].ID != "v2" || versions[1].Kind != "save" || versions[0].SavedAt.Location() != time.UTC || versions[0].WorkbookID != "w1" {
		t.Fatalf("versions = %+v, err = %v", versions, err)
	}
	if list := fake.Calls[len(tableChecks)].Query; !strings.Contains(list, "ORDER BY SAVED_AT DESC, REVISION DESC") || strings.Contains(list, "CONTENT") {
		t.Fatalf("list = %s", list)
	}
	version, found, err := repository.GetVersion(context.Background(), "w1", "v1")
	if err != nil || !found || version.Content != "{}" || version.Revision != 1 {
		t.Fatalf("version = %+v, found = %v, err = %v", version, found, err)
	}
	if args := fake.Calls[len(tableChecks)+1].ArgValues(); args[0] != "w1" || args[1] != "v1" {
		t.Fatalf("the version is read within its workbook: %v", args)
	}
	if _, found, err := repository.GetVersion(context.Background(), "w1", "v9"); err != nil || found {
		t.Fatalf("missing version: found = %v, err = %v", found, err)
	}
}

func TestEmptyingTheTrashDeletesHistoryFirst(t *testing.T) {
	repository, fake := openFakeWorkbooks(t,
		fakesql.Response{Match: "DELETE FROM " + workbookTable + "_VERSIONS", Affected: 4},
		fakesql.Response{Match: "DELETE FROM " + workbookTable + "_SHARES", Affected: 1},
		fakesql.Response{Match: "DELETE FROM " + workbookTable + " WHERE DELETED_AT", Affected: 2},
	)
	removed, err := repository.DeleteTrashed(context.Background(), time.Now())
	if err != nil || removed != 2 {
		t.Fatalf("removed = %d, err = %v", removed, err)
	}
	if got := strings.Join(queries(fake), " | "); got != "BEGIN | DELETE FROM "+workbookTable+"_VERSIONS | DELETE FROM "+workbookTable+"_SHARES | DELETE FROM "+workbookTable+" | COMMIT" {
		t.Fatalf("statements = %s", got)
	}
}

func TestSharingReplacesThePeopleInOneTransaction(t *testing.T) {
	repository, fake := openFakeWorkbooks(t,
		fakesql.Response{Match: "SELECT 1 FROM " + workbookTable + " WHERE", Columns: []string{"1"}, Rows: [][]driver.Value{{int64(1)}}, Times: 1},
		fakesql.Response{Match: "SELECT 1 FROM " + workbookTable + " WHERE", Columns: []string{"1"}},
		fakesql.Response{Match: "DELETE FROM " + workbookTable + "_SHARES", Affected: 1},
		fakesql.Response{Match: "INSERT INTO " + workbookTable + "_SHARES", Affected: 2},
	)
	at := time.Date(2026, 12, 8, 16, 0, 0, 0, time.UTC)
	changed, err := repository.SetShares(context.Background(), "w1", "ANA", []string{"BEN", "dee"}, at)
	if err != nil || !changed {
		t.Fatalf("changed = %v, err = %v", changed, err)
	}
	if got := strings.Join(queries(fake), " | "); got != "BEGIN | SELECT 1 FROM | DELETE FROM "+workbookTable+"_SHARES | INSERT INTO "+workbookTable+"_SHARES | COMMIT" {
		t.Fatalf("statements = %s", got)
	}
	check := fake.Calls[len(tableChecks)+1]
	if !strings.Contains(check.Query, "OWNER = ? AND DELETED_AT IS NULL") {
		t.Fatalf("only the owner's live workbook can be shared: %s", check.Query)
	}
	insert := fake.LastCall()
	if insert.Query == "COMMIT" {
		insert = fake.Calls[len(fake.Calls)-2]
	}
	if args := insert.ArgValues(); len(args) != 6 || args[1] != "BEN" || args[4] != "dee" {
		t.Fatalf("insert args = %v", args)
	}
	// Someone else's workbook: nothing is deleted or inserted.
	before := len(fake.Calls)
	changed, err = repository.SetShares(context.Background(), "w1", "BEN", []string{"EVE"}, at)
	if err != nil || changed {
		t.Fatalf("not the owner: changed = %v, err = %v", changed, err)
	}
	var after []string
	for _, call := range fake.Calls[before:] {
		after = append(after, strings.Fields(call.Query)[0])
	}
	if got := strings.Join(after, " "); got != "BEGIN SELECT ROLLBACK" {
		t.Fatalf("statements = %s", got)
	}
}

func TestShareNamesMatchWithoutRegardToCase(t *testing.T) {
	repository, fake := openFakeWorkbooks(t,
		fakesql.Response{Match: "_SHARES WHERE WORKBOOK_ID = ? AND UPPER(PERSON) = UPPER(?)", Columns: []string{"1"}, Rows: [][]driver.Value{{int64(1)}}},
		fakesql.Response{Match: "WHERE UPPER(PERSON) = UPPER(?)", Columns: []string{"WORKBOOK_ID"}},
	)
	if shared, err := repository.SharedWith(context.Background(), "w1", "ben"); err != nil || !shared {
		t.Fatalf("shared = %v, err = %v", shared, err)
	}
	if _, err := repository.ListShared(context.Background(), "ben"); err != nil {
		t.Fatal(err)
	}
	if query := fake.LastCall().Query; !strings.Contains(query, "DELETED_AT IS NULL") {
		t.Fatalf("trashed workbooks are not listed: %s", query)
	}
}
