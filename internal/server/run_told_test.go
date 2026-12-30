package server

import (
	"context"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// steward (round 40): a CSV run's email and record lacked the notes an Excel
// run's had, of how old the data is and which months have no rows.
func TestACSVRunSaysWhatAnExcelRunSaysOfItsData(t *testing.T) {
	for _, name := range []string{"TMPDIR", "TMP", "TEMP"} {
		t.Setenv(name, t.TempDir())
	}
	world := newHostedWorld()
	one := world.instance(t)
	pivot := `{"format":"csv","pivot":{"source":"` + demoSource + `","rows":["business_date@month"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"filters":[{"column":"restaurant","operator":"equals","value":"R1001"}],"limit":500},"pivotOptions":{"wholePeriods":true,"latestPeriods":6}}`
	response := do(one.handler, "ana", http.MethodPost, "/api/v1/export-schedules", `{"name":"Months","every":"day","at":"07:30","zone":"America/Chicago","emailTo":["jo@example.com"],"export":`+pivot+`}`)
	if response.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", response.Code, response.Body.String())
	}
	one.settle()
	world.clock.add(untilDue)
	one.hosted.tick()
	one.settle()
	sent := world.messages()
	if len(sent) != 1 {
		t.Fatalf("sent %d: %+v", len(sent), one.list(t, "ana"))
	}
	body := strings.ReplaceAll(sent[0].body, "=\r\n", "")
	for _, want := range []string{"NOTE: the data ends Oct 27, 2026", "days before this run", "No rows in", "Grand total"} {
		if !strings.Contains(strings.ToLower(body), strings.ToLower(want)) {
			t.Errorf("the message leaves out %q:\n%s", want, body)
		}
	}
}

// steward (round 40): the log listed a column restricted for everyone as sent,
// and the file's record said it was restricted in the workbook.
func TestAColumnRestrictedForEveryoneIsNotLoggedAsSent(t *testing.T) {
	app := identityApp()
	app.rules = newTableRules(&fileRuleRepository{}, nil)
	if err := app.rules.add(context.Background(), model.TableRuleChange{Source: demoSource, Column: "net_sales", Label: "Net sales", Restricted: true, By: "CARLA", At: time.Date(2026, 12, 30, 3, 54, 0, 0, time.UTC)}); err != nil {
		t.Fatal(err)
	}
	schedule := exportSchedule{Name: "Regions", Request: exportRequest{QuerySpec: model.QuerySpec{Source: demoSource, Columns: []string{"region", "net_sales"}}, Format: "csv"}}
	event := app.asRuled(scheduleEvent(model.AuditScheduleRun, schedule), schedule)
	rule := "Net sales: left out, restricted for everyone by CARLA on 2026-12-30"
	if !slices.Equal(event.Columns, []string{"region"}) || !slices.Equal(event.Restricted, []string{rule}) || !strings.Contains(event.Detail, rule) {
		t.Errorf("columns %v, restricted %v, detail %q", event.Columns, event.Restricted, event.Detail)
	}
	ticket, err := app.ruleExport(model.ExportTicket{Spec: schedule.Request.QuerySpec})
	if err != nil {
		t.Fatal(err)
	}
	ticket.Labels = map[string]string{"net_sales": "Net sales"}
	var record []string
	for _, line := range restrictedLines(ticket) {
		record = append(record, line[0]+": "+line[1])
	}
	if got := strings.Join(record, "\n"); !strings.Contains(got, "Restricted for everyone, left out: Net sales, restricted for everyone by CARLA") || strings.Contains(got, "in the workbook") {
		t.Errorf("record: %s", got)
	}
	if got := sheetRestrictedOf(ticket, "").sentences(); !slices.Equal(got, []string{"Left out: Net sales (restricted for everyone)."}) {
		t.Errorf("message: %v", got)
	}
}
