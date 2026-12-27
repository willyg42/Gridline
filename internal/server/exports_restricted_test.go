package server

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// A view with a restricted column (target_sales) that a visible calculated
// column reads, as the browser once sent it: with the column listed. FORMAT
// and COLUMNS are filled in by each test.
const restrictedView = `{"source":"DEMO.PUBLIC.SALES_TARGETS","search":"","filters":[],"columns":COLUMNS,
	"calculatedColumns":[{"key":"__calculated__double","name":"Double","expression":"=[target_sales]*2","type":"number"}],
	"fileName":"Targets","format":"FORMAT","restrictedLeftOut":1,"restrictedColumns":["target_sales"]}`

const leakyColumns = `["region","__calculated__double","target_sales"]`

func restrictedBody(format, columns string) string {
	return strings.NewReplacer("COLUMNS", columns, "FORMAT", format).Replace(restrictedView)
}

func TestARestrictedColumnIsNeverInADownload(t *testing.T) {
	handler := identityApp().routes()
	for _, format := range []string{"csv", "tsv", "jsonl"} {
		code, created, text := createExport(handler, "ana", restrictedBody(format, leakyColumns))
		if code != http.StatusCreated {
			t.Fatalf("%s: %d %s", format, code, text)
		}
		data := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "").Body.String()
		if strings.Contains(data, "target_sales") || !strings.Contains(data, "Double") {
			t.Errorf("%s: the calculated column alone: %.200s", format, data)
		}
	}
	code, created, text := createExport(handler, "ana", restrictedBody("xlsx", leakyColumns))
	if code != http.StatusCreated {
		t.Fatalf("%d %s", code, text)
	}
	sheets := sheetsOf(t, do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "").Body.Bytes())
	if strings.Contains(sheets["xl/worksheets/sheet1.xml"], "Target sales") {
		t.Error("the Excel sheet has the restricted column")
	}
	if columns := recordMap(sheets["xl/worksheets/sheet2.xml"])["Columns"]; columns != "Region, Double" {
		t.Errorf("the record names the columns written: %q", columns)
	}
	// An empty list means every column, so nothing left is refused.
	for _, columns := range []string{`[]`, `["target_sales"]`} {
		if code, _, text := createExport(handler, "ana", restrictedBody("csv", columns)); code != http.StatusBadRequest || !strings.Contains(text, "every column of this view is restricted") {
			t.Errorf("columns %s: %d %s", columns, code, text)
		}
	}
}

func TestWithoutRestrictedKeepsAViewWithNoneAsItIs(t *testing.T) {
	spec := model.QuerySpec{Columns: nil}
	if got, err := withoutRestricted(spec, []string{" "}); err != nil || got.Columns != nil {
		t.Errorf("nothing restricted: %v %v", got.Columns, err)
	}
	spec.Columns = []string{"a", "pay", "b"}
	got, err := withoutRestricted(spec, []string{" pay "})
	if err != nil || strings.Join(got.Columns, ",") != "a,b" || len(spec.Columns) != 3 {
		t.Errorf("without pay, the request untouched: %v %v %v", got.Columns, spec.Columns, err)
	}
}

// A schedule, and a sheet of a pack, saved before the server checked them
// still list the column: their runs leave it out.
func TestASavedScheduleNeverWritesARestrictedColumn(t *testing.T) {
	dir := t.TempDir()
	path, folder := filepath.Join(dir, "schedules.json"), filepath.Join(dir, "Scheduled exports")
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	start := func() (Runtime, func(method, path, body string) *httptest.ResponseRecorder) {
		runtime := NewRuntime(demo.Provider{}, "demo", false, nil, logger, WithExportSchedules(path, folder))
		return runtime, func(method, path, body string) *httptest.ResponseRecorder {
			return do(runtime.Handler, "", method, path, body)
		}
	}
	runtime, send := start()
	create := func(name, format string) string {
		response := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"`+name+`","every":"week","weekday":1,"at":"07:00","export":`+restrictedBody(format, leakyColumns)+`}`)
		var schedule exportSchedule
		if err := json.Unmarshal(response.Body.Bytes(), &schedule); err != nil || response.Code != http.StatusCreated {
			t.Fatalf("%s: %d %s", name, response.Code, response.Body)
		}
		if columns := strings.Join(schedule.Request.Columns, ","); columns != "region,__calculated__double" {
			t.Fatalf("%s is saved without the column: %s", name, columns)
		}
		return schedule.ID
	}
	ids := map[string]string{"View": create("View", "csv"), "Pack": create("Pack", "xlsx"), "Empty": create("Empty", "csv")}
	if response := send(http.MethodPost, "/api/v1/export-schedules/"+ids["Pack"]+"/sheets", `{"sheet":"Second","export":`+restrictedBody("xlsx", leakyColumns)+`}`); response.Code >= 300 {
		t.Fatalf("a second sheet: %d %s", response.Code, response.Body)
	}
	if response := send(http.MethodPut, "/api/v1/export-schedules/"+ids["View"]+"/request", `{"export":`+restrictedBody("csv", `[]`)+`}`); response.Code != http.StatusBadRequest {
		t.Fatalf("taking out its only column is refused: %d %s", response.Code, response.Body)
	}
	runtime.Close()

	saved, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var stored any
	if err := json.Unmarshal(saved, &stored); err != nil {
		t.Fatal(err)
	}
	changed := 0
	var walk func(value any, name string)
	walk = func(value any, name string) {
		switch value := value.(type) {
		case []any:
			for _, each := range value {
				walk(each, name)
			}
		case map[string]any:
			if own, ok := value["name"].(string); ok && ids[own] != "" {
				name = own
			}
			if _, ok := value["columns"].([]any); ok && value["restrictedColumns"] != nil {
				value["columns"] = []any{"region", "__calculated__double", "target_sales"}
				if name == "Empty" {
					value["columns"] = []any{}
				}
				changed++
			}
			for _, each := range value {
				walk(each, name)
			}
		}
	}
	walk(stored, "")
	if changed != 4 {
		t.Fatalf("four saved views, as an earlier version kept them: %d in %s", changed, saved)
	}
	saved, _ = json.Marshal(stored)
	if err := os.WriteFile(path, saved, 0o600); err != nil {
		t.Fatal(err)
	}

	runtime, send = start()
	defer runtime.Close()
	run := func(name string) exportSchedule {
		// One export runs at a time.
		send(http.MethodPost, "/api/v1/export-schedules/"+ids[name]+"/run", "")
		for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline); time.Sleep(20 * time.Millisecond) {
			var listed scheduleList
			if err := json.Unmarshal(send(http.MethodGet, "/api/v1/export-schedules", "").Body.Bytes(), &listed); err != nil {
				t.Fatal(err)
			}
			for _, schedule := range listed.Schedules {
				if schedule.ID == ids[name] && schedule.LastOutcome != "" {
					return schedule
				}
			}
		}
		t.Fatalf("%s did not run", name)
		return exportSchedule{}
	}
	read := func(schedule exportSchedule) []byte {
		data, err := os.ReadFile(filepath.Join(folder, schedule.LastFile))
		if err != nil {
			t.Fatalf("%s: %q %v", schedule.Name, schedule.LastOutcome, err)
		}
		return data
	}
	if data := read(run("View")); bytes.Contains(data, []byte("target_sales")) || !bytes.Contains(data, []byte("Double")) {
		t.Errorf("the scheduled view: %.200s", data)
	}
	for name, sheet := range sheetsOf(t, read(run("Pack"))) {
		if strings.Contains(sheet, "<t>Target sales</t>") {
			t.Errorf("%s has the restricted column's heading", name)
		}
	}
	if empty := run("Empty"); !strings.HasPrefix(empty.LastOutcome, "Failed: nothing would be left to send") || empty.LastFile != "" {
		t.Errorf("no columns is not every column: %q %q", empty.LastOutcome, empty.LastFile)
	}
}
