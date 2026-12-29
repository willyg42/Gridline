package server

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// hr (round 34): who opened the pay file was in no log.
func TestOpeningASharedWorkbookIsRecordedAndNeverRefused(t *testing.T) {
	handler, repository, log := auditedApp(t)
	workbook := createWorkbook(t, handler, "ana", "Pay")
	path := "/api/v1/workbooks/" + workbook.ID
	if response := do(handler, "ana", http.MethodPut, path+"/shares", `{"people":["BEN","DAN"]}`); response.Code != http.StatusOK {
		t.Fatalf("share: %d %s", response.Code, response.Body.String())
	}
	// The page reads it twice as it opens: one opening. The owner's own is none.
	for _, person := range []string{"ana", "BEN", "BEN"} {
		if response := do(handler, person, http.MethodGet, path, ""); response.Code != http.StatusOK {
			t.Fatalf("open as %s: %d", person, response.Code)
		}
	}
	page := readAudit(t, handler, "carla", "?action=workbook.open")
	if len(page.Events) != 1 || page.Events[0].Person != "BEN" || page.Events[0].Subject != "Pay" || page.Events[0].Detail != "Shared by ana" {
		t.Fatalf("events = %+v", page.Events)
	}
	repository.broken = true
	if response := do(handler, "DAN", http.MethodGet, path, ""); response.Code != http.StatusOK {
		t.Fatalf("opening is not refused for the log's sake: %d", response.Code)
	}
	repository.broken = false
	log.retry()
	if page := readAudit(t, handler, "carla", "?action=workbook.open"); len(page.Events) != 2 || page.Events[0].Person != "DAN" {
		t.Fatalf("written once the table is back: %+v", page.Events)
	}
	if response := do(handler, "eve", http.MethodGet, path, ""); response.Code != http.StatusNotFound {
		t.Fatalf("not shared with: %d", response.Code)
	}
	if page := readAudit(t, handler, "carla", "?person=eve"); len(page.Events) != 0 {
		t.Fatalf("one who could not open it did not: %+v", page.Events)
	}
}

func TestOpeningASharedWorkbookLaterIsAnotherOpening(t *testing.T) {
	store := newWorkbookStore(newMemoryWorkbookRepository(1))
	defer store.Close()
	now := time.Now()
	store.now = func() time.Time { return now }
	first, again := store.opensShared("BEN", "w"), store.opensShared("BEN", "w")
	now = now.Add(sharedOpenAgain)
	if later := store.opensShared("BEN", "w"); !first || again || !later || len(store.opened) != 1 {
		t.Fatalf("first %v again %v later %v", first, again, later)
	}
}

func TestARestrictionNamesItsWorkbook(t *testing.T) {
	handler, _, _ := auditedApp(t)
	workbook := createWorkbook(t, handler, "ana", "HR pack")
	if response := do(handler, "ana", http.MethodPut, "/api/v1/workbooks/"+workbook.ID+"/shares", `{"people":["BEN"]}`); response.Code != http.StatusOK {
		t.Fatalf("share: %d", response.Code)
	}
	for _, each := range []struct{ person, id, subject, detail string }{
		{"ana", workbook.ID, "HR pack", "By undo"},
		{"BEN", workbook.ID, "HR pack", "Only in their own view of ana's workbook. By undo"},
		// A name is read from the server's own workbook, and only by whoever may open it.
		{"eve", workbook.ID, "", "In a workbook not saved on the server. By undo"},
		{"dan", "", "", "In a workbook not saved on the server. By undo"},
	} {
		body := `{"lift":true,"source":"DB.S.T","columns":["PAY"],"how":"undo","workbook":"` + each.id + `"}`
		if response := do(handler, each.person, http.MethodPost, "/api/v1/audit/restrictions", body); response.Code != http.StatusNoContent {
			t.Fatalf("lift as %s: %d %s", each.person, response.Code, response.Body.String())
		}
		event := readAudit(t, handler, each.person, "").Events[0]
		if event.Action != model.AuditLift || event.Subject != each.subject || event.Detail != each.detail {
			t.Errorf("%s: %+v", each.person, event)
		}
	}
}

// hr (round 34): a mistyped name was shared with at once.
func TestSharingAsksAboutANameNobodyHereHasUsed(t *testing.T) {
	handler, _, _ := auditedApp(t)
	workbook := createWorkbook(t, handler, "ana", "Pay")
	createWorkbook(t, handler, "BEN_COLE", "Mine")
	if response := do(handler, "DEE", http.MethodPost, "/api/v1/audit/restrictions", `{"source":"T","columns":["PAY"]}`); response.Code != http.StatusNoContent {
		t.Fatalf("restrict: %d", response.Code)
	}
	path := "/api/v1/workbooks/" + workbook.ID + "/shares"
	share := func(body string) (people, unknown []string) {
		t.Helper()
		response := do(handler, "ana", http.MethodPut, path, body)
		var answer struct{ People, Unknown []string }
		if err := json.Unmarshal(response.Body.Bytes(), &answer); err != nil || response.Code != http.StatusOK {
			t.Fatalf("share %s: %d %s", body, response.Code, response.Body.String())
		}
		if strings.Contains(response.Body.String(), "BEN_COLE") && !strings.Contains(body, "BEN_COLE") && !strings.Contains(strings.ToUpper(body), "BEN_COLE") {
			t.Fatalf("a name nobody typed is told: %s", response.Body.String())
		}
		return answer.People, answer.Unknown
	}
	if people, unknown := share(`{"people":["BEN_COL","dee"],"ask":true}`); people != nil || !slices.Equal(unknown, []string{"BEN_COL"}) {
		t.Fatalf("asked: %v %v", people, unknown)
	}
	if response := do(handler, "ana", http.MethodGet, path, ""); !strings.Contains(response.Body.String(), `"people":[]`) {
		t.Fatalf("nothing is shared before the answer: %s", response.Body.String())
	}
	if people, _ := share(`{"people":["BEN_COL"]}`); !slices.Equal(people, []string{"BEN_COL"}) {
		t.Fatalf("shared anyway: %v", people)
	}
	// One it is shared with already is not asked about again.
	if people, unknown := share(`{"people":["BEN_COL","ben_cole"],"ask":true}`); len(people) != 2 || unknown != nil {
		t.Fatalf("known: %v %v", people, unknown)
	}
}
