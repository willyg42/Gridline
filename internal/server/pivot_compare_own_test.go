package server

import (
	"fmt"
	"math"
	"net/http"
	"regexp"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

const (
	oneRestaurant = `,"filters":[{"column":"restaurant","operator":"equals","value":"R1001"}]`
	// calculatedFilter keeps the rows a calculated column passes.
	calculatedFilter = `,"calculatedColumns":[{"key":"__calculated__busy","name":"Busy","type":"number","expression":"=[transactions]*2"}],"filters":[{"column":"__calculated__busy","operator":"greater_than","value":"700"},{"column":"restaurant","operator":"equals","value":"R1001"}]`
)

var (
	sheetCell = regexp.MustCompile(`(?s)<c(?: [^>]*?)?(?:/>|>(.*?)</c>)`)
	cellText  = regexp.MustCompile(`(?s)<t[^>]*>(.*?)</t>`)
	cellValue = regexp.MustCompile(`<v>(.*?)</v>`)
)

// sheetLines are a sheet's rows as their cells by column letter: text or numbers.
func sheetLines(sheet string) []map[string]any {
	var out []map[string]any
	for _, row := range strings.Split(sheet, "<row")[1:] {
		line := map[string]any{}
		for at, cell := range sheetCell.FindAllStringSubmatch(row, -1) {
			column := string(rune('A' + at))
			if text := cellText.FindStringSubmatch(cell[1]); text != nil {
				line[column] = text[1]
			} else if value := cellValue.FindStringSubmatch(cell[1]); value != nil {
				var number float64
				if _, err := fmt.Sscanf(value[1], "%g", &number); err == nil {
					line[column] = number
				}
			}
		}
		out = append(out, line)
	}
	return out
}

func number(value any) float64 {
	found, _ := value.(float64)
	return found
}

// A pivot filtered by a field the compared table lacks shows its own rows
// only, and that table's totals add up exactly those, however the dates are
// grouped and wherever the total stands.
func TestComparedTotalsAddUpTheRowsShown(t *testing.T) {
	for _, bucket := range []string{"day", "week", "month", "quarter", "year"} {
		theirs := bucket
		if bucket == "day" || bucket == "week" {
			theirs = "month"
		}
		for name, narrowed := range map[string]string{
			"a filter":            oneRestaurant,
			"a search":            `,"search":"R1001"`,
			"a calculated column": calculatedFilter,
		} {
			t.Run(bucket+" "+name, func(t *testing.T) {
				rows := fmt.Sprintf(`"rows":["business_date@%s"],"columns":[]`, bucket)
				others := fmt.Sprintf(`"rows":["month@%s"],"columns":[]`, theirs)
				sheet, _ := comparedFile(t, rows, others, narrowed, "", false)
				lines := sheetLines(sheet)
				sum, shown := 0.0, 0
				for _, line := range lines[1 : len(lines)-1] {
					if number(line["B"]) == 0 {
						t.Errorf("a row the pivot does not have: %v", line)
					}
					sum += number(line["C"])
					shown++
				}
				total := number(lines[len(lines)-1]["C"])
				if shown == 0 || total == 0 || math.Abs(total-sum) > total*1e-9 {
					t.Fatalf("%d rows add up to %v under a total of %v", shown, sum, total)
				}
			})
		}
	}
}

// Subtotals, column totals and the total column do too.
func TestComparedSubtotalsAndColumnTotalsAddUpTheRowsShown(t *testing.T) {
	near := func(a, b float64) bool { return math.Abs(a-b) <= math.Max(math.Abs(a), 1)*1e-9 }
	for _, bucket := range []string{"month", "week"} {
		// Two restaurants of different regions, so each region lacks months.
		const two = `,"filters":[{"column":"restaurant","operator":"in_list","values":["R1001","R1002","R1003"]}]`
		sheet, _ := comparedFile(t, fmt.Sprintf(`"rows":["region","business_date@%s"],"columns":[]`, bucket), `"rows":["region","month@month"],"columns":[]`, two, "", false)
		lines := sheetLines(sheet)
		all, regions := 0.0, 0
		for _, line := range lines[1:] {
			label := fmt.Sprint(line["A"])
			switch {
			case strings.HasPrefix(label, "Grand total"):
				if !near(number(line["D"]), all) {
					t.Errorf("%s: grand total %v, rows %v", bucket, line["D"], all)
				}
			case line["B"] == "Total":
				regions++
			default:
				all += number(line["D"])
			}
		}
		if regions < 2 || all == 0 {
			t.Fatalf("%s: %d subtotals over %v in %v", bucket, regions, all, lines[:min(3, len(lines))])
		}
		subtotals := 0.0
		for _, line := range lines[1:] {
			if line["B"] == "Total" {
				subtotals += number(line["D"])
			}
		}
		if !near(subtotals, all) {
			t.Errorf("%s: subtotals add up to %v, rows to %v", bucket, subtotals, all)
		}

		wide, _ := comparedFile(t, fmt.Sprintf(`"rows":["region"],"columns":["business_date@%s"]`, bucket), `"rows":["region"],"columns":["month@month"]`, two, "", false)
		table := sheetLines(wide)
		last := table[len(table)-1]
		down, body := map[string]float64{}, 0
		for _, line := range table {
			if _, isNumber := line["B"].(float64); !isNumber && line["C"] == nil && len(line) < 3 {
				continue
			}
			if strings.HasPrefix(fmt.Sprint(line["A"]), "Grand total") {
				continue
			}
			for column, value := range line {
				down[column] += number(value)
			}
			body++
		}
		if body < 2 || len(last) < 5 {
			t.Fatalf("%s: %d rows, last %v", bucket, body, last)
		}
		for column, value := range last {
			if column != "A" && !near(number(value), down[column]) {
				t.Errorf("%s: column %s totals %v over cells of %v", bucket, column, value, down[column])
			}
		}
	}
}

// A Top N keeps some rows; Other and the total cover the others too, which
// are the pivot's own and no more.
func TestATopNBesideAFilteredTableCoversItsOwnRows(t *testing.T) {
	const two = `,"filters":[{"column":"restaurant","operator":"in_list","values":["R1001","R1002","R1003"]}]`
	fields, others := `"rows":["business_date@month"],"columns":[]`, `"rows":["month@month"],"columns":[]`
	whole, _ := comparedFile(t, fields, others, two, "", false)
	want := lineOf(t, whole, "Grand total")
	for _, rule := range []string{topThree, `,"rowRule":{"measureIndex":0,"direction":"desc","operator":"greater_than","value":1}`} {
		cut, _ := comparedFile(t, fields, others, two+rule, "", true)
		if got := lineOf(t, cut, "Grand total"); !sameNumbers(got, want) {
			t.Errorf("the total changed with %s: %v, want %v", rule, got, want)
		}
	}
	cut, _ := comparedFile(t, fields, others, two+topThree, "", true)
	lines := sheetLines(cut)
	sum := 0.0
	for _, line := range lines[1 : len(lines)-1] {
		sum += number(line["C"])
	}
	if total := number(lines[len(lines)-1]["C"]); math.Abs(total-sum) > total*1e-9 || len(lines) != 6 {
		t.Errorf("three rows and Other add up to %v under %v (%d lines)", sum, total, len(lines))
	}
}

// A text file has the same lines, and a share of the other table's total is
// of the total those lines make.
func TestATextFileKeepsToThePivotsOwnRows(t *testing.T) {
	handler := identityApp().routes()
	lines := func(kind string) []string {
		body := fmt.Sprintf(`{"fileName":"F","format":"csv","pivot":{"source":"%s","rows":["business_date@month"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":5000%s},"pivotOptions":{"compare":{"source":"DEMO.PUBLIC.SALES_TARGETS","rows":["month@month"],"columns":[],"measures":[{"function":"sum","column":"target_sales"}],"limit":5000},"values":[{"measure":0,"name":"Sales"},{"measure":1,"name":"Target"%s}]}}`, demoSource, oneRestaurant, kind)
		code, created, text := createExport(handler, "ana", body)
		if code != http.StatusCreated {
			t.Fatalf("create: %d %s", code, text)
		}
		response := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
		return strings.Split(strings.TrimSpace(response.Body.String()), "\n")[1:]
	}
	if got := lines(""); len(got) == 0 || len(got) > 12 {
		t.Fatalf("%d lines", len(got))
	}
	sum := 0.0
	for _, line := range lines(`,"kind":"percentOfGrand"`) {
		var share float64
		cells := strings.Split(strings.TrimSpace(line), ",")
		if _, err := fmt.Sscanf(cells[len(cells)-1], "%g", &share); err != nil {
			t.Fatalf("no share in %q", line)
		}
		sum += share
	}
	if math.Abs(sum-1) > 1e-9 {
		t.Errorf("the shares add up to %v", sum)
	}
}

// What cannot be added up is blank, unless every line of the other table is there.
func TestAnAverageOverSomeOfTheRowsIsBlank(t *testing.T) {
	measures := []model.AggregateMeasure{{Function: "sum"}, {Function: "avg"}, {Function: "max"}, {Function: "count_distinct"}}
	full := &comparedCells{columns: make([]model.ExportColumn, 4), fields: 2, lines: [][]any{
		{"West", "2026-01-01", "10.10", 1.0, "4", 2.0}, {"West", "2026-02-01", 20.0, 3.0, 9.0, 2.0}, {"East", "2026-01-01", 5.0, 5.0, 5.0, 1.0},
	}, used: make([]bool, 3), byFields: map[string]int{}}
	for index, line := range full.lines {
		full.byFields[fieldsKey(line[:2])] = index
	}
	totals := &comparedTotals{full: full, measures: measures, leaf: [][]any{{"West", "2026-01-01", 1.0}, {"East", "2026-01-01", 1.0}}, rows: 2, fields: 2, ownRows: true}
	level := &comparedCells{columns: full.columns, fields: 1, lines: [][]any{{"West", 30.0, 2.0, 9.0, 3.0}, {"East", 5.0, 5.0, 5.0, 1.0}}, byFields: map[string]int{"West": 0, "East": 1}}
	got := totals.forLevel(1, false).addUp(level).lines
	if fmt.Sprint(got) != "[[West 10.1 <nil> 4 <nil>] [East 5 5 5 1]]" {
		t.Fatalf("got %v", got)
	}
}

func TestFiltersTheComparedTableIsNotReadUnder(t *testing.T) {
	pivot := model.PivotSpec{Rows: []string{"region", "business_date@week"}, Filters: []model.Filter{{Column: "restaurant", Operator: "equals", Value: "West"}, {Column: "region", Operator: "equals", Value: "West"}}, PivotFilters: []model.Filter{{Column: "business_date", Operator: "between", Value: "2026-01-05", ValueTo: "2026-06-07"}}}
	compare := model.PivotSpec{Rows: []string{"area", "month@month"}, Filters: []model.Filter{{Column: "area", Operator: "equals", Value: "West"}}, PivotFilters: []model.Filter{{Column: "month", Operator: "between", Value: "2026-01-01", ValueTo: "2026-06-07"}}}
	left := filtersNotReached(pivot, compare)
	if len(left) != 1 || left[0].Column != "restaurant" {
		t.Fatalf("left = %+v", left)
	}
	pivot.Filters = pivot.Filters[1:]
	if comparedOwnRows(pivot, compare) {
		t.Error("both tables have every filter")
	}
	pivot.Search = "pizza"
	if !comparedOwnRows(pivot, compare) {
		t.Error("a search reads only the pivot's own table")
	}
}

// The record and the email say which filters the other table was not read
// under, and nothing when it has them all.
func TestTheRecordSaysWhichFiltersDidNotReachTheComparedTable(t *testing.T) {
	compare := &model.PivotSpec{Source: "DEMO.PUBLIC.SALES_TARGETS", Rows: []string{"region"}, Filters: []model.Filter{{Column: "region", Operator: "equals", Value: "West"}}}
	region := model.Filter{Column: "region", Operator: "equals", Value: "West"}
	restaurant := model.Filter{Column: "restaurant", Operator: "equals", Value: "R1001"}
	for _, each := range []struct {
		search  string
		filters []model.Filter
		want    string
	}{
		{"", []model.Filter{region}, ""},
		{"", []model.Filter{region, restaurant}, "Restaurant is not in SALES_TARGETS, so its figures are for every restaurant"},
		{"", []model.Filter{{Column: "net_sales", Operator: "greater_than", Value: "5"}}, "Net sales is not in SALES_TARGETS, so its figures are not filtered by it"},
		{"", []model.Filter{restaurant, {Column: "status", Operator: "equals", Value: "Watch"}}, "Restaurant and Status are not in SALES_TARGETS, so its figures are not filtered by them"},
		{"pizza", []model.Filter{region}, "The search does not reach SALES_TARGETS, so its figures are not narrowed by it"},
		{"pizza", []model.Filter{restaurant}, "Restaurant is not in SALES_TARGETS, so its figures are for every restaurant; the search does not reach it either"},
		{"", []model.Filter{{Column: "region", Operator: "equals", Value: "East", GroupLogic: "or"}, restaurant}, "Restaurant is not in SALES_TARGETS, so its figures are for every restaurant"},
	} {
		ticket := model.ExportTicket{Pivot: &model.PivotSpec{Source: demoSource, Rows: []string{"region"}, Search: each.search, Filters: each.filters},
			Labels:        map[string]string{"region": "Region", "restaurant": "Restaurant", "status": "Status", "net_sales": "Net sales"},
			CompareLabels: map[string]string{"region": "Region", "month": "Month", "target_sales": "Target sales"}}
		ticket.PivotOptions.Compare = compare
		if got := notReachedText(ticket); got != each.want {
			t.Errorf("got %q, want %q", got, each.want)
		}
		lines := 0
		for _, line := range exportSourceLines(ticket) {
			if line[0] == filtersNotReachedItem {
				lines++
			}
		}
		if want := min(1, len(each.want)); lines != want {
			t.Errorf("the record has %d lines of it, want %d", lines, want)
		}
		if text := narrowedLines(ticket, nil, &model.SliceExportStream{}); each.want != "" && !strings.Contains(text, each.want) {
			t.Errorf("the message leaves it out: %q", text)
		}
	}
	_, record := comparedFile(t, `"rows":["region"],"columns":[]`, `"rows":["region"],"columns":[]`, oneRestaurant, "", false)
	if record[filtersNotReachedItem] != "Restaurant is not in SALES_TARGETS, so its figures are for every restaurant" {
		t.Errorf("record = %v", record)
	}
}

// A share of a parent of the other table's value is of its group's total as
// the group's line shows it: under a Top N, over the rows shown.
func TestAShareOfAParentIsOfTheRowsThePivotHas(t *testing.T) {
	const two = `,"filters":[{"column":"restaurant","operator":"in_list","values":["R1001","R1002","R1003"]}]`
	pivot := func(rule, kind string) []map[string]any {
		body := fmt.Sprintf(`{"fileName":"F","format":"xlsx","pivot":{"source":"%s","rows":["region","business_date@month"],"columns":[],"measures":[{"function":"sum","column":"net_sales"}],"limit":5000%s},"pivotOptions":{"compare":{"source":"DEMO.PUBLIC.SALES_TARGETS","rows":["region","month@month"],"columns":[],"filters":[],"measures":[{"function":"sum","column":"target_sales"}],"limit":5000},"values":[{"measure":0,"name":"Sales"},{"measure":1,"name":"Target","kind":"%s"}],"layout":{}}}`, demoSource, two+rule, kind)
		handler := identityApp().routes()
		code, created, text := createExport(handler, "ana", body)
		if code != http.StatusCreated {
			t.Fatalf("create: %d %s", code, text)
		}
		response := do(handler, "ana", http.MethodGet, "/api/v1/exports/"+created.ID+"/download", "")
		if response.Code != http.StatusOK {
			t.Fatalf("download: %d %s", response.Code, response.Body)
		}
		return sheetLines(sheetsOf(t, response.Body.Bytes())["xl/worksheets/sheet1.xml"])
	}
	// byMonth is column D by region and month, and each region's sum.
	byMonth := func(lines []map[string]any) (map[string]float64, map[string]float64) {
		cells, sums, region := map[string]float64{}, map[string]float64{}, ""
		for _, line := range lines[1:] {
			if name, ok := line["A"].(string); ok && name != "" {
				region = name
			}
			month := fmt.Sprint(line["B"])
			if line["B"] == nil || strings.HasPrefix(month, "Total") || strings.Contains(region, "total") || strings.Contains(region, "Total") {
				continue
			}
			cells[region+" "+month] = number(line["D"])
			sums[region] += number(line["D"])
		}
		return cells, sums
	}
	targets, regions := byMonth(pivot("", ""))
	for name, rule := range map[string]string{"every row": "", "top 2 months": `,"rowRule":{"measureIndex":0,"direction":"desc","limit":2,"field":"business_date@month"}`} {
		shares, _ := byMonth(pivot(rule, "percentOfParentRow"))
		if len(shares) == 0 || (rule != "" && len(shares) >= len(targets)) {
			t.Fatalf("%s: %d rows of %d", name, len(shares), len(targets))
		}
		for at, share := range shares {
			region, _, _ := strings.Cut(at, " ")
			whole := regions[region]
			if rule != "" {
				whole = 0
				for other := range shares {
					if of, _, _ := strings.Cut(other, " "); of == region {
						whole += targets[other]
					}
				}
			}
			if want := targets[at] / whole; targets[at] == 0 || math.Abs(share-want) > 1e-9 {
				t.Errorf("%s: %s is %v, want %v", name, at, share, want)
			}
		}
	}
}

// A file of one line per cell has no subtotals, so a share of a parent's total
// is said to lack its groups' own shares.
func TestAFileOfCellsSaysItLacksTheSubtotalsItsSharesAreOf(t *testing.T) {
	ticket := model.ExportTicket{Format: "jsonl", Pivot: &model.PivotSpec{Source: demoSource, Rows: []string{"region", "status"}}}
	ticket.PivotOptions.Values = []model.PivotExportValue{{Measure: 0, Kind: "percentOfParentRow"}}
	if text := narrowedLines(ticket, nil, &model.SliceExportStream{}); !strings.Contains(text, "Subtotals and the grand total") {
		t.Errorf("message = %q", text)
	}
	ticket.Format = "xlsx"
	if text := parentTotalsAbsentText(ticket); text != "" {
		t.Errorf("an Excel file has them: %q", text)
	}
}
