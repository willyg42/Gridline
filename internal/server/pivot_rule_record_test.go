package server

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

const (
	busiest    = `"pivot":{"source":"` + demoSource + `","rows":["restaurant"],"columns":[],"measures":[{"function":"sum","column":"transactions"}],"rowRule":{"measureIndex":0,"direction":"desc","limit":10`
	attainment = `"pivot":{"source":"` + demoSource + `","rows":["region"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}]},"pivotOptions":{"values":[{"measure":0,"name":"Sales"},{"measure":0,"compareTo":1,"kind":"percentOfValue","name":"Attainment"}],"layout":{"hideGrandTotalRow":true,"order":{"value":1,"direction":"asc","limit":2,"operator":"less_than","threshold":0.955}},"compare":{` + targets + `,"rows":["region"],"columns":[],"measures":[{"function":"sum","column":"target_sales"}],"filters":[{"column":"region","operator":"not_equals","value":"West"}]}}`
	inRegions  = `"pivot":{"source":"` + demoSource + `","rows":["region","restaurant"],"columns":["business_date@month"],"measures":[{"function":"sum","column":"net_sales","when":{"column":"status","operator":"equals","value":"Healthy"}}],"rowRule":{"measureIndex":0,"direction":"asc","limit":3,"field":"restaurant","other":true}},"pivotOptions":{"wholePeriods":true}`
)

func recordOfExport(t *testing.T, export string) map[string]string {
	t.Helper()
	handler := identityApp().routes()
	code, created, text := createExport(handler, "ana", `{"format":"xlsx","fileName":"F",`+export+`}`)
	if code != http.StatusCreated {
		t.Fatalf("%d %s", code, text)
	}
	record, _ := recordsOf(t, do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "").Body.Bytes())
	return record
}

// steward (round 33, B25): a Top 10 was sent as "Filters: none" and "All
// matching rows included: yes".
func TestARecordSaysWhichRowsAPivotKept(t *testing.T) {
	const cut = "no: every matching source row was read, but the pivot&#39;s own rule leaves some of its rows out of the file (see Rows kept)"
	for name, test := range map[string]struct{ export, kept, all string }{
		"top 10":              {busiest + `}}`, "Top 10 Restaurant by Sum of Transactions; 10 kept of 9,300; the others are not in the file; 1 other ties with the 10th, left out by label order", cut},
		"and a value filter":  {busiest + `,"operator":"greater_than","value":305960000}}`, "Top 10 Restaurant by Sum of Transactions, only where it is greater than 305,960,000; 7 kept of 9,300; the others are not in the file", cut},
		"with Other":          {busiest + `}},"pivotOptions":{"values":[{"measure":0,"name":"Guests"}],"layout":{"other":true}}`, "Top 10 Restaurant by Guests; 10 kept of 9,300; the others are added up in the Other line; 1 other ties with the 10th, left out by label order", "in part: every matching source row was read, but the pivot&#39;s own rule keeps some of its rows and only adds up the others as Other (see Rows kept)"},
		"nothing left out":    {strings.Replace(busiest, `"limit":10`, `"operator":"greater_than","value":1`, 1) + `}}`, "Only Restaurant where Sum of Transactions is greater than 1; all 9,300 kept, none left out", "yes"},
		"by a value as shown": {attainment, "Bottom 2 Region by Attainment, only where it is less than 95.5%", cut},
		"in each group":       {inRegions, "Bottom 3 Restaurant in each Region by Sum of Net sales; 18 kept of ", "in part: only the matching source rows of whole periods were read (see Partial periods), but"},
	} {
		record := recordOfExport(t, test.export)
		if !strings.HasPrefix(strings.ReplaceAll(record["Rows kept"], "&#34;", `"`), test.kept) || !strings.HasPrefix(record["All matching rows included"], test.all) {
			t.Errorf("%s: kept %q, all included %q", name, record["Rows kept"], record["All matching rows included"])
		}
		switch name {
		case "by a value as shown":
			if got := record["Compared table&#39;s filters"]; got != "Region does not equal West" {
				t.Errorf("the compared table's filters: %q", got)
			}
			if record["Totals not shown"] != "the grand total row" {
				t.Errorf("totals: %q", record["Totals not shown"])
			}
		case "in each group":
			if got := record["Pivot values"]; got != "sum of Net sales where Status equals Healthy" {
				t.Errorf("a value's condition: %q", got)
			}
		}
	}
	if record := recordOfExport(t, `"pivot":{"source":"`+demoSource+`","rows":["region"],"columns":[],"measures":[{"function":"count"}]}`); record["Rows kept"] != "" || record["All matching rows included"] != "yes" {
		t.Errorf("a whole pivot: %q", record)
	}
}

// Its email, the record beside a plain file, every sheet of a pack and the
// schedule's list of runs say it too.
func TestAScheduledTopTenIsToldEverywhere(t *testing.T) {
	const kept = "Top 10 Restaurant by Sum of Transactions, only where it is greater than 305,960,000; 7 kept of 9,300; the others are not in the file"
	bench := newScheduleBench(t)
	id := bench.create(busiest + `,"operator":"greater_than","value":305960000}}`)
	bench.send(http.MethodPost, "/api/v1/export-schedules/"+id+"/sheets", `{"sheet":"Again","export":{"format":"xlsx",`+busiest+`}}}}`)
	data, message := bench.run(id)
	record, _ := recordsOf(t, data)
	if lines := strings.Split(record["Rows kept"], "\n"); len(lines) != 2 || lines[0] != kept || !strings.HasPrefix(lines[1], "Top 10 Restaurant") {
		t.Errorf("the pack's record: %q", record["Rows kept"])
	}
	if flat := strings.ReplaceAll(message, "\r\n", "\n"); !strings.Contains(flat, "Pack =C2=B7 Rows kept: "+kept+"\n") || !strings.Contains(flat, "Again =C2=B7 Rows kept: Top 10 Restaurant by Sum of Transactions; 10 kept") {
		t.Errorf("the message: %q", message)
	}
	run := bench.list().Schedules[0].Runs[0]
	if len(run.Sheets) != 2 || run.Sheets[0].Kept != kept {
		t.Errorf("the run: %+v", run)
	}

	plain := newScheduleBench(t)
	id = plain.create(busiest + `,"operator":"greater_than","value":305960000}},"format":"csv"`)
	_, message = plain.run(id)
	if !strings.Contains(strings.ReplaceAll(message, "\r\n", "\n"), "\nRows kept: "+kept+"\n") {
		t.Errorf("the message of a CSV file: %q", message)
	}
	files, _ := filepath.Glob(filepath.Join(plain.dir, "files", "*-record.txt"))
	if len(files) != 1 {
		t.Fatalf("records: %v", files)
	}
	note, _ := os.ReadFile(files[0])
	if !strings.Contains(string(note), kept+"\r\n") || !strings.Contains(string(note), "no: every matching source row was read, but the pivot's own rule") {
		t.Errorf("the record beside it: %s", note)
	}
	if run := plain.list().Schedules[0].Runs[0]; run.Kept != kept {
		t.Errorf("the run: %+v", run)
	}
}

// A rule by a restricted column is told without its threshold, and one a
// plain file does not apply is told as that.
func TestARuleIsToldAsFarAsItMayBe(t *testing.T) {
	pivot := &model.PivotSpec{Rows: []string{"region"}, Measures: []model.AggregateMeasure{{Function: "sum", Column: "pay"}}, RowRule: &model.PivotRowRule{Direction: "desc", Operator: "greater_than", Value: 90125}}
	ticket := model.ExportTicket{Pivot: pivot, Labels: map[string]string{"region": "Region", "pay": "Pay"}, RestrictedColumns: []string{"pay"}, Format: "csv"}
	if got := rowsKeptText(ticket, nil); got != "Only Region where Sum of Pay passes a value filter (value not kept); the others are not in the file" {
		t.Errorf("restricted: %q", got)
	}
	shown := *pivot
	shown.RowRule = nil
	ticket = model.ExportTicket{Pivot: &shown, Labels: ticket.Labels, Format: "csv", PivotOptions: model.PivotExportOptions{
		Values: []model.PivotExportValue{{Name: "Change", Kind: "percentDiffFromValue"}}, Layout: model.PivotExportLayout{Order: &model.PivotExportOrder{Direction: "desc", Limit: 5}}}}
	if got := rowsKeptText(ticket, nil); got != "every row: the pivot's own rule (Top 5 Region by Change) ranks a value as it is shown, which this file does not apply" {
		t.Errorf("not applied: %q", got)
	}
	if got := allIncludedText(ticket, nil, &otherCounting{ExportStream: &model.SliceExportStream{}}); got != "yes" {
		t.Errorf("every row is there: %q", got)
	}
}

// steward (round 33): the line named only the main table of a compared pivot.
func TestAMessageNamesBothTablesOfAComparedPivot(t *testing.T) {
	bench := newScheduleBench(t)
	_, message := bench.run(bench.create(attainment))
	if !strings.Contains(message, "from DEMO.PUBLIC.RESTAURANT_PERFORMANCE compared with DEMO.PUBLIC.SALES_TARGETS, on") {
		t.Errorf("the message: %q", message)
	}
}
