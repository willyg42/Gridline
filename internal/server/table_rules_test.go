package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

func TestOnlyAStewardSetsARuleAndItHoldsForEveryoneAfterARestart(t *testing.T) {
	dir := t.TempDir()
	open := func() Runtime {
		options, err := DemoHostedOptions(dir)
		if err != nil {
			t.Fatal(err)
		}
		return NewDemoHostedRuntime(slog.New(slog.NewTextHandler(io.Discard, nil)), options...)
	}
	runtime := open()
	as := func(person, method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		request.AddCookie(&http.Cookie{Name: demoPersonCookie, Value: person})
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	const source = "DEMO.PUBLIC.RESTAURANT_PERFORMANCE"
	rule := func(restricted string) string {
		return `{"source":"` + source + `","column":"net_sales","restricted":` + restricted + `}`
	}
	pivot := `{"source":"` + source + `","rows":["region"],"measures":[{"function":"sum","column":"net_sales"}],"limit":10}`
	if response := as("BEN_COLE", http.MethodPost, "/api/v1/pivot", pivot); response.Code != http.StatusOK {
		t.Fatalf("before the rule: %d %s", response.Code, response.Body.String())
	}
	if response := as("BEN_COLE", http.MethodPost, "/api/v1/table-rules", rule("true")); response.Code != http.StatusForbidden {
		t.Fatalf("not a steward: %d %s", response.Code, response.Body.String())
	}
	if response := as(DemoReviewer, http.MethodPost, "/api/v1/table-rules", rule("true")); response.Code != http.StatusOK {
		t.Fatalf("restrict: %d %s", response.Code, response.Body.String())
	}
	check := func() {
		t.Helper()
		for _, person := range []string{"ANA_RUIZ", "BEN_COLE", DemoReviewer} {
			// The pivot that was answered before is not answered from the cache.
			if response := as(person, http.MethodPost, "/api/v1/pivot", pivot); response.Code == http.StatusOK || !strings.Contains(response.Body.String(), "restricted") {
				t.Fatalf("%s pivot: %d %s", person, response.Code, response.Body.String())
			}
			columns := as(person, http.MethodGet, "/api/v1/source-columns?source="+source, "")
			if columns.Code != http.StatusOK || strings.Contains(columns.Body.String(), "net_sales") {
				t.Fatalf("%s columns: %d %s", person, columns.Code, columns.Body.String())
			}
		}
	}
	check()
	// A page names what it goes without: the column and what is built from it,
	// which the browser must not work out from nothing.
	session := as("ANA_RUIZ", http.MethodPost, "/api/v1/query-sessions", `{"source":"`+source+`","limit":25,"calculatedColumns":[`+
		`{"key":"__calculated__band","name":"Band","expression":"=IF([Net sales]<10,\"Low\",\"High\")","type":"text"},`+
		`{"key":"__calculated__again","name":"Again","expression":"=[Band]","type":"text"},`+
		`{"key":"__calculated__other","name":"Other","expression":"=[Region]","type":"text"}]}`)
	var opened struct{ ID string }
	if err := json.Unmarshal(session.Body.Bytes(), &opened); err != nil || opened.ID == "" {
		t.Fatalf("session: %d %s", session.Code, session.Body.String())
	}
	var page model.QueryPage
	read := as("ANA_RUIZ", http.MethodGet, "/api/v1/query-sessions/"+opened.ID+"/pages", "")
	if err := json.Unmarshal(read.Body.Bytes(), &page); err != nil {
		t.Fatalf("page: %d %s", read.Code, read.Body.String())
	}
	if want := []string{"net_sales", "__calculated__band", "__calculated__again"}; !slices.Equal(page.Restricted, want) {
		t.Fatalf("restricted on the page: %v", page.Restricted)
	}
	runtime.Close()
	runtime = open()
	defer func() { runtime.Close() }()
	check()
	list := as("BEN_COLE", http.MethodGet, "/api/v1/table-rules?source="+source, "").Body.String()
	if !strings.Contains(list, `"mayChange":false`) || !strings.Contains(list, "net_sales") {
		t.Fatalf("list: %s", list)
	}
	if response := as("BEN_COLE", http.MethodPost, "/api/v1/table-rules", rule("false")); response.Code != http.StatusForbidden {
		t.Fatalf("lift by another: %d", response.Code)
	}
	if response := as(DemoReviewer, http.MethodPost, "/api/v1/table-rules", rule("false")); response.Code != http.StatusOK {
		t.Fatalf("lift: %d %s", response.Code, response.Body.String())
	}
	if response := as("BEN_COLE", http.MethodPost, "/api/v1/pivot", pivot); response.Code != http.StatusOK {
		t.Fatalf("after lifting: %d %s", response.Code, response.Body.String())
	}
	if log := as(DemoReviewer, http.MethodGet, "/api/v1/audit", "").Body.String(); strings.Count(log, "table rule") != 2 {
		t.Fatalf("the two changes are not both in the log: %s", log)
	}
}

type ruledStagedWarehouse struct{ *stagedWarehouse }

func (warehouse ruledStagedWarehouse) GovernedBy(model.TableRules) model.TableProvider {
	return warehouse
}
func (ruledStagedWarehouse) ValidateExport(context.Context, model.QuerySpec) error { return nil }

func TestAPreparedFileIsHeldBackByWhatItReadsNotByWhatTheBrowserSaid(t *testing.T) {
	lookup := `"calculatedColumns":[{"key":"__calculated__m","name":"M","expression":"=LOOKUP([Region],\"DB.S.QUOTAS\",\"REGION\",\"SALARY\")","type":"number"}]`
	for name, test := range map[string]struct{ columns, source, column string }{
		"the browser calls it restricted but selects it": {`"columns":["region","net_sales"],"restrictedColumns":["net_sales"]`, demoSource, "net_sales"},
		"every column, none listed":                      {`"restrictedColumns":[]`, demoSource, "net_sales"},
		"a formula looks it up in another table":         {`"columns":["region","__calculated__m"],` + lookup, `"DB"."S"."QUOTAS"`, "SALARY"},
	} {
		warehouse := newStagedWarehouse()
		app := identityApp()
		app.provider = ruledStagedWarehouse{warehouse}
		app.staged = newStagedExportStore(newMemoryStagedRepository(10))
		app.staged.rowLimit = 1000
		app.rules = newTableRules(&fileRuleRepository{}, nil)
		handler := app.routes()
		response := do(handler, "ben", http.MethodPost, "/api/v1/exports", `{"source":"`+demoSource+`",`+test.columns+`,"fileName":"a","format":"csv","staged":true}`)
		if response.Code != http.StatusAccepted {
			t.Fatalf("%s: start %d %s", name, response.Code, response.Body)
		}
		var view stagedExportView
		if err := json.Unmarshal(response.Body.Bytes(), &view); err != nil {
			t.Fatal(err)
		}
		warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true, Rows: 3})
		stagedStatus(t, handler, "ben", view.ID)
		warehouse.files[view.ID] = []model.StagedFile{{Name: "a.csv", Size: 4}}
		warehouse.finish(warehouse.lastQuery(), model.StagedQueryState{Done: true})
		stagedStatus(t, handler, "ben", view.ID)
		if err := app.rules.add(context.Background(), model.TableRuleChange{Source: test.source, Column: test.column, Restricted: true, At: time.Now()}); err != nil {
			t.Fatal(err)
		}
		download := do(handler, "ben", http.MethodGet, "/api/v1/export-jobs/"+view.ID+"/files/a.csv", "")
		if download.Code == http.StatusOK || !strings.Contains(download.Body.String(), "was restricted for everyone") {
			t.Errorf("%s: %d %s", name, download.Code, download.Body)
		}
		app.staged.Close()
	}
}

type failingRuleRepository struct {
	fileRuleRepository
	err error
}

func (repository *failingRuleRepository) Changes(ctx context.Context) ([]model.TableRuleChange, error) {
	if repository.err != nil {
		return nil, repository.err
	}
	return repository.fileRuleRepository.Changes(ctx)
}

func TestOldRulesAreNotServedWithinTheRefreshWait(t *testing.T) {
	repository := &failingRuleRepository{}
	rules := newTableRules(repository, nil)
	now := time.Date(2026, 12, 30, 0, 0, 0, 0, time.UTC)
	rules.now = func() time.Time { return now }
	if _, err := rules.Withheld("T"); err != nil {
		t.Fatal(err)
	}
	repository.err = errors.New("down")
	now = now.Add(time.Hour)
	for call := 0; call < 3; call++ {
		if _, err := rules.Withheld("T"); err == nil {
			t.Fatalf("call %d read rules an hour old", call)
		}
		now = now.Add(time.Second)
	}
}

func TestAFastClockDoesNotUndoALaterRestriction(t *testing.T) {
	repository := &fileRuleRepository{}
	fast, slow := newTableRules(repository, nil), newTableRules(repository, nil)
	base := time.Date(2026, 12, 30, 0, 0, 0, 0, time.UTC)
	change := func(rules *tableRules, restricted bool, at time.Duration) {
		if err := rules.add(context.Background(), model.TableRuleChange{Source: "T", Column: "C", Restricted: restricted, At: base.Add(at)}); err != nil {
			t.Fatal(err)
		}
	}
	change(fast, true, 29*time.Second)
	change(fast, false, 30*time.Second)
	change(slow, true, 10*time.Second)
	if withheld, err := slow.Withheld("T"); err != nil || len(withheld) != 1 {
		t.Fatalf("withheld %v %v", withheld, err)
	}
}
