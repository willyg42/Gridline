package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

const sampleWorkbook = `{"format":"gridline-workbook","version":3,"savedAt":"2026-12-08T10:00:00Z","workbook":{"version":3,"worksheets":[{"id":"s1","name":"Sheet 1"}]}}`

// workbookInstances are two Gridline processes sharing one workbook
// repository, as they would share the Snowflake table, with a clock the test
// moves.
func workbookInstances(t *testing.T) (http.Handler, http.Handler, *memoryWorkbookRepository, *time.Time) {
	t.Helper()
	shared := newMemoryWorkbookRepository(1000)
	clock := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	now := func() time.Time { return clock }
	var handlers []http.Handler
	for range 2 {
		app := identityApp()
		app.provider = demo.Provider{}
		app.workbooks = newWorkbookStore(shared)
		app.workbooks.now = now
		store := app.workbooks
		t.Cleanup(store.Close)
		handlers = append(handlers, app.routes())
	}
	return handlers[0], handlers[1], shared, &clock
}

func saveBody(revision int64, kind string) string {
	return fmt.Sprintf(`{"baseRevision":%d,"kind":%q,"content":%s}`, revision, kind, sampleWorkbook)
}

func createWorkbook(t *testing.T, handler http.Handler, person, name string) workbookSummaryResponse {
	t.Helper()
	created := do(handler, person, http.MethodPost, "/api/v1/workbooks", fmt.Sprintf(`{"name":%q,"content":%s}`, name, sampleWorkbook))
	if created.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", created.Code, created.Body.String())
	}
	var summary workbookSummaryResponse
	if err := json.Unmarshal(created.Body.Bytes(), &summary); err != nil {
		t.Fatal(err)
	}
	return summary
}

func TestAWorkbookSavedOnOneInstanceOpensOnAnother(t *testing.T) {
	a, b, _, clock := workbookInstances(t)
	created := createWorkbook(t, a, "ana", "  Quarterly review ")
	if created.Name != "Quarterly review" || created.Revision != 1 || created.Owner != "ana" || created.Role != "owner" {
		t.Fatalf("created = %+v", created)
	}
	*clock = clock.Add(time.Minute)
	saved := do(b, "ana", http.MethodPut, "/api/v1/workbooks/"+created.ID, saveBody(1, "autosave"))
	if saved.Code != http.StatusOK || !strings.Contains(saved.Body.String(), `"revision":2`) {
		t.Fatalf("save on the second instance: %d %s", saved.Code, saved.Body.String())
	}
	opened := do(a, "ana", http.MethodGet, "/api/v1/workbooks/"+created.ID, "")
	var response struct {
		Revision  int64           `json:"revision"`
		UpdatedAt string          `json:"updatedAt"`
		Content   json.RawMessage `json:"content"`
	}
	if err := json.Unmarshal(opened.Body.Bytes(), &response); err != nil || opened.Code != http.StatusOK {
		t.Fatalf("open: %d %s", opened.Code, opened.Body.String())
	}
	if response.Revision != 2 || response.UpdatedAt != "2026-12-08T10:01:00Z" || !strings.Contains(string(response.Content), `"gridline-workbook"`) {
		t.Fatalf("opened = %+v", response)
	}
	listed := do(b, "ana", http.MethodGet, "/api/v1/workbooks", "")
	if !strings.Contains(listed.Body.String(), created.ID) || strings.Contains(listed.Body.String(), "content") {
		t.Fatalf("the list holds the workbook without its content: %s", listed.Body.String())
	}
}

func TestSomeoneElsesWorkbookLooksLikeOneThatDoesNotExist(t *testing.T) {
	a, b, repository, _ := workbookInstances(t)
	created := createWorkbook(t, a, "ana", "Private")
	path := "/api/v1/workbooks/" + created.ID
	for _, request := range []struct{ method, body string }{
		{http.MethodGet, ""}, {http.MethodPut, saveBody(1, "save")}, {http.MethodDelete, ""},
	} {
		got := do(b, "ben", request.method, path, request.body)
		if got.Code != http.StatusNotFound || !strings.Contains(got.Body.String(), workbookNotFound) {
			t.Fatalf("ben %s: %d %s", request.method, got.Code, got.Body.String())
		}
	}
	unknown := do(b, "ben", http.MethodGet, "/api/v1/workbooks/"+strings.Repeat("ab", 16), "")
	if unknown.Body.String() != do(b, "ben", http.MethodGet, path, "").Body.String() {
		t.Fatal("an unknown id and someone else's workbook must answer the same")
	}
	if listed := do(b, "ben", http.MethodGet, "/api/v1/workbooks", ""); strings.Contains(listed.Body.String(), created.ID) {
		t.Fatalf("ben's list shows ana's workbook: %s", listed.Body.String())
	}
	if workbook, _, _ := repository.Get(context.Background(), created.ID); workbook.Revision != 1 || workbook.DeletedAt != nil {
		t.Fatalf("ben changed ana's workbook: %+v", workbook)
	}
}

func TestTwoSavesFromTheSameRevisionConflict(t *testing.T) {
	a, b, _, clock := workbookInstances(t)
	created := createWorkbook(t, a, "ana", "Plan")
	path := "/api/v1/workbooks/" + created.ID
	if got := do(a, "ana", http.MethodPut, path, saveBody(1, "autosave")); got.Code != http.StatusOK {
		t.Fatalf("first window: %d %s", got.Code, got.Body.String())
	}
	*clock = clock.Add(time.Second)
	second := do(b, "ana", http.MethodPut, path, saveBody(1, "autosave"))
	if second.Code != http.StatusConflict {
		t.Fatalf("the second window must conflict: %d %s", second.Code, second.Body.String())
	}
	var conflict struct {
		Error    string                  `json:"error"`
		Workbook workbookSummaryResponse `json:"workbook"`
	}
	if err := json.Unmarshal(second.Body.Bytes(), &conflict); err != nil {
		t.Fatal(err)
	}
	if conflict.Workbook.Revision != 2 || conflict.Workbook.UpdatedBy != "ana" || conflict.Error == "" {
		t.Fatalf("conflict = %+v", conflict)
	}
	if got := do(b, "ana", http.MethodPut, path, saveBody(2, "autosave")); got.Code != http.StatusOK {
		t.Fatalf("saving from the latest revision: %d %s", got.Code, got.Body.String())
	}
}

func TestAutosavesRecordAVersionAtMostEveryTenMinutes(t *testing.T) {
	a, _, repository, clock := workbookInstances(t)
	created := createWorkbook(t, a, "ana", "History")
	path := "/api/v1/workbooks/" + created.ID
	revision := int64(1)
	step := func(after time.Duration, kind string) {
		t.Helper()
		*clock = clock.Add(after)
		if got := do(a, "ana", http.MethodPut, path, saveBody(revision, kind)); got.Code != http.StatusOK {
			t.Fatalf("save: %d %s", got.Code, got.Body.String())
		}
		revision++
	}
	step(time.Minute, "autosave")   // too soon after creating
	step(5*time.Minute, "autosave") // still within ten minutes
	step(5*time.Minute, "autosave") // eleven minutes: recorded
	step(time.Second, "save")       // an explicit save always is
	history := repository.versions[created.ID]
	var kinds []string
	for _, version := range history {
		kinds = append(kinds, fmt.Sprintf("%s@%d", version.Kind, version.Revision))
	}
	if got := strings.Join(kinds, " "); got != "save@1 autosave@4 save@5" {
		t.Fatalf("history = %s", got)
	}
}

func TestHistoryKeepsTheNewestVersions(t *testing.T) {
	repository := newMemoryWorkbookRepository(10)
	ctx := context.Background()
	at := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	if err := repository.Create(ctx, model.Workbook{ID: "w", Owner: "ana", Revision: 1}, model.WorkbookVersion{ID: "v1", Revision: 1}, 5); err != nil {
		t.Fatal(err)
	}
	for revision := int64(1); revision <= 5; revision++ {
		version := &model.WorkbookVersion{ID: fmt.Sprintf("v%d", revision+1), Revision: revision + 1}
		if _, _, err := repository.Save(ctx, model.WorkbookSave{ID: "w", Owner: "ana", BaseRevision: revision, At: at, Version: version}, 3); err != nil {
			t.Fatal(err)
		}
	}
	var ids []string
	for _, version := range repository.versions["w"] {
		ids = append(ids, version.ID)
	}
	if got := strings.Join(ids, ","); got != "v4,v5,v6" {
		t.Fatalf("kept = %s", got)
	}
}

func TestEachPersonHasAWorkbookLimit(t *testing.T) {
	repository := newMemoryWorkbookRepository(10)
	ctx := context.Background()
	for index := range 2 {
		if err := repository.Create(ctx, model.Workbook{ID: fmt.Sprint(index), Owner: "ana"}, model.WorkbookVersion{}, 2); err != nil {
			t.Fatal(err)
		}
	}
	if err := repository.Create(ctx, model.Workbook{ID: "3", Owner: "ana"}, model.WorkbookVersion{}, 2); err != model.ErrWorkbookCapacity {
		t.Fatalf("a third workbook: %v", err)
	}
	if err := repository.Create(ctx, model.Workbook{ID: "4", Owner: "ben"}, model.WorkbookVersion{}, 2); err != nil {
		t.Fatalf("ben's first workbook: %v", err)
	}
}

func TestADeletedWorkbookStaysInTheTrashForThirtyDays(t *testing.T) {
	a, b, repository, clock := workbookInstances(t)
	created := createWorkbook(t, a, "ana", "Old")
	path := "/api/v1/workbooks/" + created.ID
	if got := do(a, "ana", http.MethodDelete, path, ""); got.Code != http.StatusNoContent {
		t.Fatalf("delete: %d %s", got.Code, got.Body.String())
	}
	if got := do(b, "ana", http.MethodGet, path, "").Code; got != http.StatusNotFound {
		t.Fatalf("a trashed workbook does not open: %d", got)
	}
	if got := do(b, "ana", http.MethodPut, path, saveBody(1, "save")).Code; got != http.StatusNotFound {
		t.Fatalf("a trashed workbook cannot be saved: %d", got)
	}
	if listed := do(a, "ana", http.MethodGet, "/api/v1/workbooks", ""); strings.Contains(listed.Body.String(), created.ID) {
		t.Fatal("a trashed workbook is not listed")
	}
	store := newWorkbookStore(repository)
	store.logger = slog.New(slog.NewTextHandler(io.Discard, nil))
	store.now = func() time.Time { return clock.Add(29 * 24 * time.Hour) }
	store.sweep()
	if _, found, _ := repository.Get(context.Background(), created.ID); !found {
		t.Fatal("the trash keeps a workbook for thirty days")
	}
	store.now = func() time.Time { return clock.Add(31 * 24 * time.Hour) }
	store.sweep()
	if _, found, _ := repository.Get(context.Background(), created.ID); found || len(repository.versions[created.ID]) != 0 {
		t.Fatal("after thirty days the workbook and its history are deleted")
	}
}

func TestWorkbookRequestsAreChecked(t *testing.T) {
	a, _, _, _ := workbookInstances(t)
	cases := []struct {
		name, body, want string
		code             int
	}{
		{"no name", fmt.Sprintf(`{"name":" ","content":%s}`, sampleWorkbook), "give the workbook a name", http.StatusBadRequest},
		{"long name", fmt.Sprintf(`{"name":%q,"content":%s}`, strings.Repeat("n", 121), sampleWorkbook), "longer than 120", http.StatusBadRequest},
		{"control character", fmt.Sprintf(`{"name":"a\u0007b","content":%s}`, sampleWorkbook), "not allowed", http.StatusBadRequest},
		{"no content", `{"name":"x"}`, "missing", http.StatusBadRequest},
		{"not a workbook", `{"name":"x","content":{"format":"other","version":1,"workbook":{}}}`, "not valid", http.StatusBadRequest},
		{"no version", `{"name":"x","content":{"format":"gridline-workbook","workbook":{}}}`, "not valid", http.StatusBadRequest},
		{"workbook not an object", `{"name":"x","content":{"format":"gridline-workbook","version":3,"workbook":[]}}`, "not valid", http.StatusBadRequest},
		{"too large", fmt.Sprintf(`{"name":"x","content":{"format":"gridline-workbook","version":3,"workbook":{"pad":%q}}}`, strings.Repeat("x", workbookMaxBytes+70<<10)), "larger than 8 MB", http.StatusRequestEntityTooLarge},
		{"just under the request limit but over 8 MB", fmt.Sprintf(`{"name":"x","content":{"format":"gridline-workbook","version":3,"workbook":{"pad":%q}}}`, strings.Repeat("x", workbookMaxBytes-10)), "larger than 8 MB", http.StatusBadRequest},
	}
	for _, test := range cases {
		got := do(a, "ana", http.MethodPost, "/api/v1/workbooks", test.body)
		if got.Code != test.code || !strings.Contains(got.Body.String(), test.want) {
			t.Errorf("%s: %d %s", test.name, got.Code, got.Body.String())
		}
	}
	created := createWorkbook(t, a, "ana", "Checked")
	if got := do(a, "ana", http.MethodPut, "/api/v1/workbooks/"+created.ID, saveBody(1, "publish")); got.Code != http.StatusBadRequest {
		t.Errorf("an unknown kind: %d", got.Code)
	}
	if got := do(a, "ana", http.MethodGet, "/api/v1/workbooks/not-an-id", ""); got.Code != http.StatusNotFound {
		t.Errorf("a malformed id: %d", got.Code)
	}
}

func TestWorkbooksAreOffUnlessTheServerKeepsThem(t *testing.T) {
	app := identityApp()
	app.provider = demo.Provider{}
	got := do(app.routes(), "ana", http.MethodGet, "/api/v1/workbooks", "")
	if got.Code != http.StatusNotFound || !strings.Contains(got.Body.String(), workbooksNotAvailable) {
		t.Fatalf("no workbook store: %d %s", got.Code, got.Body.String())
	}
	// A runtime without caller identity refuses them: every request there runs
	// as one identity.
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), WithWorkbooks(newMemoryWorkbookRepository(10)))
	defer runtime.Close()
	if got := do(runtime.Handler, "", http.MethodGet, "/api/v1/workbooks", ""); got.Code != http.StatusNotFound {
		t.Fatalf("a local runtime must not keep workbooks: %d %s", got.Code, got.Body.String())
	}
	if got := do(runtime.Handler, "", http.MethodGet, "/api/v1/connection", ""); !strings.Contains(got.Body.String(), `"workbooks":false`) {
		t.Fatalf("the connection reports workbooks are off: %s", got.Body.String())
	}
}

func TestASharedWorkbookOpensReadOnlyForThePeopleNamed(t *testing.T) {
	a, b, _, _ := workbookInstances(t)
	created := createWorkbook(t, a, "ana", "Shared plan")
	path := "/api/v1/workbooks/" + created.ID
	shared := do(a, "ana", http.MethodPut, path+"/shares", `{"people":["BEN"," ben ","ana","","dee"]}`)
	if shared.Code != http.StatusOK || !strings.Contains(shared.Body.String(), `{"people":["BEN","dee"]}`) {
		t.Fatalf("share: %d %s", shared.Code, shared.Body.String())
	}
	// Ben's name matches without regard to case, on either instance.
	opened := do(b, "ben", http.MethodGet, path, "")
	if opened.Code != http.StatusOK || !strings.Contains(opened.Body.String(), `"role":"viewer"`) || !strings.Contains(opened.Body.String(), `"owner":"ana"`) {
		t.Fatalf("ben opens: %d %s", opened.Code, opened.Body.String())
	}
	listed := do(b, "ben", http.MethodGet, "/api/v1/workbooks", "")
	if !strings.Contains(listed.Body.String(), created.ID) || !strings.Contains(listed.Body.String(), `"role":"viewer"`) {
		t.Fatalf("ben's list: %s", listed.Body.String())
	}
	for _, request := range []struct{ method, path, body string }{
		{http.MethodPut, path, saveBody(1, "save")},
		{http.MethodDelete, path, ""},
		{http.MethodGet, path + "/shares", ""},
		{http.MethodPut, path + "/shares", `{"people":["ben","eve"]}`},
	} {
		if got := do(b, "ben", request.method, request.path, request.body); got.Code != http.StatusForbidden {
			t.Fatalf("ben %s %s: %d %s", request.method, request.path, got.Code, got.Body.String())
		}
	}
	if got := do(b, "carl", http.MethodGet, path, ""); got.Code != http.StatusNotFound {
		t.Fatalf("someone not named: %d", got.Code)
	}
	if got := do(a, "ana", http.MethodPut, path+"/shares", `{"people":["dee"]}`); got.Code != http.StatusOK {
		t.Fatalf("unshare: %d", got.Code)
	}
	if got := do(b, "ben", http.MethodGet, path, ""); got.Code != http.StatusNotFound {
		t.Fatalf("after unsharing, ben: %d", got.Code)
	}
	if got := do(a, "ana", http.MethodDelete, path, ""); got.Code != http.StatusNoContent {
		t.Fatalf("delete: %d", got.Code)
	}
	if got := do(b, "dee", http.MethodGet, path, ""); got.Code != http.StatusNotFound {
		t.Fatalf("a trashed workbook is not shared: %d", got.Code)
	}
	if listed := do(b, "dee", http.MethodGet, "/api/v1/workbooks", ""); strings.Contains(listed.Body.String(), created.ID) {
		t.Fatalf("a trashed workbook is not listed: %s", listed.Body.String())
	}
}

func TestShareListsAreChecked(t *testing.T) {
	a, _, _, _ := workbookInstances(t)
	created := createWorkbook(t, a, "ana", "Plan")
	path := "/api/v1/workbooks/" + created.ID + "/shares"
	many := make([]string, model.MaxWorkbookShares+1)
	for index := range many {
		many[index] = fmt.Sprintf("%q", fmt.Sprintf("person%d", index))
	}
	for _, body := range []string{`{"people":[` + strings.Join(many, ",") + `]}`, `{"people":["a\u0000b"]}`, `{"people":"ben"}`} {
		if got := do(a, "ana", http.MethodPut, path, body); got.Code != http.StatusBadRequest {
			t.Errorf("%.40s: %d %s", body, got.Code, got.Body.String())
		}
	}
	if got := do(a, "ana", http.MethodGet, path, ""); got.Body.String() != "{\"people\":[]}\n" {
		t.Fatalf("an unshared workbook: %s", got.Body.String())
	}
}
