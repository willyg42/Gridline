package server

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"io"
	"net/http"
	"net/http/httptest"

	"github.com/willyg42/gridline/internal/model"
	"strings"
	"testing"
)

func sheetsOf(t *testing.T, data []byte) map[string]string {
	t.Helper()
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("not a zip: %v", err)
	}
	parts := map[string]string{}
	for _, entry := range archive.File {
		handle, err := entry.Open()
		if err != nil {
			t.Fatal(err)
		}
		body, _ := io.ReadAll(handle)
		handle.Close()
		if err := xml.NewDecoder(bytes.NewReader(body)).Decode(new(struct{ XMLName xml.Name })); err != nil {
			t.Errorf("%s is not well-formed XML: %v", entry.Name, err)
		}
		parts[entry.Name] = string(body)
	}
	return parts
}

func TestAWorkbookCanListTypedCellsOnASecondSheet(t *testing.T) {
	recorder := httptest.NewRecorder()
	edits := []model.ExportEdit{
		{Worksheet: "Sheet 1", Row: "2", Column: "Sales", Kind: "formula", Typed: "=A1*2"},
		{Worksheet: "Sheet 1", Row: "3", Column: "Café <x>", Kind: "value", Typed: "East & West"},
	}
	columns := formatSample().Columns()
	sink, err := newXLSXSinkWithEdits(recorder, columns, edits)
	if err != nil {
		t.Fatal(err)
	}
	if err := sink.WriteRow([]any{"a", 1.5}); err != nil {
		t.Fatal(err)
	}
	if err := sink.Finish(); err != nil {
		t.Fatal(err)
	}
	parts := sheetsOf(t, recorder.Body.Bytes())
	if !strings.Contains(parts["xl/workbook.xml"], `name="Edits"`) || !strings.Contains(parts["[Content_Types].xml"], "sheet2.xml") || !strings.Contains(parts["xl/_rels/workbook.xml.rels"], "sheet2.xml") {
		t.Fatal("the workbook must declare the Edits sheet")
	}
	for _, want := range []string{"Typed value or formula", "=A1*2", "Café &lt;x&gt;", "East &amp; West"} {
		if !strings.Contains(parts["xl/worksheets/sheet2.xml"], want) {
			t.Errorf("the Edits sheet is missing %q", want)
		}
	}
	if strings.Contains(parts["xl/worksheets/sheet2.xml"], "<f>") {
		t.Error("a typed formula must be listed as text, never run")
	}
}

func TestAWorkbookWithoutEditsHasOneSheet(t *testing.T) {
	parts := sheetsOf(t, exportBytes(t, "xlsx"))
	if _, ok := parts["xl/worksheets/sheet2.xml"]; ok || strings.Contains(parts["xl/workbook.xml"], "Edits") {
		t.Error("no edits, no second sheet")
	}
}

func TestTypedCellsTravelWithAnExcelExport(t *testing.T) {
	handler := identityApp().routes()
	body := `{"source":"` + demoSource + `","fileName":"Sheet","format":"xlsx","columns":["order_id","region"],"edits":[{"worksheet":"Sheet","row":"4","column":"region","kind":"value","typed":"North"}]}`
	code, created, text := createExport(handler, "ana", body)
	if code != http.StatusCreated {
		t.Fatalf("%d %s", code, text)
	}
	recorder := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
	parts := sheetsOf(t, recorder.Body.Bytes())
	if !strings.Contains(parts["xl/worksheets/sheet2.xml"], "North") {
		t.Error("the downloaded workbook must list the typed cell")
	}
}

func TestTypedCellsAreRefusedWhereTheyCannotBeWritten(t *testing.T) {
	handler := identityApp().routes()
	edit := `"edits":[{"worksheet":"S","row":"1","column":"a","kind":"value","typed":"x"}]`
	for name, body := range map[string]string{
		"csv":    `{"source":"` + demoSource + `","format":"csv",` + edit + `}`,
		"staged": `{"source":"` + demoSource + `","format":"xlsx","staged":true,` + edit + `}`,
		"long":   `{"source":"` + demoSource + `","format":"xlsx","edits":[{"worksheet":"S","row":"1","column":"a","kind":"value","typed":"` + strings.Repeat("x", exportEditFieldMax+1) + `"}]}`,
		"many":   `{"source":"` + demoSource + `","format":"xlsx","edits":[` + strings.TrimSuffix(strings.Repeat(`{"worksheet":"S","row":"1","column":"a","kind":"value","typed":"x"},`, exportEditsMax+1), ",") + `]}`,
	} {
		if code, _, text := createExport(handler, "ana", body); code != http.StatusBadRequest {
			t.Errorf("%s: want 400, got %d %s", name, code, text)
		}
	}
}
