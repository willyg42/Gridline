package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"mime"
	"mime/multipart"
	"net/http"
	"net/mail"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// steward and hr (round 31): files and emails said a restricted column was
// left out while showing it as a pivot's value, a copy or a filter's figure.

const (
	targets = `"source":"DEMO.PUBLIC.SALES_TARGETS"`
	// secret is a figure of the restricted column: in no file, record or email.
	secret     = "35123456789"
	bandColumn = `{"key":"__calculated__copy","name":"Txn copy","expression":"=[Target transactions]*1","type":"number"},{"key":"__calculated__band","name":"Txn band","expression":"=IF([Txn copy]>` + secret + `,\"High\",\"Low\")","type":"text"}`
	restricts  = `"restrictedLeftOut":2,"restrictedColumns":["target_transactions","target_sales"]`
	onlySecret = `"filters":[{"column":"target_transactions","operator":"greater_than","value":"` + secret + `"}]`
	secretTxns = "Target transactions filter (value not kept)"
)

// recordsOf reads the Provenance of each sheet of a workbook, all of them in
// one map, and every part of the file as one text.
func recordsOf(t *testing.T, data []byte) (map[string]string, string) {
	t.Helper()
	record, all := map[string]string{}, ""
	for name, part := range sheetsOf(t, data) {
		all += part
		if strings.HasPrefix(name, "xl/worksheets/") && strings.Contains(part, "Exported at (UTC)") {
			// A pack's record has each sheet's lines under one another.
			for _, row := range strings.Split(part, "<row>")[1:] {
				if cells := strings.Split(row, `<t xml:space="preserve">`); len(cells) > 2 {
					item, _, _ := strings.Cut(cells[1], "</t>")
					value, _, _ := strings.Cut(cells[2], "</t>")
					record[item] = strings.TrimPrefix(record[item]+"\n"+value, "\n")
				}
			}
		}
	}
	return record, all
}

func TestAFileSaysHowItUsesARestrictedColumn(t *testing.T) {
	for name, test := range map[string]struct{ body, uses, left string }{
		"none of them": {targets + `,"columns":["region"]`, "", "2: Target transactions, Target sales"},
		"a pivot's value": {`"pivot":{` + targets + `,"rows":["region"],"columns":[],"measures":[{"function":"sum","column":"target_transactions"}]}`,
			"Target transactions (shown as Sum of Target transactions)", "1: Target sales"},
		"a pivot's named value": {`"pivot":{` + targets + `,"rows":["region"],"columns":[],"measures":[{"function":"sum","column":"target_transactions"}]},"measureNames":["Guests"]`,
			"Target transactions (shown as Guests)", "1: Target sales"},
		"a ratio's divisor": {`"pivot":{` + targets + `,"rows":["region"],"columns":[],"measures":[{"function":"ratio","column":"target_sales","denominator":"target_transactions"}]},"measureNames":["Per guest"]`,
			"Target sales (shown as Per guest), Target transactions (shown as Per guest)", ""},
		"a pivot's row field": {`"pivot":{` + targets + `,"rows":["target_transactions"],"columns":[],"measures":[{"function":"count"}]}`,
			"Target transactions (its own values are in the file)", "1: Target sales"},
		"a pivot's filter": {`"pivot":{` + targets + `,"rows":["region"],"columns":[],"measures":[{"function":"count"}],"pivotFilters":[{"column":"target_transactions","operator":"greater_than","value":"1"}]}`,
			"Target transactions (the rows are filtered by it)", "1: Target sales"},
		"a value's condition": {`"pivot":{` + targets + `,"rows":["region"],"columns":[],"measures":[{"function":"count","when":{"column":"target_transactions","operator":"greater_than","value":"` + secret + `"}}]}`,
			"Target transactions (read to work out this pivot)", "1: Target sales"},
		"a compared table's value": {`"pivot":{"source":"` + demoSource + `","rows":["region"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}]},"restrictedCompared":["target_sales"],"pivotOptions":{"values":[{"measure":0,"name":"Sales"},{"measure":0,"name":"Attainment","kind":"percentOfValue","compareTo":1}],"compare":{` + targets + `,"rows":["region"],"columns":[],"measures":[{"function":"sum","column":"target_sales"}]}}`,
			"Target sales from SALES_TARGETS (shown as Attainment)", "none of its own"},
		"a view's filter":   {targets + `,"columns":["region"],` + onlySecret, "Target transactions (the rows are filtered by it)", "1: Target sales"},
		"a view's sort":     {targets + `,"columns":["region"],"sort":"target_transactions"`, "Target transactions (the rows are sorted by it)", "1: Target sales"},
		"a copy":            {targets + `,"columns":["region","__calculated__copy"],"calculatedColumns":[` + bandColumn + `]`, "Target transactions (shown as Txn copy)", "1: Target sales"},
		"a copy of a copy":  {targets + `,"columns":["region","__calculated__band"],"calculatedColumns":[` + bandColumn + `]`, "Target transactions (shown as Txn band)", "1: Target sales"},
		"a pivot by a band": {`"pivot":{` + targets + `,"rows":["__calculated__band"],"columns":[],"measures":[{"function":"count"}],"calculatedColumns":[` + bandColumn + `]}`, "Target transactions (shown as Txn band)", "1: Target sales"},
		"filtered by a copy": {targets + `,"columns":["region"],"calculatedColumns":[` + bandColumn + `],"filters":[{"column":"__calculated__copy","operator":"greater_than","value":"` + secret + `"}]`,
			"Target transactions (the rows are filtered by it)", "1: Target sales"},
	} {
		t.Run(name, func(t *testing.T) {
			handler := identityApp().routes()
			restricted := restricts
			if strings.Contains(name, "compared") {
				restricted = `"restrictedColumns":[]`
			}
			code, created, text := createExport(handler, "ana", `{"format":"xlsx","fileName":"F",`+test.body+`,`+restricted+`}`)
			if code != http.StatusCreated {
				t.Fatalf("%d %s", code, text)
			}
			download := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
			record, all := recordsOf(t, download.Body.Bytes())
			if record["Uses restricted columns"] != test.uses {
				t.Errorf("uses %q, want %q", record["Uses restricted columns"], test.uses)
			}
			left, _, _ := strings.Cut(record["Restricted columns left out"], ", restricted in the workbook")
			if want := strings.TrimPrefix(test.left, "none of its own"); left != want {
				t.Errorf("left out %q, want %q", left, want)
			}
			if strings.Contains(all, secret) || strings.Contains(text, secret) {
				t.Error("the restricted column's figure is in the file or its record")
			}
		})
	}
}

// scheduleBench runs schedules against the demo and a mail server.
type scheduleBench struct {
	t       *testing.T
	dir     string
	mail    *fakeMailServer
	runtime Runtime
}

func newScheduleBench(t *testing.T) *scheduleBench {
	bench := &scheduleBench{t: t, dir: t.TempDir(), mail: startFakeMailServer(t)}
	bench.start()
	t.Cleanup(func() { bench.runtime.Close() })
	bench.send(http.MethodPut, "/api/v1/mail-server", `{"host":"127.0.0.1","port":`+strconv.Itoa(bench.mail.port())+`,"security":"none","from":"reports@example.com"}`)
	return bench
}

func (bench *scheduleBench) start() {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	bench.runtime = NewRuntime(demo.Provider{}, "demo", false, nil, logger, WithExportSchedules(bench.path(), filepath.Join(bench.dir, "files")), WithMailServer(filepath.Join(bench.dir, "mail.json"), nil))
}

func (bench *scheduleBench) path() string { return filepath.Join(bench.dir, "schedules.json") }

func (bench *scheduleBench) send(method, path, body string) string {
	bench.t.Helper()
	response := do(bench.runtime.Handler, "", method, path, body)
	if response.Code >= 300 {
		bench.t.Fatalf("%s %s: %d %s", method, path, response.Code, response.Body)
	}
	return response.Body.String()
}

func (bench *scheduleBench) list() scheduleList {
	bench.t.Helper()
	var listed scheduleList
	if err := json.Unmarshal([]byte(bench.send(http.MethodGet, "/api/v1/export-schedules", "")), &listed); err != nil {
		bench.t.Fatal(err)
	}
	return listed
}

func (bench *scheduleBench) create(export string) string {
	bench.t.Helper()
	var schedule exportSchedule
	if err := json.Unmarshal([]byte(bench.send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Pack","every":"week","weekday":1,"at":"07:00","emailTo":["ana@example.com"],"export":{"format":"xlsx",`+export+`}}`)), &schedule); err != nil {
		bench.t.Fatal(err)
	}
	return schedule.ID
}

// run writes the one schedule's file and gives the file and the message.
func (bench *scheduleBench) run(id string) (file []byte, message string) {
	bench.t.Helper()
	bench.send(http.MethodPost, "/api/v1/export-schedules/"+id+"/run", "")
	for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		schedule := bench.list().Schedules[0]
		if schedule.LastOutcome == "" || schedule.LastEmailed == "" {
			continue
		}
		data, err := os.ReadFile(filepath.Join(bench.dir, "files", schedule.LastFile))
		if err != nil {
			bench.t.Fatalf("%q: %v", schedule.LastOutcome, err)
		}
		_, _, _, messages := bench.mail.received()
		parsed, err := mail.ReadMessage(strings.NewReader(messages[len(messages)-1]))
		if err != nil {
			bench.t.Fatal(err)
		}
		_, params, _ := mime.ParseMediaType(parsed.Header.Get("Content-Type"))
		part, err := multipart.NewReader(parsed.Body, params["boundary"]).NextPart()
		if err != nil {
			bench.t.Fatal(err)
		}
		text, _ := io.ReadAll(part)
		return data, strings.NewReplacer("=\r\n", "", "=3D", "=").Replace(string(text))
	}
	bench.t.Fatal("the schedule did not run")
	return nil, ""
}

const (
	restrictTxns = `{` + targets + `,"restrict":["target_transactions"]}`
	pivotOfTxns  = `"pivot":{` + targets + `,"rows":["region"],"columns":[],"measures":[{"function":"sum","column":"target_transactions"}]}`
	viewBySecret = targets + `,"columns":["region","month"],"sort":"target_transactions","calculatedColumns":[` + bandColumn + `],` + onlySecret
)

// A pack made before a column was restricted, as an earlier version kept it:
// its card, email and every sheet's record say what it uses of it.
func TestAScheduleFromBeforeARestrictionSaysWhatItUses(t *testing.T) {
	bench := newScheduleBench(t)
	id := bench.create(viewBySecret)
	bench.send(http.MethodPost, "/api/v1/export-schedules/"+id+"/sheets", `{"sheet":"By region","export":{"format":"xlsx",`+pivotOfTxns+`}}`)
	bench.send(http.MethodPut, "/api/v1/export-schedules/restrictions", restrictTxns)
	// Kept across a restart.
	bench.runtime.Close()
	bench.start()
	schedule := bench.list().Schedules[0]
	if len(schedule.Restricted) != 2 {
		t.Fatalf("the card is told of both parts: %+v", schedule.Restricted)
	}
	if use := schedule.Restricted[0].Uses[0]; use.Column != "target_transactions" || !use.Filtered || !use.Sorted || use.Own {
		t.Errorf("the view's use: %+v", use)
	}
	if part := schedule.Restricted[1]; part.Sheet != "By region" || len(part.Uses[0].ShownAs) != 1 {
		t.Errorf("the pivot's use: %+v", part)
	}
	data, message := bench.run(id)
	record, all := recordsOf(t, data)
	if strings.Contains(all, secret) || strings.Contains(message, secret) {
		t.Errorf("the filter's figure travels: %q", message)
	}
	if left := record["Restricted columns left out"]; left != "" || strings.Contains(strings.ToLower(message), "left out: target") {
		t.Errorf("claimed left out: %q %q", left, message)
	}
	for _, want := range []string{"(the rows are filtered by it; the rows are sorted by it)", "(shown as Sum of Target transactions)"} {
		if !strings.Contains(record["Uses restricted columns"], want) || !strings.Contains(message, want) {
			t.Errorf("%q is not in the record %q or the message %q", want, record["Uses restricted columns"], message)
		}
	}
	if !strings.Contains(record["Filter"]+record["Filter 1"], secretTxns) || !strings.Contains(message, secretTxns) {
		t.Errorf("the filter is named without its value: %v %q", record, message)
	}
	// Columns that are not in the file are not listed in its record.
	if text := record["Calculated column Txn band"]; text != "" {
		t.Errorf("Txn band is not in the file: %q", text)
	}
	// Lifted, everything is told again.
	bench.send(http.MethodPut, "/api/v1/export-schedules/restrictions", `{`+targets+`,"lift":["target_transactions"]}`)
	if schedule := bench.list().Schedules[0]; len(schedule.Restricted) != 0 || schedule.Request.RestrictedColumns != nil && len(schedule.Request.RestrictedColumns) > 0 {
		t.Errorf("lifted: %+v", schedule.Restricted)
	}
}

// A view goes on sending a column restricted since, until it is taken out,
// and says so; a column restricted first is never written.
func TestAViewScheduledBeforeARestrictionKeepsItsColumnAndSaysSo(t *testing.T) {
	bench := newScheduleBench(t)
	id := bench.create(targets + `,"columns":["region","target_transactions","target_sales"],"restrictedLeftOut":1,"restrictedColumns":["target_sales"]`)
	bench.send(http.MethodPut, "/api/v1/export-schedules/restrictions", restrictTxns)
	data, message := bench.run(id)
	record, _ := recordsOf(t, data)
	if record["Columns"] != "Region, Target transactions" {
		t.Errorf("columns %q", record["Columns"])
	}
	if want := "Uses restricted columns: Target transactions (its own values are in the file).\r\nLeft out: Target sales (restricted)."; !strings.Contains(message, want) {
		t.Errorf("the message: %q", message)
	}
}

// A pack names the left-out columns of the sheets that left them out.
func TestAPackNamesEachSheetsRestrictedColumns(t *testing.T) {
	bench := newScheduleBench(t)
	id := bench.create(targets + `,"columns":["region","month"]`)
	bench.send(http.MethodPost, "/api/v1/export-schedules/"+id+"/sheets", `{"sheet":"Targets","export":{"format":"xlsx",`+targets+`,"columns":["region"],`+restricts+`}}`)
	data, message := bench.run(id)
	record, _ := recordsOf(t, data)
	if !strings.HasPrefix(record["Restricted columns left out"], "2: Target transactions, Target sales") {
		t.Errorf("the record: %q", record["Restricted columns left out"])
	}
	if !strings.Contains(message, "Targets: left out: Target transactions, Target sales (restricted).") {
		t.Errorf("the message: %q", message)
	}
}

// What is kept of a deleted schedule is its runs, not its filters' values,
// and those an earlier version kept are dropped when the list is read.
func TestADeletedSchedulesHistoryKeepsNoFilterValue(t *testing.T) {
	bench := newScheduleBench(t)
	id := bench.create(viewBySecret)
	bench.run(id)
	bench.send(http.MethodDelete, "/api/v1/export-schedules/"+id, "")
	files, _ := filepath.Glob(filepath.Join(bench.dir, "*.json"))
	history := ""
	for _, file := range files {
		data, _ := os.ReadFile(file)
		if strings.Contains(string(data), secret) {
			t.Errorf("%s keeps the filter's value", filepath.Base(file))
		}
		if strings.Contains(string(data), `"deleted"`) {
			history = file
		}
	}
	if history == "" {
		t.Fatal("the deleted schedule's runs are kept")
	}
	bench.runtime.Close()
	var ended []map[string]any
	data, _ := os.ReadFile(history)
	if err := json.Unmarshal(data, &ended); err != nil {
		t.Fatal(err)
	}
	var request map[string]any
	_ = json.Unmarshal([]byte(`{"format":"xlsx",`+viewBySecret+`}`), &request)
	ended[0]["request"] = request
	data, _ = json.Marshal(ended)
	if err := os.WriteFile(history, data, 0o600); err != nil {
		t.Fatal(err)
	}
	bench.start()
	if data, _ = os.ReadFile(history); strings.Contains(string(data), secret) || !strings.Contains(string(data), "SALES_TARGETS") {
		t.Errorf("an earlier version's history: %s", data)
	}
}

func TestALargeExportsRecordKeepsNoRestrictedValue(t *testing.T) {
	spec := model.QuerySpec{Source: "DB.S.PAY", Columns: []string{"REGION"}, Filters: []model.Filter{{Column: "PAY", Operator: "greater_than", Value: secret}}}
	note := recordNote("f", stagedRecordLines(model.StagedExport{Format: "csv", Spec: spec, RestrictedColumns: []string{"PAY", "BONUS"}}, "ana", ""))
	if strings.Contains(note, secret) || !strings.Contains(note, "PAY (the rows are filtered by it)") || strings.Contains(note, "2, restricted") {
		t.Errorf("the note: %s", note)
	}
}

func TestAHeadingDoesNotTellARestrictedConditionsValue(t *testing.T) {
	when := &model.Filter{Column: "pay", Operator: "greater_than", Value: "90000"}
	ticket := withoutRestrictedValues(model.ExportTicket{
		Labels: map[string]string{"pay": "Pay", "sales": "Sales"}, RestrictedColumns: []string{"pay"},
		Pivot:        &model.PivotSpec{Source: "S", Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "sales", When: when}, {Function: "count"}}},
		MeasureNames: []string{"Sum of Sales where Pay is greater than 90,000", "People"},
		PivotOptions: model.PivotExportOptions{Values: []model.PivotExportValue{{Measure: 0, Name: "Over 90,000"}, {Measure: 1, Name: "People"}}, Chart: &model.PivotExportChart{Title: "Sales over 90,000"}},
	})
	if got, want := ticket.MeasureNames[0], "Sum of Sales where Pay filter (value not kept)"; got != want || ticket.MeasureNames[1] != "People" {
		t.Errorf("the names: %q", ticket.MeasureNames)
	}
	if values := ticket.PivotOptions.Values; strings.Contains(values[0].Name, "90") || values[1].Name != "People" || strings.Contains(ticket.PivotOptions.Chart.Title, "90") {
		t.Errorf("the headings: %+v %q", values, ticket.PivotOptions.Chart.Title)
	}
}
