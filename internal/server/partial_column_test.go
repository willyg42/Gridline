package server

import (
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// A CSV file of a pivot by month marks the months the data covers only in part
// in a last column, and leaves the dates as plain dates.
func TestACSVSaysWhichMonthsArePartial(t *testing.T) {
	handler := identityApp().routes()
	file := func(rows string) []string {
		body := `{"fileName":"F","format":"csv","pivot":{"source":"` + demoSource + `","rows":[` + rows + `],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":5000}}`
		code, created, text := createExport(handler, "ana", body)
		if code != http.StatusCreated {
			t.Fatalf("create: %d %s", code, text)
		}
		response := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
		return strings.Split(strings.TrimSpace(strings.TrimPrefix(response.Body.String(), "\ufeff")), "\r\n")
	}
	lines := file(`"business_date@month"`)
	if !strings.HasSuffix(lines[0], ",Partial period") {
		t.Fatalf("heading %q", lines[0])
	}
	partial := slices.DeleteFunc(slices.Clone(lines[1:]), func(line string) bool { return !strings.HasSuffix(line, ",yes") })
	if len(partial) == 0 || len(partial) == len(lines)-1 || !strings.HasPrefix(partial[len(partial)-1], "2026-10-01,") {
		t.Fatalf("marked %d of %d: %q", len(partial), len(lines)-1, partial)
	}
	if plain := file(`"region"`); strings.Contains(plain[0], "Partial period") {
		t.Fatalf("a pivot with no periods has the column: %q", plain[0])
	}
}

// A file of rows without a column hidden on the sheet names it in its record
// and in a run's message; a restricted one is told as restricted.
func TestAHiddenColumnIsNamed(t *testing.T) {
	ticket := hiddenTicket()
	if got := hiddenLeftOut(ticket); !slices.Equal(got, []string{"Transactions"}) {
		t.Fatalf("hidden %v", got)
	}
	message := leftOutText(scheduleRun{Restricted: []sheetRestricted{sheetRestrictedOf(ticket, "")}})
	if !strings.Contains(message, "Left out: Transactions (hidden on the sheet).") {
		t.Fatalf("message %q", message)
	}
}

func hiddenTicket() model.ExportTicket {
	return model.ExportTicket{
		Spec:          model.QuerySpec{Source: demoSource, Columns: []string{"region"}},
		Labels:        map[string]string{"region": "Region", "transactions": "Transactions", "labor_pct": "Labor %"},
		HiddenColumns: []string{"transactions", "labor_pct", "gone"}, RestrictedColumns: []string{"labor_pct"},
	}
}

// The record of a file lists the hidden column too.
func TestTheRecordListsAHiddenColumn(t *testing.T) {
	for _, line := range exportRecordLines(hiddenTicket(), "ana", "test", exportFormats["xlsx"], time.Now()) {
		if line[0] == "Hidden columns not in the file" {
			if line[1] != "Transactions: hidden on the sheet" {
				t.Fatalf("record says %q", line[1])
			}
			return
		}
	}
	t.Fatal("the record does not name the hidden column")
}
