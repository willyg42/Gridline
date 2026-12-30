package model

import (
	"math"
	"reflect"
	"strings"
	"testing"
)

// These cases are the browser's (web/app/partial-periods.test.js), so an
// export leaves out the same partial periods as the pivot on screen.
func TestWholePeriodsKeepTheWholeWeeksMonthsQuartersOrYearsOfTheData(t *testing.T) {
	span := DateSpan{Column: "business_date", First: "2025-10-28", Last: "2026-10-27"}
	ranges := map[string][2]string{
		"week":  {"2025-11-03", "2026-10-25"}, // Tuesday to Tuesday keeps Monday to Sunday weeks
		"month": {"2025-11-01", "2026-09-30"},
	}
	for bucket, want := range ranges {
		first, last, ok := wholePeriodRange(span, bucket)
		if !ok || first != want[0] || last != want[1] {
			t.Fatalf("%s: %s to %s (%v), want %s to %s", bucket, first, last, ok, want[0], want[1])
		}
	}
	if first, last, ok := wholePeriodRange(DateSpan{First: "2026-01-01", Last: "2026-03-31"}, "quarter"); !ok || first != "2026-01-01" || last != "2026-03-31" {
		t.Fatalf("an already whole quarter: %s to %s", first, last)
	}
	if _, _, ok := wholePeriodRange(span, "year"); ok {
		t.Fatal("no year is covered in full")
	}

	months := WholePeriodsOf([]string{"region", "business_date@month"}, []DateSpan{span})
	want := []Filter{{Column: "business_date", Operator: "between", Value: "2025-11-01", ValueTo: "2026-09-30", Group: "whole-periods", GroupLogic: "and"}}
	if !reflect.DeepEqual(months.Filters(), want) {
		t.Fatalf("filters = %#v", months.Filters())
	}
	both := WholePeriodsOf([]string{"business_date@week", "business_date@month"}, []DateSpan{span})
	if len(both.Kept) != 1 || both.Kept[0].First != "2025-11-03" || both.Kept[0].Last != "2026-09-30" {
		t.Fatalf("grouped two ways, the days are whole in both: %#v", both.Kept)
	}
	if none := WholePeriodsOf([]string{"business_date@year"}, []DateSpan{span}); !none.None || none.Period != "year" {
		t.Fatalf("no whole year: %#v", none)
	}
	// With no whole year, every year of the data is partial, so none is
	// called the latest complete one.
	if none := WholePeriodsOf([]string{"business_date@year"}, []DateSpan{span}); !none.Partial("business_date@year", "2026-01-01") || !none.Partial("business_date@year", "2025-01-01") {
		t.Fatalf("with no whole year each year is partial: %#v", none)
	}
	if days := WholePeriodsOf([]string{"region", "business_date@day"}, []DateSpan{span}); len(days.Filters()) != 0 || days.None {
		t.Fatalf("a day is always whole: %#v", days)
	}
	if fiscal := WholePeriodsOf([]string{"business_date@fq4"}, []DateSpan{span}); len(fiscal.Kept) != 0 {
		t.Fatalf("fiscal periods are left as they are: %#v", fiscal)
	}
}

func TestAnExportShowsAValueAgainstAnotherOfTheSameLine(t *testing.T) {
	cases := []struct {
		kind        string
		value, base float64
		want        any
	}{
		{"diffFromValue", 925, 1000, -75.0},
		{"percentDiffFromValue", 925, 1000, -0.075},
		{"percentDiffFromValue", -50, -100, 0.5},
		{"percentOfValue", 925, 1000, 0.925},
		{"percentOfValue", 10, 0, nil},
		{"percentDiffFromValue", 10, 0, nil},
	}
	for _, item := range cases {
		if got := ShownValue(item.kind, item.value, item.base, true, true); got != item.want {
			t.Fatalf("%s of %v against %v = %#v, want %#v", item.kind, item.value, item.base, got, item.want)
		}
	}
	if got := ShownValue("diffFromValue", 6137763755186.4, 6137770714396.8, true, true); got != -6959210.4 {
		t.Fatalf("a difference of two large totals keeps only the digits they hold: %v", got)
	}
	if got := ShownValue("diffFromValue", 1, 0, true, false); got != nil {
		t.Fatalf("against a blank value = %#v", got)
	}
}

func TestPivotExportOptionsNameValuesOfThePivotAndAKindAnExportCanWrite(t *testing.T) {
	good := PivotExportOptions{WholePeriods: true, Values: []PivotExportValue{{Measure: 0, Name: "  Sales "}, {Measure: 0, Kind: "percentOfValue", CompareTo: 1}, {Measure: 1, CompareTo: 7}}}
	if err := ValidatePivotExportOptions(&good, 2); err != nil {
		t.Fatal(err)
	}
	if good.Values[0].Name != "Sales" || good.Values[2].CompareTo != 0 {
		t.Fatalf("names are trimmed, and a value shown as it is compares with nothing: %#v", good.Values)
	}
	for name, options := range map[string]PivotExportOptions{
		"a running total":   {Values: []PivotExportValue{{Kind: "runningTotal", CompareTo: 1}}},
		"itself":            {Values: []PivotExportValue{{Kind: "diffFromValue", CompareTo: 0}}},
		"a value not there": {Values: []PivotExportValue{{Measure: 5}}},
		"another not there": {Values: []PivotExportValue{{Kind: "diffFromValue", CompareTo: 5}}},
		"a long name":       {Values: []PivotExportValue{{Name: strings.Repeat("x", 81)}}},
		"too many columns":  {Values: make([]PivotExportValue, MaximumPivotExportValues+1)},
	} {
		if err := ValidatePivotExportOptions(&options, 2); err == nil {
			t.Fatalf("%s is refused", name)
		}
	}
}

func TestAComparedTablesPivotMatchesEachFieldOfThePivot(t *testing.T) {
	pivot := PivotSpec{Source: "S", Rows: []string{"region"}, Columns: []string{"business_date@month"}, Measures: []AggregateMeasure{{Function: "sum", Column: "net_sales"}}, Limit: 500}
	targets := &PivotSpec{Source: "T", Rows: []string{"region"}, Columns: []string{"month@month"}, Measures: []AggregateMeasure{{Function: "sum", Column: "target"}}, Limit: 500}
	if err := ValidateComparedPivot(pivot, targets); err != nil {
		t.Fatal(err)
	}
	if got := (PivotExportOptions{Compare: targets}).Summaries(pivot); got != 2 {
		t.Fatalf("summaries = %d, the pivot's and then the compared table's", got)
	}
	for name, change := range map[string]func(*PivotSpec){
		"a missing field": func(p *PivotSpec) { p.Columns = nil },
		"an extra field":  func(p *PivotSpec) { p.Rows = append(p.Rows, "status") },
		"no table":        func(p *PivotSpec) { p.Source = " " },
		"a search":        func(p *PivotSpec) { p.Search = "x" },
		"a ranking":       func(p *PivotSpec) { p.RowRule = &PivotRowRule{} },
		"no values":       func(p *PivotSpec) { p.Measures = nil },
	} {
		compare := *targets
		compare.Rows = append([]string(nil), targets.Rows...)
		compare.Columns = append([]string(nil), targets.Columns...)
		change(&compare)
		if err := ValidateComparedPivot(pivot, &compare); err == nil {
			t.Fatalf("%s is refused", name)
		}
	}
}

func TestAValueColumnsFormatMustBeANumberFormat(t *testing.T) {
	for _, code := range []string{`"$"#,##0.00`, `0.0%`, `#,##0.0,,"M"_);(#,##0.0,,"M");"–"_)`, `#,##0`, `[Red]-0.0`} {
		options := PivotExportOptions{Values: []PivotExportValue{{Measure: 0, Code: code}}}
		if err := ValidatePivotExportOptions(&options, 1); err != nil {
			t.Errorf("%s: %v", code, err)
		}
	}
	for _, code := range []string{`"unclosed`, `<x/>`, `=SUM(A1)`, strings.Repeat("0", 121)} {
		options := PivotExportOptions{Values: []PivotExportValue{{Measure: 0, Code: code}}}
		if err := ValidatePivotExportOptions(&options, 1); err == nil {
			t.Errorf("%q was accepted", code)
		}
	}
}

func TestAFlagMarksAValueAsThePivotDoes(t *testing.T) {
	higher := PivotExportFlag{Direction: "higher", Tolerance: 1, Zero: 0.0005}
	cases := []struct {
		name        string
		kind        string
		value, base float64
		want        string
	}{
		{"a miss beyond the band", "percentOfValue", 90, 100, "worse"},
		{"a beat beyond the band", "percentOfValue", 105, 100, "better"},
		{"within ±1% is on plan", "percentOfValue", 99.5, 100, ""},
		{"no change", "diffFromValue", 100, 100, ""},
		{"no base", "percentDiffFromValue", 5, 0, ""},
	}
	for _, test := range cases {
		if got := higher.Mark(test.kind, test.value, test.base); got != test.want {
			t.Errorf("%s: %q, want %q", test.name, got, test.want)
		}
	}
	cost := PivotExportFlag{Direction: "lower"}
	if cost.Mark("diffFromValue", 90, 100) != "better" || cost.Mark("diffFromValue", 110, 100) != "worse" {
		t.Error("lower is better: under budget is favourable")
	}
	// 99.96% reads 100.0% at one decimal: on target, no mark.
	if (PivotExportFlag{Direction: "higher", Zero: 0.0005}).Mark("percentOfValue", 99.96, 100) != "" {
		t.Error("a share that reads 100.0% is on target")
	}
}

func TestPartialPeriodsAreKnownByTheirData(t *testing.T) {
	periods := WholePeriodsOf([]string{"d@month"}, []DateSpan{{Column: "d", First: "2025-10-27", Last: "2026-10-27"}})
	if !periods.HasPartial("d@month") || periods.HasPartial("region") {
		t.Fatalf("partial months at both ends: %+v", periods)
	}
	whole := WholePeriodsOf([]string{"d@month"}, []DateSpan{{Column: "d", First: "2025-11-01", Last: "2026-09-30"}})
	if whole.HasPartial("d@month") {
		t.Fatalf("whole months only: %+v", whole)
	}
}

func TestAChartToDrawNamesAKnownTypeAndAWrittenValue(t *testing.T) {
	nan, target := math.NaN(), 0.25
	combo := PivotExportOptions{Chart: &PivotExportChart{Type: "bar", Value: 0, Lines: []int{1}, Target: &target, Sorted: true}}
	if err := ValidatePivotExportOptions(&combo, 2); err != nil {
		t.Errorf("bars of the first value, a line of the second and a target: %v", err)
	}
	also := PivotExportOptions{Chart: &PivotExportChart{Type: "line", Value: 0, Lines: []int{1}}}
	if err := ValidatePivotExportOptions(&also, 2); err != nil {
		t.Errorf("a line chart also plotting the second value: %v", err)
	}
	titled := PivotExportOptions{Chart: &PivotExportChart{Type: "bar", Value: 0, XTitle: "  Month ", YTitle: "Sales"}}
	if err := ValidatePivotExportOptions(&titled, 2); err != nil || titled.Chart.XTitle != "Month" {
		t.Errorf("axis titles, trimmed: %v %q", err, titled.Chart.XTitle)
	}
	area := PivotExportOptions{Chart: &PivotExportChart{Type: "line", Value: 0, Area: true}}
	if err := ValidatePivotExportOptions(&area, 2); err != nil {
		t.Errorf("a line chart can be an area: %v", err)
	}
	valid := PivotExportOptions{Chart: &PivotExportChart{Type: "line", Value: 1, Title: "  Sales  "}}
	if err := ValidatePivotExportOptions(&valid, 2); err != nil || valid.Chart.Title != "Sales" {
		t.Errorf("a line of the second value: %v %q", err, valid.Chart.Title)
	}
	for name, options := range map[string]PivotExportOptions{
		"an unknown type":       {Chart: &PivotExportChart{Type: "radar"}},
		"a value not written":   {Chart: &PivotExportChart{Type: "bar", Value: 2}},
		"a negative value":      {Chart: &PivotExportChart{Type: "bar", Value: -1}},
		"past the written ones": {Values: []PivotExportValue{{Measure: 0}}, Chart: &PivotExportChart{Type: "pie", Value: 1}},
		"a long title":          {Chart: &PivotExportChart{Type: "bar", Title: strings.Repeat("x", 201)}},
		"lines over a pie":      {Chart: &PivotExportChart{Type: "pie", Lines: []int{1}}},
		"the value as its line": {Chart: &PivotExportChart{Type: "bar", Lines: []int{0}}},
		"a line not written":    {Chart: &PivotExportChart{Type: "bar", Lines: []int{2}}},
		"a target not a number": {Chart: &PivotExportChart{Type: "bar", Target: &nan}},
		"bars drawn as an area": {Chart: &PivotExportChart{Type: "bar", Area: true}},
		"a pie's axis title":    {Chart: &PivotExportChart{Type: "pie", XTitle: "Region"}},
		"a long axis title":     {Chart: &PivotExportChart{Type: "bar", YTitle: strings.Repeat("x", 61)}},
	} {
		if err := ValidatePivotExportOptions(&options, 2); err == nil {
			t.Errorf("%s is refused", name)
		}
	}
}

func TestAValueAgainstThePreviousColumnComparesWithItself(t *testing.T) {
	options := PivotExportOptions{Values: []PivotExportValue{{Measure: 1, Kind: "percentDiffFromPreviousColumn", CompareTo: 0}}}
	if err := ValidatePivotExportOptions(&options, 2); err != nil || options.Values[0].CompareTo != 1 {
		t.Fatalf("accepted, against itself: %v %+v", err, options.Values[0])
	}
	if got := ShownValue("percentDiffFromPreviousColumn", 110, 100, true, true); got != 0.1 {
		t.Errorf("worked out as a %% difference: %v", got)
	}
	if got := (PivotExportFlag{Direction: "higher", Zero: 0.0005}).Mark("percentDiffFromPreviousColumn", 100.01, 100); got != "" {
		t.Errorf("a change too small to show at its percent precision has no mark: %q", got)
	}
}

// supply (round 28): "the latest whole week that has data", whatever today is.
func TestTheLatestWholePeriodsAreCountedBackFromTheData(t *testing.T) {
	span := []DateSpan{{Column: "d", First: "2025-10-28", Last: "2026-10-27"}}
	for _, check := range []struct {
		fields      []string
		latest      int
		first, last string
		kept        int
	}{
		{[]string{"d@week"}, 1, "2026-10-19", "2026-10-25", 1},
		{[]string{"region", "d@month"}, 2, "2026-08-01", "2026-09-30", 2},
		{[]string{"d@month"}, 60, "2025-11-01", "2026-09-30", 11},
		{[]string{"d@quarter"}, 2, "2026-04-01", "2026-09-30", 2},
		// Two months of a year that is not over.
		{[]string{"d@year", "d@month"}, 2, "2026-08-01", "2026-09-30", 2},
		{[]string{"d@month"}, 0, "2025-11-01", "2026-09-30", 0},
	} {
		periods := LatestWholePeriodsOf(check.fields, span, check.latest)
		if len(periods.Kept) != 1 || periods.Kept[0].First != check.first || periods.Kept[0].Last != check.last || periods.Kept[0].Latest != check.kept {
			t.Errorf("%v, latest %d: %+v", check.fields, check.latest, periods)
		}
	}
	if none := LatestWholePeriodsOf([]string{"d@year"}, span, 1); !none.None {
		t.Errorf("no whole year: %+v", none)
	}
	// Monthly figures dated by the first of the month cover the whole month.
	if monthly := LatestWholePeriodsOf([]string{"d@month"}, []DateSpan{{Column: "d", First: "2025-11-01", Last: "2026-10-01", MonthStarts: true}}, 1); monthly.None || monthly.Kept[0].First != "2026-10-01" || monthly.Kept[0].Last != "2026-10-31" {
		t.Errorf("monthly data: %+v", monthly)
	}
	for _, options := range []PivotExportOptions{{WholePeriods: true, LatestPeriods: -1}, {WholePeriods: true, LatestPeriods: MaximumLatestPeriods + 1}, {LatestPeriods: 2}} {
		if ValidatePivotExportOptions(&options, 1) == nil {
			t.Errorf("accepted %+v", options)
		}
	}
}
