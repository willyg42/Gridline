package server

import (
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// hr (round 35): the leaders' email did not say that a sheet was missing.
func TestASheetHeldBackIsNamedInTheMessageAndTheRecord(t *testing.T) {
	view := exportRequest{QuerySpec: model.QuerySpec{Source: "S", Columns: []string{"region"}}, Format: "xlsx"}
	held := scheduleOrigin{LeftOut: &scheduleLeftOut{Whole: true, Columns: []leftOutColumn{{Source: "S", Column: "pay"}}}}
	pack := exportSchedule{Name: "Leaders", Sheet: "Areas", Request: view, Sheets: []scheduleSheet{{Name: "Pay bands", Request: view, scheduleOrigin: held}, {Name: "Bonus", Request: view, scheduleOrigin: held}, {Name: "Regions", Request: view}}}
	sent := pack.sending()
	if !slices.Equal(sent.omitted, []string{"Pay bands", "Bonus"}) || len(sent.Sheets) != 1 {
		t.Fatalf("sent %+v", sent)
	}
	if got := leftOutText(scheduleRun{Omitted: sent.omitted}); got != "The sheets Pay bands and Bonus were left out because of a restricted column.\n" {
		t.Errorf("the message: %q", got)
	}
	if got := leftOutText(scheduleRun{Omitted: sent.omitted[:1]}); got != "The sheet Pay bands was left out because of a restricted column.\n" {
		t.Errorf("one sheet: %q", got)
	}
	if got := omittedLines(sent.omitted); len(got) != 1 || got[0][0] != "Sheets left out" || !strings.Contains(got[0][1], "Pay bands, Bonus") {
		t.Errorf("the record: %v", got)
	}
	pack.scheduleOrigin = held
	if sent := pack.sending(); sent.Sheet != "Regions" || !slices.Equal(sent.omitted, []string{"Areas", "Pay bands", "Bonus"}) {
		t.Errorf("the first sheet too: %+v", sent)
	}
	if got := leftOutText(scheduleRun{}); got != "" {
		t.Errorf("with none: %q", got)
	}
}

// hr (round 35): a schedule named "Median of Net sales ..." by itself kept that
// name once it sent the 25th percentile.
func TestANameNobodyTypedFollowsWhatIsSent(t *testing.T) {
	runtime, send := scheduleClient(t, t.TempDir())
	defer runtime.Close()
	put := func(id, body string) exportSchedule {
		t.Helper()
		response, saved := send(http.MethodPut, "/"+id, body)
		if response.Code != http.StatusOK {
			t.Fatalf("%d %s", response.Code, response.Body)
		}
		return saved
	}
	made := func(name, more string) string {
		_, saved := send(http.MethodPost, "", `{"name":"`+name+`","every":"day","at":"07:00",`+more+`"export":`+viewOf(`"region"`, "")+`}`)
		return saved.ID
	}
	update := `{"name":"P25 by Region - Daily","export":` + viewOf(`"region"`, "") + `}`
	suggested, typed := made("Median by Region - Daily", `"autoName":true,`), made("Board pack", "")
	if saved := put(suggested+"/request", update); saved.Name != "P25 by Region - Daily" || !saved.AutoName {
		t.Errorf("a suggested name follows: %+v", saved)
	}
	if saved := put(typed+"/request", update); saved.Name != "Board pack" {
		t.Errorf("a typed name stays: %q", saved.Name)
	}
	if saved := put(suggested+"/timing", `{"name":"P25 by Region - Weekdays","every":"weekday","at":"07:00","autoName":true}`); !saved.AutoName {
		t.Errorf("suggested again with its times: %+v", saved)
	}
	if saved := put(suggested+"/timing", `{"name":"Pay review","every":"weekday","at":"07:00"}`); saved.AutoName {
		t.Errorf("typed now: %+v", saved)
	}
	if saved := put(suggested+"/request", update); saved.Name != "Pay review" {
		t.Errorf("a name typed later stays: %q", saved.Name)
	}
}

// hr (round 35): one restriction put two "Schedule changed" events in the log,
// the second saying that nothing changed.
func TestTakingAColumnOutIsLoggedOnce(t *testing.T) {
	for _, whole := range []bool{false, true} {
		one := newHostedWorld().instance(t)
		view := func(columns, more string) string {
			return `{"source":"` + targetsSource + `","format":"xlsx","columns":[` + columns + `]` + more + `}`
		}
		id := madeSchedule(t, one, scheduleOf(view(`"region","target_sales"`, ""))).ID
		changes := func() []model.AuditEvent {
			return readAudit(t, one.handler, "carla", "?action="+model.AuditScheduleChange).Events
		}
		restrict := func(body string) {
			t.Helper()
			if response := do(one.handler, "ana", http.MethodPut, "/api/v1/export-schedules/restrictions", `{"source":"`+targetsSource+`",`+body+`}`); response.Code != http.StatusNoContent {
				t.Fatalf("restrict: %d %s", response.Code, response.Body)
			}
			one.settle()
		}
		out, said := `{"leftOut":{"source":"`+targetsSource+`","column":"target_sales"},`, "taken out because it was restricted: target_sales"
		if whole {
			out += `"whole":true,"export":{}}`
		} else {
			out += `"export":` + view(`"region"`, `,"restrictedColumns":["target_sales"],"restrictedLeftOut":1`) + `}`
		}
		change(t, one, id, "/request", out, http.StatusOK)
		restrict(`"restrict":["target_sales"]`)
		if got := changes(); len(got) != 1 || !strings.Contains(got[0].Detail, said) || strings.Contains(got[0].Detail, "goes on sending it") {
			t.Fatalf("held back %v: %+v", whole, got)
		}
		kept := one.list(t, "ana").Schedules[0].LeftOut
		if kept == nil || !slices.Contains(kept.Request.RestrictedColumns, "target_sales") {
			t.Fatalf("the kept copy knows of the restriction: %+v", kept)
		}
		restrict(`"restrict":["target_transactions"]`)
		if got, want := len(changes()), map[bool]int{false: 2, true: 1}[whole]; got != want {
			t.Fatalf("held back %v: another column is news only to a file that is sent: %d", whole, got)
		}
	}
}
