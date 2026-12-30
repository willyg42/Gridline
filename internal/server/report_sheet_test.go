package server

import (
	"archive/zip"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

const targetsTable = `{"sheet":"Targets","source":"` + targetsSource + `","columns":["region","month","target_sales","target_transactions"]}`

func reportOfCells(cells string, tables ...string) *sheetReport {
	var report sheetReport
	if err := json.Unmarshal([]byte(`{"sheet":"Summary","cells":[`+cells+`],"tables":[`+strings.Join(tables, ",")+`]}`), &report); err != nil {
		panic(err)
	}
	return &report
}

func formulaCell(cell, formula string) string {
	encoded, _ := json.Marshal(formula)
	return `{"cell":"` + cell + `","formula":` + string(encoded) + `}`
}

func TestAReportRefusesWhatTheServerCannotWorkOutNamingTheCell(t *testing.T) {
	hides := `{"sheet":"Staff","source":"` + targetsSource + `","columns":["region","target_sales"],"hidesSmallGroups":true}`
	restricted := `{"sheet":"Pay","source":"` + targetsSource + `","columns":["region","target_sales"],"restricted":["target_sales"]}`
	for formula, want := range map[string]string{
		`=Pivot!C2`:                       "not a pivot",
		`=GETPIVOTDATA("Sales",Pivot!A1)`: "GETPIVOTDATA",
		`=VLOOKUP("a",A2:B3,2,FALSE)`:     "VLOOKUP",
		`=Targets!C2`:                     "whole columns only",
		`=SUM(Targets!C2:C9)`:             "whole columns only",
		`=SUM(Targets!Z:Z)`:               "shows no column Z",
		`=Targets!C:C`:                    "on its own",
		`=COUNTIFS(A:A,"x")`:              "whole columns only",
		`=SUM(Pay!B:B)`:                   "restricted column",
		`=SUMIFS(Pay!B:B,Pay!A:A,"East")`: "restricted column",
		`=TODAY()`:                        "TODAY",
	} {
		report := reportOfCells(formulaCell("A1", `=SUM(Targets!C:C)`)+","+formulaCell("B3", formula), targetsTable, hides, restricted)
		_, err := planReport(report, true)
		if err == nil || !strings.HasPrefix(err.Error(), "cell B3 ") || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: %v, want it to name B3 and say %q", formula, err, want)
		}
	}
	// A plain total of a table whose pivot hides small groups is the whole
	// table's figure, which hides nothing.
	if _, err := planReport(reportOfCells(formulaCell("A1", `=SUM(Staff!B:B)`), hides), true); err != nil {
		t.Errorf("a plain total: %v", err)
	}
	// A condition on such a table is scheduled as the sheet shows it, hidden:
	// a new schedule behaves as one made before the hiding does.
	if _, err := planReport(reportOfCells(formulaCell("A1", `=SUMIFS(Staff!B:B,Staff!A:A,"East")`), hides), true); err != nil {
		t.Errorf("a condition on hidden groups: %v", err)
	}
	if _, err := planReport(reportOfCells(`{"cell":"A1","text":"Title"}`, targetsTable), true); err == nil || !strings.Contains(err.Error(), "no formula") {
		t.Errorf("a sheet that reads no table: %v", err)
	}
}

func TestAReportWorksOutAsTheSheetDoes(t *testing.T) {
	cells := []string{`{"cell":"A1","text":"Monthly figures"}`, `{"cell":"A2","number":10}`, `{"cell":"A3","number":4}`, `{"cell":"A4","text":"n/a"}`, `{"cell":"A5","text":"2026-01-31"}`, formulaCell("Z1", `=SUM(Targets!C:C)`)}
	want := map[string]any{
		`=A2+A3*2^2`:                          26.0,
		`=SUM(A2:A4)`:                         14.0,
		`=AVERAGE(A2:A4)`:                     7.0,
		`=COUNT(A2:A4)`:                       2.0,
		`=COUNTA(A2:A4)`:                      3.0,
		`=A4*2`:                               reportError("#VALUE!"),
		`=IFERROR(A2/0,"none")`:               "none",
		`=A2/0`:                               reportError("#DIV/0!"),
		`=ROUND(2.675,2)`:                     2.68,
		`=ROUNDUP(-1.01,1)`:                   -1.1,
		`=IF(AND(A2>A3,"a"="A"),"up","down")`: "up",
		`="Total: "&A2`:                       "Total: 10",
		`=A5+1`:                               "2026-02-01",
		`=B1`:                                 "",
		`=C13`:                                reportError("#CYCLE!"),
	}
	row := 1
	places := map[string]reportPlace{}
	for formula := range want {
		row++
		if formula == `=C13` {
			continue
		}
		places[formula] = reportPlace{row, 1}
	}
	row = 1
	for formula := range places {
		row++
		places[formula] = reportPlace{row, 1}
		cells = append(cells, formulaCell("B"+strconv.Itoa(row), formula))
	}
	cells = append(cells, formulaCell("C13", `=C14`), formulaCell("C14", `=C13`))
	places[`=C13`] = reportPlace{13, 2}
	plan, err := planReport(reportOfCells(strings.Join(cells, ","), targetsTable), true)
	if err != nil {
		t.Fatal(err)
	}
	run, err := workOut(context.Background(), demo.Provider{}, plan)
	if err != nil {
		t.Fatal(err)
	}
	for formula, place := range places {
		if got := run.cell(place); got != want[formula] {
			t.Errorf("%s: %#v, want %#v", formula, got, want[formula])
		}
	}
}

// targetsTotal is the figure Snowflake (here the demo) gives.
func targetsTotal(t *testing.T, column string, when ...model.TotalsCondition) model.Totals {
	t.Helper()
	spec := model.QuerySpec{Source: targetsSource, Columns: []string{"region", "month", "target_sales", "target_transactions"}, Limit: 250}
	if err := model.ValidateQuerySpec(&spec); err != nil {
		t.Fatal(err)
	}
	totals, err := demo.Provider{}.Totals(context.Background(), spec, model.TotalsRequest{Columns: []string{column}, When: when})
	if err != nil {
		t.Fatal(err)
	}
	return totals
}

func reportExport(format string) string {
	cells := []string{
		`{"cell":"A1","text":"Targets <monthly>","bold":true}`,
		`{"cell":"A3","text":"All"}`, `{"cell":"B3","formula":"=SUM(Targets!C:C)","code":"\"$\"#,##0.00"}`,
		`{"cell":"A4","text":"West"}`, `{"cell":"B4","formula":"=SUMIFS(Targets!C:C,Targets!A:A,A4)"}`,
		`{"cell":"A5","text":"Months"}`, `{"cell":"B5","formula":"=IFERROR(COUNTA(Targets!B:B),0)"}`,
		`{"cell":"A6","text":"Transactions"}`, `{"cell":"B6","formula":"=IFERROR(SUM(Targets!D:D),0)"}`,
	}
	return `{"format":"` + format + `","report":{"sheet":"Summary","cells":[` + strings.Join(cells, ",") + `],"tables":[` + targetsTable + `]}}`
}

func ranReport(t *testing.T, send func(method, path, body string) (string, int), id string) exportSchedule {
	t.Helper()
	if body, status := send(http.MethodPost, "/"+id+"/run", ""); status != http.StatusAccepted {
		t.Fatalf("run now: %d %s", status, body)
	}
	for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
		body, _ := send(http.MethodGet, "", "")
		var list scheduleList
		if err := json.Unmarshal([]byte(body), &list); err != nil {
			t.Fatal(err)
		}
		for _, schedule := range list.Schedules {
			if schedule.ID == id && schedule.LastOutcome != "" {
				return schedule
			}
		}
	}
	t.Fatal("the run did not end")
	return exportSchedule{}
}

func reportClient(t *testing.T) (string, func(method, path, body string) (string, int), func()) {
	dir := t.TempDir()
	folder := filepath.Join(dir, "out")
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), WithExportSchedules(filepath.Join(dir, "schedules.json"), folder))
	return folder, func(method, path, body string) (string, int) {
		response := do(runtime.Handler, "", method, "/api/v1/export-schedules"+path, body)
		return response.Body.String(), response.Code
	}, func() { runtime.Close() }
}

func TestAScheduledReportIsWorkedOutAtEachRun(t *testing.T) {
	folder, send, done := reportClient(t)
	defer done()
	body, status := send(http.MethodPost, "", `{"name":"Board","every":"day","at":"07:00","export":`+reportExport("csv")+`}`)
	if status != http.StatusCreated {
		t.Fatalf("%d %s", status, body)
	}
	var made exportSchedule
	_ = json.Unmarshal([]byte(body), &made)
	ran := ranReport(t, send, made.ID)
	if ran.LastOutcome != "Written" || ran.LastQueryID == "" {
		t.Fatalf("ran: %+v", ran)
	}
	data, err := os.ReadFile(filepath.Join(folder, ran.LastFile))
	if err != nil {
		t.Fatal(err)
	}
	all := *targetsTotal(t, "target_sales").Sum
	east := targetsTotal(t, "target_sales", model.TotalsCondition{Column: "region", Criterion: "West"})
	lines := strings.Split(strings.TrimPrefix(string(data), "\ufeff"), "\r\n")
	if lines[0] != "Targets <monthly>," || lines[1] != "," || lines[2] != "All,"+numberText(all, all, 'f') || east.Sum == nil || lines[3] != "West,"+numberText(*east.Sum, *east.Sum, 'f') {
		t.Fatalf("the sheet as it is laid out: %q (all %v)", lines, all)
	}
	record, err := os.ReadFile(filepath.Join(folder, recordFileName(ran.LastFile)))
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{targetsSource, "=SUMIFS(Targets!C:C,Targets!A:A,A4)", "Rows written"} {
		if !strings.Contains(string(record), want) {
			t.Errorf("the record gives %q: %s", want, record)
		}
	}

	// A column restricted since: its figures say so, IFERROR included, and
	// no figure of it leaves.
	if body, status := send(http.MethodPut, "/restrictions", `{"source":"`+targetsSource+`","restrict":["target_sales"]}`); status != http.StatusNoContent {
		t.Fatalf("%d %s", status, body)
	}
	time.Sleep(time.Second) // a file name of its own
	again := ranReport(t, send, made.ID)
	for deadline := time.Now().Add(time.Minute); again.LastFile == ran.LastFile && time.Now().Before(deadline); again = ranReport(t, send, made.ID) {
		time.Sleep(time.Second)
	}
	data, err = os.ReadFile(filepath.Join(folder, again.LastFile))
	if err != nil {
		t.Fatal(err)
	}
	lines = strings.Split(strings.TrimPrefix(string(data), "\ufeff"), "\r\n")
	if lines[2] != "All,restricted" || lines[3] != "West,restricted" || strings.Contains(string(data), numberText(all, all, 'f')) {
		t.Fatalf("restricted: %q", lines)
	}
	if strings.HasPrefix(lines[5], "Transactions,restricted") || lines[5] == "" {
		t.Errorf("an unrestricted column still totals: %q", lines)
	}
	record, _ = os.ReadFile(filepath.Join(folder, recordFileName(again.LastFile)))
	if !strings.Contains(string(record), "Restricted columns left out") || strings.Contains(string(record), "SUMIFS") {
		t.Errorf("the record says what was left out, not its formula: %s", record)
	}
}

func TestAScheduledReportAsExcelKeepsEveryCellWhereItIs(t *testing.T) {
	folder, send, done := reportClient(t)
	defer done()
	body, status := send(http.MethodPost, "", `{"name":"Board","every":"day","at":"07:00","export":`+reportExport("xlsx")+`}`)
	if status != http.StatusCreated {
		t.Fatalf("%d %s", status, body)
	}
	var made exportSchedule
	_ = json.Unmarshal([]byte(body), &made)
	ran := ranReport(t, send, made.ID)
	if ran.LastOutcome != "Written" {
		t.Fatalf("ran: %+v", ran)
	}
	archive, err := zip.OpenReader(filepath.Join(folder, ran.LastFile))
	if err != nil {
		t.Fatal(err)
	}
	defer archive.Close()
	parts := map[string]string{}
	for _, file := range archive.File {
		reader, _ := file.Open()
		content, _ := io.ReadAll(reader)
		_ = reader.Close()
		parts[file.Name] = string(content)
	}
	sheet := parts["xl/worksheets/sheet1.xml"]
	if !strings.Contains(sheet, "Targets &lt;monthly&gt;") || strings.Count(sheet, "<row>") != 6 || strings.Contains(sheet, "frozen") {
		t.Errorf("the first sheet: %s", sheet)
	}
}

// Hiding turned on after scheduling withholds what it forbids.
func TestAReportsConditionsReadHiddenOnceSmallGroupsAreHidden(t *testing.T) {
	folder, send, done := reportClient(t)
	defer done()
	body, status := send(http.MethodPost, "", `{"name":"Board","every":"day","at":"07:00","export":`+reportExport("csv")+`}`)
	if status != http.StatusCreated {
		t.Fatalf("%d %s", status, body)
	}
	var made exportSchedule
	_ = json.Unmarshal([]byte(body), &made)
	if body, status := send(http.MethodPut, "/restrictions", `{"source":"`+targetsSource+`","hideSmallGroups":true}`); status != http.StatusNoContent {
		t.Fatalf("%d %s", status, body)
	}
	ran := ranReport(t, send, made.ID)
	if ran.LastOutcome != "Written" || !ran.Request.Report.Tables[0].HidesSmallGroups {
		t.Fatalf("ran: %+v", ran)
	}
	data, err := os.ReadFile(filepath.Join(folder, ran.LastFile))
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(string(data), "\r\n")
	if lines[3] != "West,hidden" || strings.HasSuffix(lines[2], "hidden") {
		t.Errorf("only the conditions are hidden: %q", lines)
	}
}

func TestAReportIsRefusedWhereOnlyAViewGoes(t *testing.T) {
	_, send, done := reportClient(t)
	defer done()
	if body, status := send(http.MethodPost, "", `{"name":"Board","every":"day","at":"07:00","export":`+reportExport("tsv")+`}`); status != http.StatusBadRequest {
		t.Errorf("tsv: %d %s", status, body)
	}
	body, status := send(http.MethodPost, "", `{"name":"Views","every":"day","at":"07:00","export":`+viewOf(`"region"`, "")+`}`)
	if status != http.StatusCreated {
		t.Fatalf("%d %s", status, body)
	}
	var view exportSchedule
	_ = json.Unmarshal([]byte(body), &view)
	if body, status := send(http.MethodPost, "/"+view.ID+"/sheets", `{"sheet":"Summary","export":`+reportExport("xlsx")+`}`); status != http.StatusConflict {
		t.Errorf("added to a pack: %d %s", status, body)
	}
	if body, status := send(http.MethodPut, "/"+view.ID+"/request", `{"export":`+reportExport("xlsx")+`}`); status != http.StatusBadRequest {
		t.Errorf("replacing a view: %d %s", status, body)
	}
}

func TestAReportsMessageShowsItsCellsEscaped(t *testing.T) {
	result := &reportResult{name: "Summary", cells: [][]reportShown{
		{{text: "Targets <monthly>", value: "Targets <monthly>", bold: true}, {text: "", value: ""}},
		{{text: "", value: ""}, {text: "", value: ""}},
		{{text: "All", value: "All"}, {text: "$1,200.00", value: 1200.0}},
	}}
	text, table := reportBlock(result)
	if text != "Summary\n  Targets <monthly>\n  All   $1,200.00" {
		t.Errorf("text: %q", text)
	}
	page := chartPage(text, 0, nil, nil, []mailTable{table})
	if !strings.Contains(page, "Targets &lt;monthly&gt;") || strings.Contains(page, "<monthly>") || !strings.Contains(page, "$1,200.00") {
		t.Errorf("page: %s", page)
	}
}

// The form asks as it opens, and hears of every cell that cannot be sent.
func TestAReportCheckNamesEveryCellThatCannotBeWorkedOut(t *testing.T) {
	cells := formulaCell("A1", `=SUM(Targets!C:C)`) + "," + formulaCell("A2", `=SUMPRODUCT(Targets!C:C,Targets!D:D)`) + "," + formulaCell("B5", `=TAKE(Targets!A:A,3)`)
	_, err := planReport(reportOfCells(cells, targetsTable), true)
	if err == nil || !strings.HasPrefix(err.Error(), "cell A2 uses SUMPRODUCT") || !strings.HasSuffix(err.Error(), ". Also not possible: B5") {
		t.Fatalf("%v, want A2's reason and B5 named", err)
	}
	for body, want := range map[string]string{
		cells:                                  "Cell A2 uses SUMPRODUCT",
		formulaCell("A1", `=SUM(Targets!C:C)`): "{}",
	} {
		response := do(http.HandlerFunc(application{}.handleReportCheck), "ana", http.MethodPost, "/api/v1/report-check", `{"report":{"cells":[`+body+`],"tables":[`+targetsTable+`]}}`)
		if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), want) {
			t.Errorf("%d %s, want %q", response.Code, response.Body.String(), want)
		}
	}
}

func TestAReportNamesTheCellsThatTotalRowsOfACutList(t *testing.T) {
	plan, err := planReport(reportOfCells(`{"cell":"A1","formula":"=SUM(Targets!B:B)","cutRows":1000}`, targetsTable), true)
	if err != nil {
		t.Fatal(err)
	}
	if note := plan.cutNote(); !strings.Contains(note, "A1") || !strings.Contains(note, "cut to its first rows") {
		t.Fatalf("note = %q", note)
	}
}

// steward (round 43): a file of rows carries how old its data is, as a pivot's
// does. The sample targets end in 2026.
func TestAScheduledFileOfRowsSaysHowOldItsDataIs(t *testing.T) {
	folder, send, done := reportClient(t)
	defer done()
	body, status := send(http.MethodPost, "", `{"name":"Targets","every":"day","at":"07:00","export":{"format":"csv","source":"`+targetsSource+`","columns":["region","month","target_sales"]}}`)
	if status != http.StatusCreated {
		t.Fatalf("%d %s", status, body)
	}
	var made exportSchedule
	_ = json.Unmarshal([]byte(body), &made)
	ran := ranReport(t, send, made.ID)
	record, err := os.ReadFile(filepath.Join(folder, recordFileName(ran.LastFile)))
	if err != nil {
		t.Fatalf("%v (%+v)", err, ran)
	}
	ends := model.DataEnd{Day: "2026-10-01", Period: "month"}
	if ends.Late(time.Now()) > 0 && !strings.Contains(string(record), "Data age") {
		t.Fatalf("the record leaves out the data's age: %s", record)
	}
	note := dataAgeText(scheduleRun{RowEnds: []model.DataEnd{ends}}, time.Date(2026, 12, 30, 0, 0, 0, 0, time.UTC))
	if !strings.HasPrefix(note, "NOTE: the data ends Oct 1, 2026") {
		t.Fatalf("the message's note = %q", note)
	}
}
