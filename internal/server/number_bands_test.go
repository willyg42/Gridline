package server

import (
	"net/http"
	"strings"
	"testing"
)

// Bands of a number are named in every file as the pivot names them, in the
// order of their numbers.
func TestAPivotFileNamesTheBandsOfANumber(t *testing.T) {
	handler := identityApp().routes()
	download := func(body string) []byte {
		t.Helper()
		code, created, text := createExport(handler, "ana", body)
		if code != http.StatusCreated {
			t.Fatalf("create: %d %s", code, text)
		}
		return do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "").Body.Bytes()
	}
	inOrder := func(text string, wanted ...string) {
		t.Helper()
		at := 0
		for _, want := range wanted {
			found := strings.Index(text[at:], want)
			if found < 0 {
				t.Fatalf("%q is missing or out of order in %.1500s", want, text)
			}
			at += found
		}
	}
	pivot := `"pivot":{"source":"` + demoSource + `","rows":["net_sales@by5000from20000to38000$"],"columns":[],"measures":[{"function":"count"}],"limit":500}`
	labels := []string{"Net sales (by $5,000 from $20,000 to $38,000)", "Under $20,000", "$20,000 to under $25,000", "$35,000 to under $38,000", "$38,000 or more"}
	inOrder(string(download(`{"fileName":"Bands",`+pivot+`}`)), labels...)
	sheet := sheetsOf(t, download(`{"fileName":"Bands","format":"xlsx",`+pivot+`,"pivotOptions":{"layout":{}}}`))["xl/worksheets/sheet1.xml"]
	inOrder(sheet, labels...)
	// Across the columns, and a calculated band keeps its money format.
	across := `"pivot":{"source":"` + demoSource + `","rows":["__calculated__band"],"columns":["labor_pct@by0.1%"],"calculatedColumns":[{"key":"__calculated__band","name":"Band","expression":"=FLOOR([Net sales],5000)","type":"currency"}],"measures":[{"function":"count"}],"limit":500}`
	files := sheetsOf(t, download(`{"fileName":"Across","format":"xlsx",`+across+`,"pivotOptions":{"layout":{}}}`))
	inOrder(files["xl/worksheets/sheet1.xml"], "20% to under 30%")
	if !strings.Contains(files["xl/worksheets/sheet1.xml"], "<v>20000</v>") {
		t.Fatalf("a band's label stays a number, in its column's format: %.1500s", files["xl/worksheets/sheet1.xml"])
	}
}
