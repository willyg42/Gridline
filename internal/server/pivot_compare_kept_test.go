package server

import (
	"fmt"
	"math"
	"net/http"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

// comparedFile is the sheet of an Excel file of sales by region beside
// targets, with a row rule or a filter of the compared table's.
func comparedFile(t *testing.T, fields, compareFields, rule, compareFilters string, other bool) (string, map[string]string) {
	t.Helper()
	handler := identityApp().routes()
	body := fmt.Sprintf(`{"fileName":"F","format":"xlsx","pivot":{"source":"%s",%s,"measures":[{"function":"sum","column":"net_sales"}],"limit":5000%s},"pivotOptions":{"compare":{"source":"DEMO.PUBLIC.SALES_TARGETS",%s,"filters":[%s],"measures":[{"function":"sum","column":"target_sales"}],"limit":5000},"values":[{"measure":0,"name":"Sales"},{"measure":1,"name":"Target"}],"layout":{"other":%t}}}`, demoSource, fields, rule, compareFields, compareFilters, other)
	code, created, text := createExport(handler, "ana", body)
	if code != http.StatusCreated {
		t.Fatalf("create: %d %s", code, text)
	}
	response := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
	if response.Code != http.StatusOK {
		t.Fatalf("download: %d %s", response.Code, response.Body)
	}
	sheets := sheetsOf(t, response.Body.Bytes())
	return sheets["xl/worksheets/sheet1.xml"], recordMap(sheets["xl/worksheets/sheet2.xml"])
}

// lineOf is the numbers of the sheet's row that starts with label (the grand
// total has another name when it covers rows the sheet leaves out).
func lineOf(t *testing.T, sheet, label string) []float64 {
	t.Helper()
	for _, row := range strings.Split(sheet, "<row")[1:] {
		first, _, _ := strings.Cut(row, "</c>")
		if !strings.Contains(first, ">"+label) && (label != "Grand total" || !strings.Contains(first, ">"+allRowsTotalLabel)) {
			continue
		}
		var out []float64
		for _, cell := range strings.Split(row, "<v>")[1:] {
			var number float64
			if _, err := fmt.Sscanf(cell, "%g", &number); err == nil {
				out = append(out, number)
			}
		}
		return out
	}
	t.Fatalf("no line %q in %s", label, sheet)
	return nil
}

const topThree = `,"rowRule":{"measureIndex":0,"direction":"desc","limit":3}`

func sameNumbers(left, right []float64) bool {
	if len(left) != len(right) || len(left) == 0 {
		return false
	}
	for index := range left {
		if math.Abs(left[index]-right[index]) > math.Abs(right[index])*1e-9+1e-6 {
			return false
		}
	}
	return true
}

// A Top N cuts the rows, never the totals: the compared table's are those of
// the same pivot without it, by region, by month and by week shared out.
func TestATopNLeavesAComparedTablesTotalsWhole(t *testing.T) {
	other := false
	for name, fields := range map[string][2]string{
		"region":           {`"rows":["region"],"columns":[]`, `"rows":["region"],"columns":[]`},
		"region and month": {`"rows":["region"],"columns":["business_date@month"]`, `"rows":["region"],"columns":["month@month"]`},
		"region and week":  {`"rows":["region"],"columns":["business_date@week"]`, `"rows":["region"],"columns":["month@month"]`},
	} {
		t.Run(name, func(t *testing.T) {
			whole, _ := comparedFile(t, fields[0], fields[1], "", "", false)
			cut, record := comparedFile(t, fields[0], fields[1], topThree, "", other)
			if want, got := lineOf(t, whole, "Grand total"), lineOf(t, cut, "Grand total"); !sameNumbers(got, want) {
				t.Fatalf("the totals changed with the Top 3:\n got %v\nwant %v", got, want)
			}
			if text := record["Compared table&#39;s filters"]; text != "" {
				t.Errorf("a filter nobody set is named: %q", text)
			}
		})
	}
}

// Other is every region's target less the regions kept.
func TestOtherHasTheComparedTablesRest(t *testing.T) {
	fields := `"rows":["region"],"columns":[]`
	whole, _ := comparedFile(t, fields, fields, "", "", false)
	cut, _ := comparedFile(t, fields, fields, topThree, "", true)
	rest := lineOf(t, whole, "Grand total")
	kept := 0
	for _, region := range []string{"Central", "Midwest", "Northeast", "Southeast", "Southwest", "West"} {
		if !strings.Contains(cut, ">"+region+"<") {
			continue
		}
		line := lineOf(t, cut, region)
		if !sameNumbers(line, lineOf(t, whole, region)) {
			t.Errorf("%s changed: %v", region, line)
		}
		kept++
		for index := range rest {
			rest[index] -= line[index]
		}
	}
	if kept != 3 {
		t.Fatalf("%d regions kept", kept)
	}
	at := strings.Index(cut, ">Other")
	if at < 0 {
		t.Fatal("no Other line")
	}
	label := cut[at+1 : at+strings.Index(cut[at:], "<")]
	if got := lineOf(t, cut, label); !sameNumbers(got, rest) {
		t.Fatalf("Other = %v, want %v", got, rest)
	}
}

// A schedule made before kept the regions of that day's Top 3 in its request:
// they are not used, so neither the totals nor a region new to the top 3
// lose their targets. A filter the pivot has too stays.
func TestAnOldListOfKeptRowsIsNotUsed(t *testing.T) {
	fields := `"rows":["region"],"columns":[]`
	fresh, _ := comparedFile(t, fields, fields, topThree, "", false)
	old, _ := comparedFile(t, fields, fields, topThree, `{"column":"region","operator":"in_list","values":["Southwest"]}`, false)
	if got, want := lineOf(t, old, "Grand total"), lineOf(t, fresh, "Grand total"); !sameNumbers(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	pivot := model.PivotSpec{Rows: []string{"region"}, RowRule: &model.PivotRowRule{Limit: 3}}
	compare := model.PivotSpec{Rows: []string{"region"}, Filters: []model.Filter{{Column: "region", Operator: "in_list", Values: []string{"West"}, Group: model.OwnRowsGroup + ":0"}}}
	if left := withoutKeptRows(pivot, compare); len(left.Filters) != 0 {
		t.Error("the pivot's own rows of the day a schedule was made are found again, not kept to")
	}
	compare.Filters[0].Group = ""
	if left := withoutKeptRows(pivot, compare); len(left.Filters) != 0 || len(compare.Filters) != 1 {
		t.Errorf("filters = %v, asked %v", left.Filters, compare.Filters)
	}
	pivot.Filters = []model.Filter{{Column: "REGION", Operator: "in_list", Values: []string{"West"}}}
	if left := withoutKeptRows(pivot, compare); len(left.Filters) != 1 {
		t.Error("a filter both tables have is kept")
	}
	pivot.RowRule = nil
	pivot.Filters = nil
	if left := withoutKeptRows(pivot, compare); len(left.Filters) != 1 {
		t.Error("without a Top N nothing is dropped")
	}
}

// With an Other row in each region, a region's total is its own, whole.
func TestATopNInEachGroupLeavesItsComparedTotalWhole(t *testing.T) {
	fields, others := `"rows":["region","business_date@month"],"columns":[]`, `"rows":["region","month@month"],"columns":[]`
	whole, _ := comparedFile(t, fields, others, "", "", false)
	cut, _ := comparedFile(t, fields, others, `,"rowRule":{"measureIndex":0,"direction":"desc","limit":2,"field":"business_date@month","other":true}`, "", true)
	for _, label := range []string{"West", "Grand total"} {
		if want, got := lineOf(t, whole, label), lineOf(t, cut, label); !sameNumbers(got, want) {
			t.Errorf("%s = %v, want %v", label, got, want)
		}
	}
}
