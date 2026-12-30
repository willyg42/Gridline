package server

import (
	"encoding/csv"
	"encoding/json"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

const targetsSource = "DEMO.PUBLIC.SALES_TARGETS"

// copyExport sends a calculated copy of a restricted column.
const copyExport = `{"source":"` + targetsSource + `","format":"csv","columns":["region","month","__calculated__c1"],"calculatedColumns":[{"key":"__calculated__c1","name":"Txn copy","expression":"=[Target transactions]*1","type":"number"}],` +
	`"restrictedColumns":["target_transactions"],"restrictedLeftOut":1,"restrictedChosen":["__calculated__c1","month"],"filters":[{"column":"region","operator":"equals","value":"Zanzibar"}]}`

func latest(t *testing.T, instance *hostedInstance, action string) model.AuditEvent {
	t.Helper()
	events := readAudit(t, instance.handler, "carla", "?action="+action).Events
	if len(events) == 0 {
		t.Fatalf("no event %s", action)
	}
	return events[0]
}

func madeSchedule(t *testing.T, instance *hostedInstance, body string) exportSchedule {
	t.Helper()
	response := do(instance.handler, "ana", http.MethodPost, "/api/v1/export-schedules", body)
	var schedule exportSchedule
	if err := json.Unmarshal(response.Body.Bytes(), &schedule); err != nil || response.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", response.Code, response.Body.String())
	}
	instance.settle()
	return schedule
}

func change(t *testing.T, instance *hostedInstance, id, path, body string, want int) string {
	t.Helper()
	response := do(instance.handler, "ana", http.MethodPut, "/api/v1/export-schedules/"+id+path, body)
	if response.Code != want {
		t.Fatalf("%s: %d %s", path, response.Code, response.Body.String())
	}
	instance.settle()
	return response.Body.String()
}

func scheduleOf(export string) string {
	return `{"name":"Morning","every":"day","at":"07:30","zone":"America/Chicago","emailTo":["jo@example.com"],"export":` + export + `}`
}

func TestTheLogSaysWhichRestrictedColumnsAScheduleSends(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	schedule := madeSchedule(t, one, scheduleOf(copyExport))
	want := "target_transactions: Txn copy is built from it; the person was asked and chose to send it too"
	created := latest(t, one, model.AuditScheduleCreate)
	if !slices.Equal(created.Restricted, []string{want}) || !slices.Contains(created.Columns, "Txn copy (calculated)") {
		t.Fatalf("created = %+v", created)
	}
	if !slices.Equal(schedule.Request.RestrictedChosen, []string{"__calculated__c1"}) {
		t.Fatalf("only what was chosen and is restricted is kept: %v", schedule.Request.RestrictedChosen)
	}
	world.clock.add(untilDue)
	one.hosted.tick()
	one.settle()
	for _, action := range []string{model.AuditScheduleSend, model.AuditScheduleRun} {
		if event := latest(t, one, action); !slices.Equal(event.Restricted, []string{want}) || !strings.HasPrefix(event.Detail, "Due every day at 07:30 America/Chicago. File of rows as csv; filtered by region") {
			t.Fatalf("%s = %+v", action, event)
		}
	}
	if response := do(one.handler, "ana", http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", ""); response.Code != http.StatusAccepted {
		t.Fatalf("run now: %d %s", response.Code, response.Body.String())
	}
	one.settle()
	if event := latest(t, one, model.AuditScheduleRun); !strings.HasPrefix(event.Detail, "Run now. ") {
		t.Fatalf("run now = %+v", event)
	}
	// The choice holds for a later version of the export that was not asked about again.
	change(t, one, schedule.ID, "/request", `{"export":`+strings.NewReplacer(`"restrictedChosen":["__calculated__c1","month"],`, "", `"region","month",`, `"region",`).Replace(copyExport)+`}`, http.StatusOK)
	if event := latest(t, one, model.AuditScheduleChange); !slices.Equal(event.Restricted, []string{want}) || !strings.Contains(event.Detail, "month") {
		t.Fatalf("changed = %+v", event)
	}
	// A reviewer's pause of it, and its owner's resuming, are found with them.
	if response := do(one.handler, "carla", http.MethodPost, "/api/v1/audit/schedules/"+schedule.ID+"/pause", `{"reason":"Not agreed"}`); response.Code != http.StatusNoContent {
		t.Fatalf("pause: %d %s", response.Code, response.Body.String())
	}
	change(t, one, schedule.ID, "/paused", `{"paused":false,"pausedBy":"carla"}`, http.StatusOK)
	found := map[string]bool{}
	for _, event := range readAudit(t, one.handler, "carla", "?restricted=1").Events {
		if len(event.Restricted) == 0 {
			t.Fatalf("filtered = %+v", event)
		}
		if event.Action == model.AuditSchedulePause || event.Action == model.AuditScheduleResume {
			found[event.Action+" "+event.Person] = slices.Equal(event.Restricted, []string{want})
		}
	}
	if !found[model.AuditSchedulePause+" carla"] || !found[model.AuditScheduleResume+" ana"] {
		t.Fatalf("the pause and the resuming: %v", found)
	}
	whole, _ := json.Marshal(readAudit(t, one.handler, "carla", "").Events)
	for _, secret := range []string{"Zanzibar", "__calculated__", "*1"} {
		if strings.Contains(string(whole), secret) {
			t.Fatalf("the log holds %q: %s", secret, whole)
		}
	}
}

func TestAColumnRestrictedAndLeftInAScheduleIsSaidSo(t *testing.T) {
	one := newHostedWorld().instance(t)
	madeSchedule(t, one, scheduleOf(`{"source":"`+targetsSource+`","format":"csv","columns":["region","target_transactions"]}`))
	restrict := func(body string) {
		if response := do(one.handler, "ana", http.MethodPut, "/api/v1/export-schedules/restrictions", body); response.Code != http.StatusNoContent {
			t.Fatalf("restrict: %d %s", response.Code, response.Body.String())
		}
		one.settle()
	}
	restrict(`{"source":"` + targetsSource + `","restrict":["target_transactions"]}`)
	event := latest(t, one, model.AuditScheduleChange)
	if event.Detail != "Changed: target_transactions was restricted and left in this schedule, which goes on sending it (its own values are in the file)" ||
		!slices.Equal(event.Restricted, []string{"target_transactions: its own values are in the file; it was left in the schedule when it was restricted"}) {
		t.Fatalf("left in = %+v", event)
	}
	restrict(`{"source":"` + targetsSource + `","restrict":["target_sales"]}`)
	if event := latest(t, one, model.AuditScheduleChange); event.Detail != "Changed: target_sales is restricted; this schedule does not send it" {
		t.Fatalf("not in it = %+v", event)
	}
	restrict(`{"source":"` + targetsSource + `","lift":["target_transactions"]}`)
	if event := latest(t, one, model.AuditScheduleChange); event.Detail != "Changed: target_transactions is no longer restricted" || len(event.Restricted) != 0 {
		t.Fatalf("lifted = %+v", event)
	}
}

func TestAChangedScheduleSaysFromWhatToWhat(t *testing.T) {
	one := newHostedWorld().instance(t)
	id := madeSchedule(t, one, scheduleOf(copyExport)).ID
	detail := func() string { return latest(t, one, model.AuditScheduleChange).Detail }
	change(t, one, id, "/email", `{"to":["sam@example.com"],"intro":"Secret words"}`, http.StatusOK)
	if got := detail(); got != "Changed: recipients added: sam@example.com; recipients removed: jo@example.com; the message (its text is not recorded)" {
		t.Fatal(got)
	}
	change(t, one, id, "/timing", `{"name":"Evening","every":"week","weekday":1,"at":"18:00"}`, http.StatusOK)
	if got := detail(); got != "Changed: name: from Morning to Evening; time: from every day at 07:30 America/Chicago to every Monday at 18:00 America/Chicago" {
		t.Fatal(got)
	}
	change(t, one, id, "/request", `{"export":{"source":"`+targetsSource+`","format":"csv","columns":["region","target_sales"],"sort":"region","direction":"desc","filters":[{"column":"region","operator":"equals","value":"Atlantis"},{"column":"month","operator":"is_not_blank"}]}}`, http.StatusOK)
	want := "Changed: columns added: target_sales; columns no longer sent: month, Txn copy (calculated); now filtered by month; a different filter on region; the order of the rows; target_transactions is no longer restricted"
	if got := detail(); got != want {
		t.Fatal(got)
	}
	change(t, one, id, "/request", `{"export":`+smallExport+`}`, http.StatusOK)
	if got := detail(); !strings.HasPrefix(got, "Changed: table: from "+targetsSource+" to "+demoSource+"; now a pivot instead of rows") {
		t.Fatal(got)
	}
}

func TestExportChangesNameThePartsOfAPivotAndNoValue(t *testing.T) {
	pivot := func(change func(*exportRequest)) exportRequest {
		request := exportRequest{Format: "xlsx", Pivot: &model.PivotSpec{Source: "T", Rows: []string{"region"}, Columns: []string{"month@quarter"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "pay", When: &model.Filter{Column: "grade", Operator: "equals", Value: "90000"}}}}}
		change(&request)
		return request
	}
	before := pivot(func(*exportRequest) {})
	for want, change := range map[string]func(*exportRequest){
		"a different filter on grade (in a value)": func(request *exportRequest) { request.Pivot.Measures[0].When.Value = "80000" },
		"which fields are rows and which are columns": func(request *exportRequest) {
			request.Pivot.Rows, request.Pivot.Columns = request.Pivot.Columns, request.Pivot.Rows
		},
		"how the values are worked out": func(request *exportRequest) { request.Pivot.Measures[0].Function = "average" },
		"which of its rows it keeps":    func(request *exportRequest) { request.Pivot.RowRule = &model.PivotRowRule{} },
		"which periods it keeps":        func(request *exportRequest) { request.PivotOptions.WholePeriods = true },
		"how the pivot is laid out":     func(request *exportRequest) { request.MeasureNames = []string{"Pay is 90000"} },
		"columns added: bonus from B": func(request *exportRequest) {
			request.PivotOptions.Compare = &model.PivotSpec{Source: "A.B", Measures: []model.AggregateMeasure{{Function: "sum", Column: "bonus"}}}
		},
		"now narrowed by a search":    func(request *exportRequest) { request.Pivot.Search = "Ana" },
		"file type: from xlsx to csv": func(request *exportRequest) { request.Format = "csv" },
	} {
		if got := strings.Join(exportChanges(before, pivot(change)), "; "); !strings.Contains(got, want) || strings.Contains(got, "0000") || strings.Contains(got, "Ana") {
			t.Errorf("%q, want %q", got, want)
		}
	}
}

func TestSheetsAddedAndRemovedAreNamed(t *testing.T) {
	sheet := func(name, column string) scheduleSheet {
		return scheduleSheet{Name: name, Request: exportRequest{QuerySpec: model.QuerySpec{Source: "T", Columns: []string{column}}, Format: "xlsx"}}
	}
	one := exportSchedule{Sheet: "First", Request: sheet("", "a").Request, Sheets: []scheduleSheet{sheet("Pay", "pay"), sheet("Areas", "area")}}
	two := one
	two.Sheets = one.Sheets[1:]
	if got := scheduleExportChanges(one, two); !slices.Equal(got, []string{"sheet removed: Pay"}) {
		t.Fatal(got)
	}
	three := two
	three.Sheets = append(slices.Clone(two.Sheets), sheet("Pay", "pay"))
	if got := scheduleExportChanges(two, three); !slices.Equal(got, []string{"sheet added: Pay (rows as xlsx) with pay"}) {
		t.Fatal(got)
	}
	four := two
	four.Sheets = []scheduleSheet{sheet("Areas", "zone")}
	if got := scheduleExportChanges(two, four); !slices.Equal(got, []string{"in sheet Areas, columns added: zone", "columns no longer sent: area"}) {
		t.Fatal(got)
	}
}

func TestAnAddressOutsideTheDomainsIsRecordedAsRefused(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	refused := strings.Replace(hostedBody(""), "jo@example.com", "jo@elsewhere.test", 1)
	if response := do(one.handler, "ana", http.MethodPost, "/api/v1/export-schedules", refused); response.Code != http.StatusBadRequest {
		t.Fatalf("create: %d", response.Code)
	}
	event := latest(t, one, model.AuditSendRefuse)
	if event.Person != "ana" || event.Subject != "Morning" || !slices.Equal(event.People, []string{"jo@elsewhere.test"}) || !strings.Contains(event.Detail, "example.com") {
		t.Fatalf("refused = %+v", event)
	}
	schedule := one.create(t, "ana")
	change(t, one, schedule.ID, "/email", `{"to":["sam@elsewhere.test"]}`, http.StatusBadRequest)
	if event := latest(t, one, model.AuditSendRefuse); event.SubjectID != schedule.ID || !slices.Equal(event.People, []string{"sam@elsewhere.test"}) {
		t.Fatalf("refused change = %+v", event)
	}
	// The domains allowed change after it was saved.
	one.hosted.app.mail.operator.domains = []string{"other.test"}
	world.clock.add(untilDue)
	one.hosted.tick()
	one.settle()
	if event := latest(t, one, model.AuditSendRefuse); len(world.messages()) != 0 || !slices.Equal(event.People, []string{"jo@example.com"}) {
		t.Fatalf("refused send = %+v", event)
	}
	if run := latest(t, one, model.AuditScheduleRun); len(run.People) != 0 || !strings.Contains(run.Outcome, "Not emailed") {
		t.Fatalf("run = %+v", run)
	}
}

func TestTheLogIsTakenAsAFileThatIsItselfRecorded(t *testing.T) {
	world := newHostedWorld()
	one := world.instance(t)
	body := strings.Replace(hostedBody(""), "Morning", "=HYPERLINK(1)", 1)
	madeSchedule(t, one, body)
	world.clock.add(1)
	do(one.handler, "ben", http.MethodPost, "/api/v1/export-schedules", hostedBody(""))
	one.settle()
	response := do(one.handler, "carla", http.MethodPost, "/api/v1/audit/file?person=an&action="+model.AuditScheduleCreate, "")
	if response.Code != http.StatusOK || response.Header().Get("X-Gridline-Events") != "1" || !strings.Contains(response.Header().Get("Content-Disposition"), ".csv") {
		t.Fatalf("file: %d %v", response.Code, response.Header())
	}
	lines, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(response.Body.String(), "\ufeff"))).ReadAll()
	if err != nil || len(lines) != 2 || lines[1][1] != "ana" || lines[1][2] != "Schedule created" || lines[1][3] != "'=HYPERLINK(1)" {
		t.Fatalf("lines = %q, %v", lines, err)
	}
	event := latest(t, one, model.AuditLogFile)
	if event.Person != "carla" || *event.Rows != 1 || event.Detail != "CSV file of events, filtered by a person, Schedule created" {
		t.Fatalf("recorded = %+v", event)
	}
	// Anyone else takes their own events only.
	own := do(one.handler, "ben", http.MethodPost, "/api/v1/audit/file", "").Body.String()
	if strings.Contains(own, "HYPERLINK") || !strings.Contains(own, "Morning") {
		t.Fatalf("ben's file = %s", own)
	}
	world.audit.broken = true
	if response := do(one.handler, "carla", http.MethodPost, "/api/v1/audit/file", ""); response.Code != http.StatusServiceUnavailable {
		t.Fatalf("a file that cannot be recorded is not given: %d", response.Code)
	}
}

func TestAReviewerHoldsBackASchedule(t *testing.T) {
	world := newHostedWorld()
	one, two := world.instance(t), world.instance(t)
	schedule := one.create(t, "ana")
	pause := "/api/v1/audit/schedules/" + schedule.ID + "/pause"
	if response := do(two.handler, "ben", http.MethodPost, pause, ""); response.Code != http.StatusForbidden {
		t.Fatalf("ben: %d", response.Code)
	}
	if response := do(two.handler, "carla", http.MethodPost, pause, `{"reason":"`+strings.Repeat("a", 301)+`"}`); response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "300") {
		t.Fatalf("a long reason: %d %s", response.Code, response.Body.String())
	}
	if response := do(two.handler, "carla", http.MethodPost, pause, `{"reason":" It goes to <b>a vendor</b>\nwe left\u202e "}`); response.Code != http.StatusNoContent {
		t.Fatalf("carla: %d %s", response.Code, response.Body.String())
	}
	if response := do(two.handler, "carla", http.MethodPost, pause, ""); response.Code != http.StatusConflict {
		t.Fatalf("twice: %d", response.Code)
	}
	world.clock.add(untilDue)
	one.hosted.tick()
	one.settle()
	if len(world.messages()) != 0 {
		t.Fatal("it was sent although a reviewer paused it")
	}
	if got := one.list(t, "ana").Schedules[0]; !got.Paused || got.PausedBy != "carla" || got.PauseReason != "It goes to <b>a vendor</b> we left" {
		t.Fatalf("its owner sees %+v", got)
	}
	if response := do(one.handler, "ana", http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", ""); response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), "carla") {
		t.Fatalf("run now: %d %s", response.Code, response.Body.String())
	}
	if event := latest(t, one, model.AuditSchedulePause); event.Person != "carla" || !strings.Contains(event.Detail, "ana's") || !strings.HasSuffix(event.Detail, "Reason: It goes to <b>a vendor</b> we left") {
		t.Fatalf("paused = %+v", event)
	}
	// A page that does not show the reviewer's pause cannot end it unseen.
	if text := change(t, one, schedule.ID, "/paused", `{"paused":false}`, http.StatusConflict); !strings.Contains(text, "carla") || !strings.Contains(text, "a vendor") {
		t.Fatalf("resumed unseen: %s", text)
	}
	change(t, one, schedule.ID, "/paused", `{"paused":false,"pausedBy":"carla"}`, http.StatusOK)
	if got := one.list(t, "ana").Schedules[0]; got.Paused || got.PausedBy != "" || got.PauseReason != "" {
		t.Fatalf("resumed: %+v", got)
	}
	if event := latest(t, one, model.AuditScheduleResume); event.Person != "ana" || !strings.HasPrefix(event.Detail, "Ended a reviewer's pause: carla") || !strings.Contains(event.Detail, "a vendor") {
		t.Fatalf("resumed = %+v", event)
	}
}

// steward (round 36): the schedule a reviewer paused was made again under
// another name, to the same address, without a word to anybody.
func TestMakingAPausedScheduleAgainAsksAndIsLinked(t *testing.T) {
	one := newHostedWorld().instance(t)
	const export = `{"source":"` + targetsSource + `","format":"csv","columns":["region","month"]}`
	paused := madeSchedule(t, one, scheduleOf(export))
	quiet := madeSchedule(t, one, strings.NewReplacer("Morning", "Quiet", "jo@example.com", "kim@example.com").Replace(scheduleOf(export)))
	if response := do(one.handler, "carla", http.MethodPost, "/api/v1/audit/schedules/"+paused.ID+"/pause", `{"reason":"The vendor left"}`); response.Code != http.StatusNoContent {
		t.Fatalf("pause: %d %s", response.Code, response.Body.String())
	}
	again := strings.NewReplacer("Morning", "Morning again", "jo@example.com", "Jo <JO@example.com>").Replace(scheduleOf(export))
	response := do(one.handler, "ana", http.MethodPost, "/api/v1/export-schedules", again)
	var answer struct{ PausedAlike []pausedAlike }
	if err := json.Unmarshal(response.Body.Bytes(), &answer); err != nil || response.Code != http.StatusConflict || len(answer.PausedAlike) != 1 {
		t.Fatalf("made again: %d %s", response.Code, response.Body.String())
	}
	if each := answer.PausedAlike[0]; each.ID != paused.ID || each.Name != "Morning" || each.PausedBy != "carla" || each.PauseReason != "The vendor left" || !slices.Equal(each.Sources, []string{targetsSource}) || !slices.Equal(each.To, []string{"JO@example.com"}) {
		t.Fatalf("what is asked: %+v", each)
	}
	if got := len(one.list(t, "ana").Schedules); got != 2 {
		t.Fatalf("%d schedules before the answer", got)
	}
	// Agreed to, it is made, and the reviewer reads which one it repeats.
	madeSchedule(t, one, strings.Replace(again, `{"name"`, `{"seenPaused":["`+paused.ID+`"],"name"`, 1))
	want := "Sends " + targetsSource + " to JO@example.com, as Morning (schedule ID " + paused.ID + ") did until carla, who reviews the audit log, paused it. Reason they gave: The vendor left. "
	if event := latest(t, one, model.AuditScheduleCreate); !strings.HasPrefix(event.Detail, want+"Runs every day") {
		t.Fatalf("created = %+v", event)
	}
	// So does an address added to one that went elsewhere.
	change(t, one, quiet.ID, "/email", `{"to":["kim@example.com","jo@example.com"]}`, http.StatusConflict)
	change(t, one, quiet.ID, "/email", `{"to":["kim@example.com","jo@example.com"],"seenPaused":["`+paused.ID+`"]}`, http.StatusOK)
	if event := latest(t, one, model.AuditScheduleChange); !strings.Contains(event.Detail, "as Morning (schedule ID "+paused.ID+") did until carla") {
		t.Fatalf("changed = %+v", event)
	}
	// Known already, a later change says nothing of it.
	change(t, one, quiet.ID, "/email", `{"to":["jo@example.com"]}`, http.StatusOK)
	if event := latest(t, one, model.AuditScheduleChange); strings.Contains(event.Detail, "did until") {
		t.Fatalf("changed again = %+v", event)
	}
	// Another address, another table, or an owner's own pause: no question.
	for _, body := range []string{
		strings.Replace(scheduleOf(export), "jo@example.com", "lee@example.com", 1),
		strings.Replace(scheduleOf(`{"source":"`+demoSource+`","format":"csv","columns":["region"]}`), "Morning", "Other table", 1),
	} {
		madeSchedule(t, one, body)
	}
}

func TestThePageAndTheFileNameActionsAlike(t *testing.T) {
	page, err := os.ReadFile("../../web/app/audit-log-model.js")
	if err != nil {
		t.Fatal(err)
	}
	named := map[string]string{}
	for _, match := range regexp.MustCompile(`(?m)^\t"([a-z.]+)": "([^"]+)",\r?$`).FindAllStringSubmatch(string(page), -1) {
		named[match[1]] = match[2]
	}
	for _, action := range model.AuditActions {
		if auditActionNames[action] == "" || named[action] != auditActionNames[action] {
			t.Errorf("%s: %q on the page, %q in the file", action, named[action], auditActionNames[action])
		}
	}
	if len(named) != len(model.AuditActions) {
		t.Errorf("the page names %d actions of %d", len(named), len(model.AuditActions))
	}
}
