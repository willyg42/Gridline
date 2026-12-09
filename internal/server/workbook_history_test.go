package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

func namedSheetBody(revision int64, kind, sheet string) string {
	content := strings.Replace(sampleWorkbook, "Sheet 1", sheet, 1)
	return fmt.Sprintf(`{"baseRevision":%d,"kind":%q,"content":%s}`, revision, kind, content)
}

func versionsOf(t *testing.T, handler http.Handler, person, id string) []workbookVersionResponse {
	t.Helper()
	got := do(handler, person, http.MethodGet, "/api/v1/workbooks/"+id+"/versions", "")
	if got.Code != http.StatusOK {
		t.Fatalf("versions: %d %s", got.Code, got.Body.String())
	}
	if strings.Contains(got.Body.String(), "content") {
		t.Fatalf("the version list holds no content: %s", got.Body.String())
	}
	var response struct {
		Versions []workbookVersionResponse `json:"versions"`
	}
	if err := json.Unmarshal(got.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	return response.Versions
}

func TestRestoringAVersionSavesItAsANewRevision(t *testing.T) {
	a, b, _, clock := workbookInstances(t)
	created := createWorkbook(t, a, "ana", "Plan")
	path := "/api/v1/workbooks/" + created.ID
	*clock = clock.Add(time.Minute)
	if got := do(a, "ana", http.MethodPut, path, namedSheetBody(1, "save", "Changed")); got.Code != http.StatusOK {
		t.Fatalf("save: %d %s", got.Code, got.Body.String())
	}
	versions := versionsOf(t, b, "ana", created.ID)
	if len(versions) != 2 || versions[0].Revision != 2 || versions[1].Revision != 1 || versions[1].Kind != "save" || versions[0].SavedAt != "2026-12-08T10:01:00Z" {
		t.Fatalf("versions are newest first: %+v", versions)
	}
	first := versions[1].ID
	opened := do(b, "ana", http.MethodGet, path+"/versions/"+first, "")
	if opened.Code != http.StatusOK || !strings.Contains(opened.Body.String(), "Sheet 1") {
		t.Fatalf("open version: %d %s", opened.Code, opened.Body.String())
	}

	*clock = clock.Add(time.Minute)
	restored := do(b, "ana", http.MethodPost, path+"/versions/"+first+"/restore", `{"baseRevision":2}`)
	if restored.Code != http.StatusOK || !strings.Contains(restored.Body.String(), `"revision":3`) || !strings.Contains(restored.Body.String(), "Sheet 1") {
		t.Fatalf("restore: %d %s", restored.Code, restored.Body.String())
	}
	if current := do(a, "ana", http.MethodGet, path, ""); !strings.Contains(current.Body.String(), "Sheet 1") || strings.Contains(current.Body.String(), "Changed") {
		t.Fatalf("the restored content is current: %s", current.Body.String())
	}
	versions = versionsOf(t, a, "ana", created.ID)
	if len(versions) != 3 || versions[0].Kind != "restore" || versions[0].Revision != 3 {
		t.Fatalf("a restore is recorded, so it can be undone: %+v", versions)
	}
	if stale := do(a, "ana", http.MethodPost, path+"/versions/"+first+"/restore", `{"baseRevision":2}`); stale.Code != http.StatusConflict {
		t.Fatalf("a restore from an old revision conflicts: %d %s", stale.Code, stale.Body.String())
	}
}

func TestRestoringKeepsAnAutosaveThatWasNotInTheHistory(t *testing.T) {
	a, _, _, clock := workbookInstances(t)
	created := createWorkbook(t, a, "ana", "Plan")
	path := "/api/v1/workbooks/" + created.ID
	*clock = clock.Add(time.Minute)
	// Within ten minutes of the last version, an autosave is not recorded.
	if got := do(a, "ana", http.MethodPut, path, namedSheetBody(1, "autosave", "Latest edits")); got.Code != http.StatusOK {
		t.Fatalf("autosave: %d %s", got.Code, got.Body.String())
	}
	first := versionsOf(t, a, "ana", created.ID)
	if len(first) != 1 {
		t.Fatalf("versions = %+v", first)
	}
	*clock = clock.Add(time.Minute)
	restored := do(a, "ana", http.MethodPost, path+"/versions/"+first[0].ID+"/restore", `{"baseRevision":2}`)
	if restored.Code != http.StatusOK || !strings.Contains(restored.Body.String(), `"revision":4`) {
		t.Fatalf("restore: %d %s", restored.Code, restored.Body.String())
	}
	versions := versionsOf(t, a, "ana", created.ID)
	if len(versions) != 3 || versions[0].Kind != "restore" || versions[1].Kind != "autosave" || versions[1].Revision != 3 || versions[1].SavedAt != "2026-12-08T10:01:00Z" {
		t.Fatalf("the autosave is kept before the restore: %+v", versions)
	}
	kept := do(a, "ana", http.MethodGet, path+"/versions/"+versions[1].ID, "")
	if !strings.Contains(kept.Body.String(), "Latest edits") {
		t.Fatalf("kept version = %s", kept.Body.String())
	}
}

func TestViewersSeeHistoryButCannotRestore(t *testing.T) {
	a, b, _, _ := workbookInstances(t)
	created := createWorkbook(t, a, "ana", "Shared")
	path := "/api/v1/workbooks/" + created.ID
	if got := do(a, "ana", http.MethodPut, path+"/shares", `{"people":["BEN"]}`); got.Code != http.StatusOK {
		t.Fatalf("share: %d %s", got.Code, got.Body.String())
	}
	versions := versionsOf(t, b, "ben", created.ID)
	if len(versions) != 1 {
		t.Fatalf("versions = %+v", versions)
	}
	if got := do(b, "ben", http.MethodGet, path+"/versions/"+versions[0].ID, ""); got.Code != http.StatusOK {
		t.Fatalf("a viewer opens a version: %d %s", got.Code, got.Body.String())
	}
	if got := do(b, "ben", http.MethodPost, path+"/versions/"+versions[0].ID+"/restore", `{"baseRevision":1}`); got.Code != http.StatusForbidden {
		t.Fatalf("a viewer cannot restore: %d %s", got.Code, got.Body.String())
	}
	for _, url := range []string{path + "/versions", path + "/versions/" + versions[0].ID} {
		if got := do(b, "cal", http.MethodGet, url, ""); got.Code != http.StatusNotFound {
			t.Fatalf("someone else sees %s: %d %s", url, got.Code, got.Body.String())
		}
	}
	if got := do(b, "cal", http.MethodPost, path+"/versions/"+versions[0].ID+"/restore", `{"baseRevision":1}`); got.Code != http.StatusNotFound {
		t.Fatalf("someone else restores: %d %s", got.Code, got.Body.String())
	}
}

func TestAVersionOfAnotherWorkbookIsNotFound(t *testing.T) {
	a, _, _, _ := workbookInstances(t)
	mine := createWorkbook(t, a, "ana", "Mine")
	other := createWorkbook(t, a, "dee", "Dee's")
	foreign := versionsOf(t, a, "dee", other.ID)[0].ID
	for _, versionID := range []string{foreign, "not-an-id", strings.Repeat("cd", 16)} {
		if got := do(a, "ana", http.MethodGet, "/api/v1/workbooks/"+mine.ID+"/versions/"+versionID, ""); got.Code != http.StatusNotFound {
			t.Fatalf("version %s: %d %s", versionID, got.Code, got.Body.String())
		}
		if got := do(a, "ana", http.MethodPost, "/api/v1/workbooks/"+mine.ID+"/versions/"+versionID+"/restore", `{"baseRevision":1}`); got.Code != http.StatusNotFound {
			t.Fatalf("restore version %s: %d %s", versionID, got.Code, got.Body.String())
		}
	}
}

func TestADeletedWorkbookCanBeRestoredFromTheTrash(t *testing.T) {
	a, b, _, clock := workbookInstances(t)
	created := createWorkbook(t, a, "ana", "Budget")
	path := "/api/v1/workbooks/" + created.ID
	if got := do(a, "ana", http.MethodPut, path+"/shares", `{"people":["ben"]}`); got.Code != http.StatusOK {
		t.Fatalf("share: %d %s", got.Code, got.Body.String())
	}
	*clock = clock.Add(time.Hour)
	if got := do(a, "ana", http.MethodDelete, path, ""); got.Code != http.StatusNoContent {
		t.Fatalf("delete: %d %s", got.Code, got.Body.String())
	}
	for _, url := range []string{path, path + "/versions"} {
		if got := do(b, "ana", http.MethodGet, url, ""); got.Code != http.StatusNotFound {
			t.Fatalf("a trashed workbook is not open at %s: %d", url, got.Code)
		}
	}
	trash := do(b, "ana", http.MethodGet, "/api/v1/workbooks/trash", "")
	var listed struct {
		Workbooks []trashedWorkbookResponse `json:"workbooks"`
	}
	if err := json.Unmarshal(trash.Body.Bytes(), &listed); err != nil || trash.Code != http.StatusOK {
		t.Fatalf("trash: %d %s", trash.Code, trash.Body.String())
	}
	if len(listed.Workbooks) != 1 || listed.Workbooks[0].Name != "Budget" || listed.Workbooks[0].DeletedAt != "2026-12-08T11:00:00Z" ||
		listed.Workbooks[0].DeleteAfter != "2027-01-07T11:00:00Z" {
		t.Fatalf("trash = %+v", listed.Workbooks)
	}
	if got := do(b, "ben", http.MethodGet, "/api/v1/workbooks/trash", ""); strings.Contains(got.Body.String(), created.ID) {
		t.Fatalf("only the owner's trash lists it: %s", got.Body.String())
	}
	if got := do(b, "ben", http.MethodPost, path+"/restore", ""); got.Code != http.StatusNotFound {
		t.Fatalf("a viewer cannot restore it: %d %s", got.Code, got.Body.String())
	}

	restored := do(b, "ana", http.MethodPost, path+"/restore", "")
	if restored.Code != http.StatusOK || !strings.Contains(restored.Body.String(), `"name":"Budget"`) {
		t.Fatalf("restore: %d %s", restored.Code, restored.Body.String())
	}
	if got := do(a, "ana", http.MethodGet, path, ""); got.Code != http.StatusOK {
		t.Fatalf("restored workbook opens: %d", got.Code)
	}
	if got := do(a, "ben", http.MethodGet, path, ""); got.Code != http.StatusOK {
		t.Fatalf("sharing survives the trash: %d", got.Code)
	}
	if got := do(a, "ana", http.MethodGet, "/api/v1/workbooks/trash", ""); strings.Contains(got.Body.String(), created.ID) {
		t.Fatalf("the trash is empty again: %s", got.Body.String())
	}
	if got := do(a, "ana", http.MethodPost, path+"/restore", ""); got.Code != http.StatusNotFound {
		t.Fatalf("restoring twice: %d %s", got.Code, got.Body.String())
	}
}

func TestTheTrashRouteIsNotAWorkbookID(t *testing.T) {
	a, _, _, _ := workbookInstances(t)
	got := do(a, "ana", http.MethodGet, "/api/v1/workbooks/trash", "")
	if got.Code != http.StatusOK || got.Body.String() != "{\"workbooks\":[]}\n" {
		t.Fatalf("empty trash: %d %q", got.Code, got.Body.String())
	}
}
