package server

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// coveredMonths is the fixture this and web/app/pivot-blend-cover.test.js
// share, so the screen and the files share months out alike.
type coveredMonths struct {
	Today  string
	Covers []struct {
		Name                  string
		Filters, PivotFilters []model.Filter
		Data                  model.DateSpan
		Cover                 *struct {
			Cut          []string
			Every, Mixed bool
			Widened      []model.Filter
			Shares       map[string][2]int
			Text         string
		}
	}
	Cells []struct {
		Region, Month string
		Sum, Avg      float64
	}
	Shared struct {
		Filters                        []model.Filter
		Cells, Rows, Columns, Quarters map[string]float64
		Grand                          float64
	}
}

func readCoveredMonths(t *testing.T) (coveredMonths, time.Time) {
	t.Helper()
	var fixture coveredMonths
	data, err := os.ReadFile("testdata/covered_months.json")
	if err == nil {
		err = json.Unmarshal(data, &fixture)
	}
	if err != nil {
		t.Fatal(err)
	}
	today, err := time.Parse("2006-01-02", fixture.Today)
	if err != nil {
		t.Fatal(err)
	}
	return fixture, today
}

func TestTheDaysAFilterCoversOfAMonthAreThoseTheScreenCounts(t *testing.T) {
	fixture, today := readCoveredMonths(t)
	has := func(column string) bool { return column != "restaurant" }
	for _, each := range fixture.Covers {
		cover := model.DateCoverOf(each.Filters, each.PivotFilters, "business_date", "month", has, each.Data, today)
		if (cover == nil) != (each.Cover == nil) {
			t.Errorf("%s: cover = %+v", each.Name, cover)
			continue
		}
		if cover == nil {
			continue
		}
		want := each.Cover
		months := want.Cut
		if want.Every {
			months = []string{"2026-07", "2026-08", "2026-09", "2026-10"}
		}
		if got := cover.Text("SALES_TARGETS", months, false, false); got != want.Text {
			t.Errorf("%s: %q, want %q", each.Name, got, want.Text)
		}
		if cover.Mixed != want.Mixed || cover.Every != want.Every {
			t.Errorf("%s: mixed %v, every %v", each.Name, cover.Mixed, cover.Every)
		}
		if want.Mixed {
			continue
		}
		if strings.Join(cover.Cut, " ") != strings.Join(want.Cut, " ") {
			t.Errorf("%s: cut %v, want %v", each.Name, cover.Cut, want.Cut)
		}
		if got := cover.Widened(); (len(got) > 0 || len(want.Widened) > 0) && !reflect.DeepEqual(got, want.Widened) {
			t.Errorf("%s: widened %+v, want %+v", each.Name, got, want.Widened)
		}
		for month, share := range want.Shares {
			if covered, days := cover.Share(month); covered != share[0] || days != share[1] {
				t.Errorf("%s: %s is %d of %d days, want %v", each.Name, month, covered, days, share)
			}
		}
	}
}

func TestCutMonthsAreSharedByDaysAtEveryLevel(t *testing.T) {
	fixture, today := readCoveredMonths(t)
	cover := model.DateCoverOf(fixture.Shared.Filters, nil, "business_date", "month", nil, model.DateSpan{}, today)
	quarterOf := map[string]string{"2026-08": "2026-07", "2026-09": "2026-07", "2026-10": "2026-10"}
	// levelOf is the table read whole, for the cut months alone, by some fields.
	levelOf := func(by func(region, month string) []any, fields int, months bool) *comparedCells {
		cells := &comparedCells{columns: make([]model.ExportColumn, 2), fields: fields, byFields: map[string]int{}}
		for _, cell := range fixture.Cells {
			if month := cell.Month[:7]; month == "2026-08" {
				continue
			}
			key := by(cell.Region, cell.Month)
			if months {
				key = append(key, cell.Month)
			}
			at, ok := cells.byFields[fieldsKey(key)]
			if !ok {
				at = len(cells.lines)
				cells.byFields[fieldsKey(key)] = at
				cells.lines = append(cells.lines, append(append([]any{}, key...), 0.0, 1.0))
				cells.used = append(cells.used, false)
			}
			line := cells.lines[at]
			line[len(key)] = line[len(key)].(float64) + cell.Sum
		}
		if months {
			cells.fields++
		}
		return cells
	}
	spec := model.PivotSpec{Source: "DEMO.PUBLIC.SALES_TARGETS", Measures: []model.AggregateMeasure{{Function: "sum"}, {Function: "avg"}}, Cover: cover}
	check := func(name string, cells *comparedCells, want map[string]float64) {
		t.Helper()
		if len(cells.lines) != len(want) {
			t.Errorf("%s: %d lines, want %d", name, len(cells.lines), len(want))
		}
		for _, line := range cells.lines {
			var words []string
			for _, field := range line[:cells.fields] {
				words = append(words, strings.TrimSuffix(fmt.Sprint(field), "-01"))
			}
			key := strings.Join(words, " ")
			if got, ok := line[cells.fields].(float64); !ok || math.Abs(got-want[key]) > 1e-9 {
				t.Errorf("%s: %q is %v, want %v", name, key, line[cells.fields], want[key])
			}
			if line[cells.fields+1] != nil {
				t.Errorf("%s: the average of %q cannot be shared, so it is blank: %v", name, key, line[cells.fields+1])
			}
		}
	}
	leaf := levelOf(func(region, month string) []any { return []any{region, month} }, 2, false)
	shareMonths(leaf, leaf, spec, 1)
	check("cells", leaf, fixture.Shared.Cells)
	if notes := monthsSharedNotes(spec, leaf); len(notes) != 1 || notes[0][1] != "The date filter covers part of Sep 2026 (15 of 30 days) and Oct 2026 (10 of 31 days), so those months' values from SALES_TARGETS are shared by days; a value that does not add up over days (an average, a distinct count) is blank there" {
		t.Errorf("notes = %v", notes)
	}
	for name, level := range map[string]struct {
		by     func(region, month string) []any
		fields int
		want   map[string]float64
	}{
		"regions":  {func(region, _ string) []any { return []any{region} }, 1, fixture.Shared.Rows},
		"quarters": {func(_, month string) []any { return []any{quarterOf[month[:7]]} }, 1, fixture.Shared.Quarters},
		"grand":    {func(string, string) []any { return nil }, 0, map[string]float64{"": fixture.Shared.Grand}},
	} {
		cells := levelOf(level.by, level.fields, false)
		shareMonths(cells, levelOf(level.by, level.fields, true), spec, level.fields)
		check(name, cells, level.want)
	}
	// Too many cells to read by month: blank, never the whole months.
	cells := levelOf(func(region, _ string) []any { return []any{region} }, 1, false)
	shareMonths(cells, nil, spec, 1)
	if cells.lines[0][1] != nil || !strings.Contains(monthsSharedNotes(spec, cells)[0][1], "too many values") {
		t.Errorf("unread months leave blanks: %v", cells.lines[0])
	}
}

func TestATableByDayIsNotSharedByMonth(t *testing.T) {
	if !model.ByMonth([]string{"2026-08-01", "2026-09-01T00:00:00Z", "2026-09-01"}) || model.ByMonth([]string{"2026-09-01", "2026-09-02"}) || model.ByMonth(nil) ||
		model.ByMonth([]string{"2026-04-01", "2026-07-01"}) || model.ByMonth([]string{"2025-01-01", "2026-01-01"}) {
		t.Error("a table by month has one date a month at most")
	}
}

// B34 (steward, round 36): sales since 15 September beside a target for
// October alone, and a total that mixed the two.
func TestAFilterFromMidMonthKeepsItsShareOfTheMonthsTarget(t *testing.T) {
	filters := func(column string) string {
		return fmt.Sprintf(`,"filters":[{"column":"%s","operator":"between","value":"2026-08-20","valueTo":"2026-10-10"}]`, column)
	}
	read := func(rows, theirs, values string, layout bool) ([]map[string]any, map[string]string) {
		laid := ""
		if layout {
			laid = `,"layout":{}`
		}
		body := fmt.Sprintf(`{"fileName":"F","format":"xlsx","pivot":{"source":"%s","rows":[%s],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":5000%s},"pivotOptions":{"compare":{"source":"DEMO.PUBLIC.SALES_TARGETS","rows":[%s],"columns":[],"measures":[{"function":"sum","column":"target_sales"},{"function":"average","column":"target_sales"}],"limit":5000%s},"values":[%s]%s}}`, demoSource, rows, filters("business_date"), theirs, filters("month"), values, laid)
		handler := identityApp().routes()
		code, created, text := createExport(handler, "ana", body)
		if code != 201 {
			t.Fatalf("create: %d %s", code, text)
		}
		response := do(handler, "ana", "GET", "/api/v1/exports/"+created.ID+"/download", "")
		sheets := sheetsOf(t, response.Body.Bytes())
		return sheetLines(sheets["xl/worksheets/sheet1.xml"]), recordMap(sheets["xl/worksheets/sheet2.xml"])
	}
	const values = `{"measure":0,"name":"Sales"},{"measure":1,"name":"Target"},{"measure":2,"name":"Average target"}`
	months, record := read(`"business_date@month"`, `"month@month"`, values, true)
	days, _ := read(`"business_date@day"`, `"month@month"`, values, true)
	whole := months[len(months)-1]
	if len(months) != 5 {
		t.Fatalf("three months and a total: %v", months)
	}
	sum := 0.0
	for _, line := range months[1:4] {
		if number(line["C"]) <= 0 {
			t.Errorf("a month without its target: %v", line)
		}
		sum += number(line["C"])
	}
	if math.Abs(sum-number(whole["C"])) > 1 {
		t.Errorf("the total %v is not that of its months %v", whole["C"], sum)
	}
	if byDay := number(days[len(days)-1]["C"]); math.Abs(byDay-sum) > 1 {
		t.Errorf("by day the target is %v, by month %v", byDay, sum)
	}
	if months[1]["D"] != nil && months[1]["D"] != "" || number(months[2]["D"]) <= 0 || (whole["D"] != nil && whole["D"] != "") {
		t.Errorf("an average is blank where a month is cut, and only there: %v", months)
	}
	quarters, _ := read(`"business_date@quarter"`, `"month@quarter"`, values, true)
	regions, _ := read(`"region","business_date@month"`, `"region","month@month"`, values, true)
	for name, lines := range map[string][]map[string]any{"quarters": quarters, "regions": regions} {
		column := map[string]string{"quarters": "C", "regions": "D"}[name]
		if got := number(lines[len(lines)-1][column]); math.Abs(got-sum) > 1 {
			t.Errorf("%s: the total is %v, want %v", name, got, sum)
		}
	}
	if text := strings.ReplaceAll(record[monthsSharedItem], "&#39;", "'"); !strings.HasPrefix(text, "The date filter covers part of Aug 2026 (12 of 31 days) and Oct 2026 (10 of 31 days), so those months' values from SALES_TARGETS are shared by days") {
		t.Errorf("record = %q", text)
	}
	if text := strings.ReplaceAll(record["Compared table&#39;s filters"], "&#39;", "'"); !strings.Contains(text, "read by whole months") {
		t.Errorf("the filters' line = %q", text)
	}
	if _, ok := record[filtersNotReachedItem]; ok {
		t.Error("the date filter reaches the compared table")
	}
	// One line a cell, as shares are written without a layout.
	shares, _ := read(`"business_date@month"`, `"month@month"`, `{"measure":1,"name":"Share","kind":"percentOfGrand"}`, false)
	total := 0.0
	for _, line := range shares[1:] {
		if strings.Contains(fmt.Sprint(line["A"]), "total") {
			continue
		}
		total += number(line["B"])
	}
	if math.Abs(total-1) > 1e-9 {
		t.Errorf("the shares add up to %v", total)
	}
}

// Hiding small groups beside a filter that cuts months: a month's figure is
// still shared by its days, and what would take part of a month from a whole
// one is blank, as the two side by side could give a small group away.
func TestACutMonthOfATableThatHidesSmallGroupsIsNotAddedToWholeOnes(t *testing.T) {
	body := `{"fileName":"F","format":"xlsx","pivot":{"source":"` + demoSource + `","rows":["business_date@month"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":5000,"hideSmall":{"below":2},"filters":[{"column":"business_date","operator":"between","value":"2026-08-20","valueTo":"2026-10-10"}]},"pivotOptions":{"layout":{},"compare":{"source":"DEMO.PUBLIC.SALES_TARGETS","rows":["month@month"],"columns":[],"measures":[{"function":"sum","column":"target_sales"}],"limit":5000,"filters":[{"column":"month","operator":"between","value":"2026-08-20","valueTo":"2026-10-10"}]},"values":[{"measure":0,"name":"Sales"},{"measure":1,"name":"Target"}]}}`
	handler := identityApp().routes()
	code, created, text := createExport(handler, "ana", body)
	if code != 201 {
		t.Fatalf("create: %d %s", code, text)
	}
	response := do(handler, "ana", "GET", "/api/v1/exports/"+created.ID+"/download", "")
	if response.Code != 200 {
		t.Fatalf("download: %d %s", response.Code, response.Body)
	}
	sheets := sheetsOf(t, response.Body.Bytes())
	lines := sheetLines(sheets["xl/worksheets/sheet1.xml"])
	if len(lines) != 5 {
		t.Fatalf("three months and a total: %v", lines)
	}
	for _, line := range lines[1:4] {
		if number(line["C"]) <= 0 {
			t.Errorf("a month without its share of the target: %v", line)
		}
	}
	if total := lines[4]["C"]; total != nil && total != "" {
		t.Errorf("the target's total takes part of a month from whole ones: %v", total)
	}
	record := recordMap(sheets["xl/worksheets/sheet2.xml"])
	if text := record[monthsSharedItem]; !strings.Contains(text, "are shared by days") || !strings.Contains(text, "could give a small group away") {
		t.Errorf("record = %q", text)
	}
}

// Steward, round 37: a filter with no end kept the whole of the last month's
// target while its sales stopped mid-month. The data ends Oct 27, so it gives
// what a filter up to then gives.
func TestAFilterWithNoEndSharesTheMonthTheDataEndsIn(t *testing.T) {
	read := func(filters string) (any, string) {
		body := fmt.Sprintf(`{"fileName":"F","format":"xlsx","pivot":{"source":"%s","rows":["business_date@month"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":5000%s},"pivotOptions":{"layout":{},"compare":{"source":"DEMO.PUBLIC.SALES_TARGETS","rows":["month@month"],"columns":[],"measures":[{"function":"sum","column":"target_sales"}],"limit":5000%s},"values":[{"measure":0,"name":"Sales"},{"measure":1,"name":"Target"}]}}`,
			demoSource, strings.ReplaceAll(filters, "COLUMN", "business_date"), strings.ReplaceAll(filters, "COLUMN", "month"))
		handler := identityApp().routes()
		code, created, text := createExport(handler, "ana", body)
		if code != 201 {
			t.Fatalf("create: %d %s", code, text)
		}
		sheets := sheetsOf(t, do(handler, "ana", "GET", "/api/v1/exports/"+created.ID+"/download", "").Body.Bytes())
		lines := sheetLines(sheets["xl/worksheets/sheet1.xml"])
		return lines[len(lines)-1]["C"], recordMap(sheets["xl/worksheets/sheet2.xml"])[monthsSharedItem]
	}
	open, record := read(`,"filters":[{"column":"COLUMN","operator":"on_or_after","value":"2026-09-15"}]`)
	closed, _ := read(`,"filters":[{"column":"COLUMN","operator":"between","value":"2026-09-15","valueTo":"2026-10-27"}]`)
	if math.Abs(number(open)-number(closed)) > 1 || number(open) <= 0 {
		t.Errorf("the target is %v with no end, %v up to the data's end", open, closed)
	}
	if !strings.Contains(record, "data that ends Oct 27, 2026") || !strings.Contains(record, "Oct 2026 (27 of 31 days)") {
		t.Errorf("record = %q", record)
	}
}
