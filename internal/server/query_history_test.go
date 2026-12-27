package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
)

func historyRuntime(t *testing.T, path string, managed bool) Runtime {
	t.Helper()
	runtime := NewRuntime(demo.Provider{}, "demo", managed, nil, discardLogger(), WithQueryHistory(path))
	t.Cleanup(runtime.Close)
	return runtime
}

func sendHistory(t *testing.T, handler http.Handler, person, entries string) {
	t.Helper()
	if got := do(handler, person, http.MethodPost, "/api/v1/query-history", `{"entries":[`+entries+`]}`); got.Code != http.StatusOK {
		t.Fatalf("add: %d %s", got.Code, got.Body.String())
	}
}

func readHistory(t *testing.T, handler http.Handler, person string) []historyEntry {
	t.Helper()
	got := do(handler, person, http.MethodGet, "/api/v1/query-history", "")
	var view struct{ Entries []historyEntry }
	if err := json.Unmarshal(got.Body.Bytes(), &view); err != nil || got.Code != http.StatusOK {
		t.Fatalf("list: %d %s", got.Code, got.Body.String())
	}
	return view.Entries
}

func TestQueryHistoryIsKeptAcrossARestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "query-history.json")
	runtime := historyRuntime(t, path, false)
	sendHistory(t, runtime.Handler, "", `{"id":"a","at":"`+time.Now().UTC().Format(time.RFC3339)+`","kind":"rows","source":"T","text":"All rows","who":"SOMEONE ELSE"}`)
	// The count that arrives later updates the entry; it is not a second one.
	sendHistory(t, runtime.Handler, "", `{"id":"a","at":"`+time.Now().UTC().Format(time.RFC3339)+`","kind":"rows","source":"T","text":"All rows","rows":78}`)

	kept := readHistory(t, historyRuntime(t, path, false).Handler, "")
	if len(kept) != 1 || kept[0].Text != "All rows" || kept[0].Rows == nil || *kept[0].Rows != 78 {
		t.Fatalf("after a restart: %+v", kept)
	}
	if kept[0].Who != "demo user" {
		t.Fatalf("the server says who asked, not the browser: %q", kept[0].Who)
	}
}

func TestRestrictingAColumnForgetsTheValuesItsFiltersNamed(t *testing.T) {
	path := filepath.Join(t.TempDir(), "query-history.json")
	runtime := historyRuntime(t, path, false)
	at := time.Now().UTC().Format(time.RFC3339)
	filtered := func(id, source string) string {
		return `{"id":"` + id + `","at":"` + at + `","kind":"rows","source":"` + source + `","text":"Pay Greater than 91234","plain":"Pay filter (value not kept)","reads":["pay"]}`
	}
	sendHistory(t, runtime.Handler, "", filtered("a", "T")+","+filtered("b", "OTHER"))
	sendHistory(t, runtime.Handler, "", `{"id":"c","kind":"change","action":"restrict","source":"T","text":"Restricted Pay","columns":["pay"]}`)

	entries := readHistory(t, runtime.Handler, "")
	if entries[0].Text != "Pay filter (value not kept)" || !strings.Contains(entries[1].Text, "91234") {
		t.Fatalf("only the restricted table's values go: %+v", entries)
	}
	data, err := os.ReadFile(path)
	if err != nil || strings.Count(string(data), "91234") != 1 {
		t.Fatalf("the file still names the restricted value: %s", data)
	}
}

func TestAChangeIsNeverRewrittenAndIsTimedByTheServer(t *testing.T) {
	runtime := historyRuntime(t, "", false)
	sendHistory(t, runtime.Handler, "", `{"id":"c","at":"2020-01-01T00:00:00Z","kind":"change","action":"restrict","source":"T","text":"Restricted Pay","columns":["pay"]}`)
	sendHistory(t, runtime.Handler, "", `{"id":"c","kind":"rows","source":"T","text":"All rows"}`)
	entries := readHistory(t, runtime.Handler, "")
	if len(entries) != 1 || entries[0].Text != "Restricted Pay" || strings.HasPrefix(entries[0].At, "2020") {
		t.Fatalf("a change stays as recorded: %+v", entries)
	}
}

func TestQueryHistoryRefusesWhatItDoesNotKnow(t *testing.T) {
	runtime := historyRuntime(t, "", false)
	sendHistory(t, runtime.Handler, "", `{"id":"","kind":"rows","source":"T","text":"x"},{"id":"a","kind":"sql","source":"T","text":"x"},{"id":"b","kind":"change","source":"T","text":"x"},{"id":"c","kind":"rows","action":"typed","source":"T","text":"x"}`)
	if entries := readHistory(t, runtime.Handler, ""); len(entries) != 0 {
		t.Fatalf("kept %+v", entries)
	}
	sendHistory(t, runtime.Handler, "", `{"id":"d","kind":"rows","source":"T","text":"Search password=hunter2\nand more"}`)
	if entries := readHistory(t, runtime.Handler, ""); len(entries) != 1 || strings.Contains(entries[0].Text, "hunter2") || strings.Contains(entries[0].Text, "\n") {
		t.Fatalf("a secret or a line break is kept: %+v", entries)
	}
}

func TestQueryHistoryIsBounded(t *testing.T) {
	history := newQueryHistory("", discardLogger())
	now := time.Date(2026, 12, 27, 12, 0, 0, 0, time.UTC)
	history.now = func() time.Time { return now }
	at := now.Format(time.RFC3339)
	history.Add("ana", []historyEntry{
		{ID: "old", At: now.Add(-historyKeptFor - time.Hour).Format(time.RFC3339), Kind: "rows"},
		{ID: "restricted", At: at, Kind: historyChange, Action: historyRestrict},
	})
	for index := 0; index < historyMaxQueries+5; index++ {
		history.Add("ana", []historyEntry{{ID: fmt.Sprint(index), At: at, Kind: "rows"}})
	}
	entries := history.List("ana")
	if len(entries) != historyMaxQueries+1 || entries[0].ID != "restricted" || entries[1].ID != "5" {
		t.Fatalf("%d entries, first %+v", len(entries), entries[0])
	}
	for index := 0; index < historyMaxPeople+3; index++ {
		history.Add(fmt.Sprint("person", index), []historyEntry{{ID: "x", At: now.Add(time.Duration(index+1) * time.Minute).Format(time.RFC3339), Kind: "rows"}})
	}
	if len(history.people) != historyMaxPeople || len(history.List("ana")) != 0 {
		t.Fatalf("%d people kept", len(history.people))
	}
	now = now.Add(historyKeptFor + 24*time.Hour)
	if left := history.List("person10"); len(left) != 0 {
		t.Fatalf("kept past its time: %+v", left)
	}
}

func TestTypingDoesNotPushOutTheRecordOfARestriction(t *testing.T) {
	history := newQueryHistory("", discardLogger())
	at := time.Now().UTC().Format(time.RFC3339)
	history.Add("ana", []historyEntry{{ID: "restricted", At: at, Kind: historyChange, Action: historyRestrict}})
	for index := 0; index < historyMaxChanges+5; index++ {
		history.Add("ana", []historyEntry{{ID: fmt.Sprint(index), At: at, Kind: historyChange, Action: "typed"}})
	}
	if entries := history.List("ana"); len(entries) != historyMaxChanges+1 || entries[0].ID != "restricted" {
		t.Fatalf("%d entries, first %+v", len(entries), entries[0])
	}
}

func TestQueryHistoryIsOnePersonsOwn(t *testing.T) {
	app := identityApp()
	app.history = newQueryHistory("", discardLogger())
	handler := app.routes()
	sendHistory(t, handler, "ana", `{"id":"a","kind":"rows","source":"T","text":"All rows"}`)
	if entries := readHistory(t, handler, "bob"); len(entries) != 0 {
		t.Fatalf("bob sees ana's: %+v", entries)
	}
	if entries := readHistory(t, handler, "ana"); len(entries) != 1 || entries[0].Who != "ana" {
		t.Fatalf("ana's: %+v", entries)
	}
}

func TestSigningInAsSomeoneElseShowsTheirOwnHistory(t *testing.T) {
	manager := newConnectionManager(demo.Provider{}, connectionInfo{State: "connected", Account: "ACME", User: "ANA"}, nil)
	app := application{connections: manager, logger: discardLogger(), aggregates: newAggregateResultCache(), history: newQueryHistory("", discardLogger())}
	handler := app.routes()
	sendHistory(t, handler, "", `{"id":"a","kind":"rows","source":"T","text":"All rows"}`)
	manager.info.User = "BOB"
	if entries := readHistory(t, handler, ""); len(entries) != 0 {
		t.Fatalf("BOB sees ANA's: %+v", entries)
	}
	manager.info.User = "ANA"
	if entries := readHistory(t, handler, ""); len(entries) != 1 || entries[0].Who != "ANA" {
		t.Fatalf("ANA's: %+v", entries)
	}
}

func TestADeploymentWithOneIdentityKeepsNoHistory(t *testing.T) {
	runtime := historyRuntime(t, "", true)
	if got := do(runtime.Handler, "", http.MethodGet, "/api/v1/query-history", ""); got.Code != http.StatusNotFound {
		t.Fatalf("people who cannot be told apart would share it: %d", got.Code)
	}
}

func clearHistory(t *testing.T, handler http.Handler, person string, want int) {
	t.Helper()
	if got := do(handler, person, http.MethodDelete, "/api/v1/query-history", ""); got.Code != want {
		t.Fatalf("clear: %d %s", got.Code, got.Body.String())
	}
}

func TestClearingTheHistoryDeletesQueriesFromTheFileAndKeepsChanges(t *testing.T) {
	path := filepath.Join(t.TempDir(), "query-history.json")
	runtime := historyRuntime(t, path, false)
	query := `{"id":"a","at":"` + time.Now().UTC().Format(time.RFC3339Nano) + `","kind":"rows","source":"T","text":"Region Equals West"}`
	sendHistory(t, runtime.Handler, "", query+`,{"id":"b","kind":"change","action":"restrict","source":"T","text":"Restricted Pay","columns":["pay"]}`)
	time.Sleep(20 * time.Millisecond)
	clearHistory(t, runtime.Handler, "", http.StatusNoContent)
	data, err := os.ReadFile(path)
	if err != nil || strings.Contains(string(data), "West") || !strings.Contains(string(data), "Restricted Pay") {
		t.Fatalf("on disk: %s %v", data, err)
	}
	// Sent late, by a tab that still holds it: it was asked before the clear.
	sendHistory(t, runtime.Handler, "", query)
	if entries := readHistory(t, runtime.Handler, ""); len(entries) != 2 || entries[0].Text != "Restricted Pay" || entries[1].Text != "Cleared the query history: 1 query deleted" || entries[1].Action != "cleared" || entries[1].Who != "demo user" || entries[1].At == "" {
		t.Fatalf("after the clear: %+v", entries)
	}
	time.Sleep(20 * time.Millisecond)
	sendHistory(t, runtime.Handler, "", `{"id":"c","at":"`+time.Now().UTC().Format(time.RFC3339Nano)+`","kind":"rows","source":"T","text":"All rows"}`)
	if entries := readHistory(t, runtime.Handler, ""); len(entries) != 3 {
		t.Fatalf("a query asked since is kept: %+v", entries)
	}
}

func TestClearingTheHistoryIsOnlyForThePersonAsking(t *testing.T) {
	app := identityApp()
	app.history = newQueryHistory("", discardLogger())
	handler := app.routes()
	for _, person := range []string{"ana", "bob"} {
		sendHistory(t, handler, person, `{"id":"a","kind":"rows","source":"T","text":"All rows"}`)
	}
	clearHistory(t, handler, "ana", http.StatusNoContent)
	if ana, bob := readHistory(t, handler, "ana"), readHistory(t, handler, "bob"); len(ana) != 1 || ana[0].Who != "ana" || len(bob) != 1 || bob[0].Kind != "rows" {
		t.Fatalf("ana %+v, bob %+v", ana, bob)
	}
}

func TestAHistoryThatCannotBeWrittenIsNotCleared(t *testing.T) {
	path := filepath.Join(t.TempDir(), "query-history.json")
	runtime := historyRuntime(t, path, false)
	sendHistory(t, runtime.Handler, "", `{"id":"a","kind":"rows","source":"T","text":"All rows"}`)
	if err := os.Mkdir(path+".tmp", 0o700); err != nil {
		t.Fatal(err)
	}
	clearHistory(t, runtime.Handler, "", http.StatusInternalServerError)
	if entries := readHistory(t, runtime.Handler, ""); len(entries) != 1 {
		t.Fatalf("listed as cleared while still on disk: %+v", entries)
	}
}

func TestOnlyTheServerSaysAHistoryWasCleared(t *testing.T) {
	runtime := historyRuntime(t, "", false)
	sendHistory(t, runtime.Handler, "", `{"id":"a","kind":"change","action":"cleared","source":"T","text":"Cleared the query history"},{"id":"b","kind":"change","action":"anyway","source":"T","text":"Saved Copy"},{"id":"c","kind":"change","action":"schedule","source":"T","text":"Deleted the schedule Daily"}`)
	if entries := readHistory(t, runtime.Handler, ""); len(entries) != 2 || entries[0].ID != "b" || entries[1].ID != "c" {
		t.Fatalf("got %+v", entries)
	}
}
