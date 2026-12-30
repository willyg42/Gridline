package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"math"
	"net/http"
	"net/http/httptest"
	"slices"
	"sort"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// peopleProvider is a table of one row per person, small enough to know who is
// in each group: the salaries are chosen so that no two groups of them share a
// sum, an average, a median or an extreme.
type peopleProvider struct {
	demo.Provider
	rows []map[string]any
	// asked are the requests it was sent.
	asked *[]model.AggregateSpec
}

const peopleSource = "HR.PUBLIC.PEOPLE"

// people has these many in each department, site and grade.
func people(sizes map[[3]string]int) peopleProvider {
	provider := peopleProvider{asked: &[]model.AggregateSpec{}}
	keys := make([][3]string, 0, len(sizes))
	for key := range sizes {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool { return fmt.Sprint(keys[i]) < fmt.Sprint(keys[j]) })
	salary := 50000.0
	for at, key := range keys {
		for person := range sizes[key] {
			salary += 1009 + float64((at*37+person*101)%997)
			provider.rows = append(provider.rows, map[string]any{"dept": key[0], "site": key[1], "grade": key[2], "salary": salary, "bonus": math.Round(salary / 7), "part": person%2 == 0})
		}
	}
	return provider
}

func (provider peopleProvider) Aggregate(_ context.Context, spec model.AggregateSpec) (model.AggregateResult, error) {
	*provider.asked = append(*provider.asked, spec)
	result := model.AggregateResult{Dimensions: spec.Dimensions, Measures: spec.Measures, QueryID: "q", Rows: []map[string]any{}}
	for _, field := range spec.Dimensions {
		result.Columns = append(result.Columns, model.Column{Key: field, Label: field, Type: "text"})
	}
	for _, measure := range spec.Measures {
		result.Columns = append(result.Columns, model.Column{Key: model.AggregateColumnKey(measure), Label: model.AggregateColumnKey(measure), Type: "number"})
	}
	groups := map[string][]map[string]any{}
	var order []string
	for _, row := range provider.rows {
		if !slices.ContainsFunc(spec.Filters, func(filter model.Filter) bool { return fmt.Sprint(row[filter.Column]) != filter.Value }) {
			key := labelKey(labelsOf(row, spec.Dimensions))
			if groups[key] == nil {
				order = append(order, key)
			}
			groups[key] = append(groups[key], row)
		}
	}
	sort.Strings(order)
	for _, key := range order {
		line := map[string]any{}
		for _, field := range spec.Dimensions {
			line[field] = groups[key][0][field]
		}
		for _, measure := range spec.Measures {
			if measure.Function == "distinct" {
				seen := map[string]bool{}
				for _, row := range groups[key] {
					if measure.When == nil || row[measure.When.Column] != nil {
						seen[fmt.Sprint(row[measure.Column])] = true
					}
				}
				line[model.AggregateColumnKey(measure)] = int64(len(seen))
				continue
			}
			var numbers []float64
			for _, row := range groups[key] {
				if measure.When != nil && fmt.Sprint(row[measure.When.Column]) != measure.When.Value {
					continue
				}
				number, _ := row[measure.Column].(float64)
				numbers = append(numbers, number)
			}
			line[model.AggregateColumnKey(measure)] = peopleSummary(measure.Function, numbers)
		}
		result.Rows = append(result.Rows, line)
	}
	if spec.Limit > 0 && len(result.Rows) > spec.Limit {
		result.Rows, result.Truncated = result.Rows[:spec.Limit], true
	}
	return result, nil
}

func peopleSummary(function string, numbers []float64) any {
	if function == "count" {
		return int64(len(numbers))
	}
	if len(numbers) == 0 {
		return nil
	}
	sort.Float64s(numbers)
	sum := 0.0
	for _, number := range numbers {
		sum += number
	}
	switch function {
	case "sum":
		return sum
	case "average":
		return sum / float64(len(numbers))
	case "median":
		return numbers[len(numbers)/2]
	case "min":
		return numbers[0]
	}
	return numbers[len(numbers)-1]
}

var peopleSizes = map[[3]string]int{
	{"Finance", "Berlin", "A"}: 6, {"Finance", "Berlin", "B"}: 2, {"Finance", "Leeds", "A"}: 11, {"Finance", "Leeds", "B"}: 9,
	{"Legal", "Berlin", "A"}: 1, {"Legal", "Leeds", "B"}: 3, {"Legal", "Leeds", "A"}: 14,
	{"Sales", "Berlin", "A"}: 30, {"Sales", "Berlin", "B"}: 21, {"Sales", "Leeds", "A"}: 18, {"Sales", "Leeds", "B"}: 4,
	{"Stores", "Leeds", "A"}: 40, {"Stores", "Leeds", "B"}: 12, {"Stores", "Berlin", "B"}: 7,
}

func payApp(provider peopleProvider) application {
	app := identityApp()
	app.provider = provider
	return app
}

func peoplePivot(measures ...model.AggregateMeasure) model.PivotSpec {
	return model.PivotSpec{Source: peopleSource, Rows: []string{"dept", "site"}, Columns: []string{"grade"}, Measures: measures, Limit: 5000, HideSmall: &model.PivotSmallGroups{Below: 5}}
}

func postPivot(t *testing.T, app application, spec model.PivotSpec) (model.PivotResult, string) {
	t.Helper()
	body, err := json.Marshal(spec)
	if err != nil {
		t.Fatal(err)
	}
	recorder := httptest.NewRecorder()
	app.handlePivot(recorder, httptest.NewRequest(http.MethodPost, "/api/pivot", bytes.NewReader(body)))
	if recorder.Code != http.StatusOK {
		t.Fatalf("status %d: %s", recorder.Code, recorder.Body)
	}
	var result model.PivotResult
	if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	return result, recorder.Body.String()
}

// secretsOf are the texts of every summary of the groups of fewer than five
// people, at every level: none may be in anything sent.
func secretsOf(provider peopleProvider, fields ...string) []string {
	groups := map[string][]float64{}
	for mask := range 1 << len(fields) {
		for _, row := range provider.rows {
			key := ""
			for at, field := range fields {
				if mask&(1<<at) != 0 {
					key += field + "=" + fmt.Sprint(row[field]) + ";"
				}
			}
			groups[key] = append(groups[key], row["salary"].(float64))
		}
	}
	var secrets []string
	for _, numbers := range groups {
		if len(numbers) >= 5 {
			continue
		}
		for _, function := range []string{"sum", "average", "median", "min", "max"} {
			value := peopleSummary(function, slices.Clone(numbers)).(float64)
			secrets = append(secrets, numberText(value, value, 'f'))
		}
	}
	return secrets
}

func mustHoldNone(t *testing.T, what, text string, secrets []string) {
	t.Helper()
	for _, secret := range secrets {
		if strings.Contains(text, secret) {
			t.Errorf("%s holds %s, a small group's", what, secret)
		}
	}
}

var salarySummaries = []model.AggregateMeasure{{Column: "salary", Function: "sum"}, {Function: "count"}, {Column: "salary", Function: "average"}, {Column: "salary", Function: "median"}, {Column: "salary", Function: "max"}, {Column: "salary", Function: "min"}}

func TestThePivotSentHoldsNoSmallGroup(t *testing.T) {
	provider := people(peopleSizes)
	secrets := secretsOf(provider, "dept", "site", "grade")
	spec := peoplePivot(salarySummaries...)
	_, open := postPivot(t, payApp(provider), func() model.PivotSpec { plain := spec; plain.HideSmall = nil; return plain }())
	if !slices.ContainsFunc(secrets, func(secret string) bool { return strings.Contains(open, secret) }) {
		t.Fatal("the pivot without the setting shows none of them, so the test proves nothing")
	}
	result, text := postPivot(t, payApp(provider), spec)
	mustHoldNone(t, "the pivot", text, secrets)
	if strings.Contains(text, `"count(*)"`) || !strings.Contains(text, `"\u003c5"`) || !strings.Contains(text, `"hidden"`) {
		t.Errorf("the marks are not what is shown: %.400s", text)
	}
	if result.Hidden == nil || result.Hidden.Below != 5 || result.Hidden.Small == 0 || result.Hidden.Also == 0 {
		t.Errorf("hidden %+v", result.Hidden)
	}
	// The counts read to tell are not sent.
	spec.Measures = salarySummaries[2:3]
	result, text = postPivot(t, payApp(provider), spec)
	if len(result.Leaf.Columns) != 4 || strings.Contains(text, "count") {
		t.Errorf("the counts of rows are sent: %v", result.Leaf.Columns)
	}
}

// Every read of one pivot must hide the same cells: two that hid others would
// show between them what each hides.
func TestEveryReadOfAPivotHidesTheSame(t *testing.T) {
	provider := people(peopleSizes)
	app := payApp(provider)
	spec := peoplePivot(salarySummaries[:1]...)
	key := model.AggregateColumnKey(salarySummaries[0])
	shown := map[string]string{}
	note := func(from string, part model.AggregateResult) {
		for _, row := range part.Rows {
			place := ""
			for _, field := range []string{"dept", "site", "grade"} {
				if label, ok := row[field]; ok {
					place += field + "=" + fmt.Sprint(label) + " "
				}
			}
			text := fmt.Sprint(row[key])
			if before, seen := shown[place]; seen && before != text {
				t.Errorf("%s: %q shows %s, and %s elsewhere", from, place, text, before)
			}
			shown[place] = text
		}
	}
	noteAll := func(from string, result model.PivotResult) {
		note(from, result.Leaf)
		note(from, result.RowTotals)
		note(from, result.ColumnTotals)
		note(from, result.GrandTotal)
		for _, level := range result.LevelTotals {
			note(from, level.Rows)
			note(from, level.Cells)
		}
	}
	full, _ := postPivot(t, app, spec)
	noteAll("the pivot", full)
	whole := &model.PivotSmallGroups{Below: 5, Rows: spec.Rows, Columns: spec.Columns}
	for _, part := range []struct{ rows, columns []string }{{spec.Rows[:1], spec.Columns}, {spec.Rows, nil}, {spec.Rows[:1], nil}, {nil, spec.Columns}} {
		trimmed := spec
		trimmed.Rows, trimmed.Columns, trimmed.HideSmall = part.rows, part.columns, whole
		result, _ := postPivot(t, app, trimmed)
		noteAll(fmt.Sprint("by ", part), result)
	}
	ruled := spec
	ruled.RowRule = &model.PivotRowRule{Direction: "desc", Limit: 2, Field: "site"}
	kept, _ := postPivot(t, app, ruled)
	noteAll("a Top N", kept)
	numbers := 0
	for _, text := range shown {
		if text != "<5" && text != "hidden" {
			numbers++
		}
	}
	if numbers == 0 {
		t.Error("nothing is shown at all")
	}
}

func TestATopNNeverRanksAHiddenRow(t *testing.T) {
	provider := people(map[[3]string]int{{"Law", "x", "A"}: 2, {"IT", "x", "A"}: 6, {"HR", "x", "A"}: 7, {"Ops", "x", "A"}: 30, {"Eng", "x", "A"}: 20})
	spec := model.PivotSpec{Source: peopleSource, Rows: []string{"dept"}, Measures: []model.AggregateMeasure{{Column: "salary", Function: "sum"}}, Limit: 100, HideSmall: &model.PivotSmallGroups{Below: 5},
		RowRule: &model.PivotRowRule{Direction: "asc", Limit: 2}}
	result, _ := postPivot(t, payApp(provider), spec)
	for _, row := range result.Leaf.Rows {
		if value := fmt.Sprint(row["salary:sum"], row[model.AggregateColumnKey(spec.Measures[0])]); strings.Contains(value, "<5") || strings.Contains(value, "hidden") {
			t.Errorf("the lowest two have a hidden row: %v", result.Leaf.Rows)
		}
	}
	if len(result.Leaf.Rows) != 2 {
		t.Errorf("kept %d rows", len(result.Leaf.Rows))
	}
}

func peopleTicket(format string, spec model.PivotSpec, options model.PivotExportOptions) model.ExportTicket {
	if err := model.ValidatePivotSpec(&spec); err != nil {
		panic(err)
	}
	return model.ExportTicket{Pivot: &spec, PivotOptions: options, RowLimit: 10000, Format: format}
}

// writtenText is all the text of a file written: every part of a workbook.
func writtenText(t *testing.T, app application, ticket model.ExportTicket) (string, model.ExportStream) {
	t.Helper()
	stream, _, err := app.openExportStream(context.Background(), app.provider, ticket, ticket.Format)
	if err != nil {
		t.Fatal(err)
	}
	var file bytes.Buffer
	if _, _, err := writeExport(context.Background(), &file, stream, exportFormats[ticket.Format], func() {}); err != nil {
		t.Fatal(err)
	}
	if ticket.Format != "xlsx" {
		return file.String(), stream
	}
	archive, err := zip.NewReader(bytes.NewReader(file.Bytes()), int64(file.Len()))
	if err != nil {
		t.Fatal(err)
	}
	var text strings.Builder
	for _, part := range archive.File {
		opened, err := part.Open()
		if err != nil {
			t.Fatal(err)
		}
		content, err := io.ReadAll(opened)
		if err != nil {
			t.Fatal(err)
		}
		text.Write(content)
	}
	return text.String(), stream
}

func TestNoFileOrEmailHoldsASmallGroup(t *testing.T) {
	provider := people(peopleSizes)
	secrets := secretsOf(provider, "dept", "site", "grade")
	app := payApp(provider)
	values := []model.PivotExportValue{{Measure: 0, Name: "Pay"}, {Measure: 0, Name: "Share", Kind: "percentOfRow"}, {Measure: 0, Name: "Of parent", Kind: "percentOfParentRow"},
		{Measure: 0, Name: "Change", Kind: "diffFromPrevious"}, {Measure: 0, Name: "Against most", Kind: "diffFromValue", CompareTo: 4}, {Measure: 4, Name: "Most"}, {Measure: 2, Name: "Average"}}
	for name, options := range map[string]model.PivotExportOptions{
		"plain":            {},
		"shown other ways": {Values: values},
		"charted":          {Values: values[:1], Chart: &model.PivotExportChart{Type: "bar"}},
		"an Other line":    {Values: values[:1], Layout: model.PivotExportLayout{Other: true, Order: &model.PivotExportOrder{Direction: "desc", Limit: 2}}},
	} {
		for _, format := range []string{"csv", "tsv", "jsonl", "xlsx"} {
			spec := peoplePivot(salarySummaries...)
			if name == "charted" {
				spec.Rows = spec.Rows[:1]
			}
			ticket := peopleTicket(format, spec, options)
			text, stream := writtenText(t, app, ticket)
			mustHoldNone(t, name+" "+format, text, secrets)
			if !strings.Contains(text, "&lt;5") && !strings.Contains(text, "<5") && !strings.Contains(text, `\u003c5`) && !strings.Contains(text, "hidden<") {
				t.Errorf("%s %s has no mark", name, format)
			}
			hidden := smallGroupsText(ticket, stream)
			if !strings.HasPrefix(hidden, "groups of fewer than 5 rows: ") || strings.Contains(hidden, "none") {
				t.Errorf("%s %s records %q", name, format, hidden)
			}
			laid, ok := stream.(*model.SliceExportStream)
			if !ok {
				continue
			}
			block, _ := headlineParts(laid, "", narrowedLines(ticket, nil, stream), sheetLookOf(ticket, stream))
			mustHoldNone(t, name+" email", block, secrets)
			if !strings.Contains(block, "Small groups hidden: groups of fewer than 5 rows") {
				t.Errorf("%s: the email does not say the rule: %s", name, block)
			}
			if plan := mailChartOf(laid); plan != nil {
				for _, series := range plan.series {
					for _, value := range series.values {
						mustHoldNone(t, name+" email chart", numberText(value, value, 'f'), secrets)
					}
				}
			}
		}
	}
}

// Shares, differences and an Other row worked out from a hidden value are
// hidden, never a number that takes it for nothing.
func TestWhatIsWorkedOutFromAHiddenValueIsHidden(t *testing.T) {
	provider := people(map[[3]string]int{{"Law", "x", "A"}: 2, {"Law", "x", "B"}: 9, {"IT", "x", "A"}: 6, {"IT", "x", "B"}: 8, {"Ops", "x", "A"}: 30, {"Ops", "x", "B"}: 33})
	spec := model.PivotSpec{Source: peopleSource, Rows: []string{"dept"}, Columns: []string{"grade"}, Measures: []model.AggregateMeasure{{Column: "salary", Function: "sum"}}, Limit: 100, HideSmall: &model.PivotSmallGroups{Below: 5}}
	ticket := peopleTicket("xlsx", spec, model.PivotExportOptions{Values: []model.PivotExportValue{{Measure: 0, Name: "Pay"}, {Measure: 0, Name: "Share", Kind: "percentOfRow"}, {Measure: 0, Name: "Change", Kind: "diffFromPrevious"}},
		Layout: model.PivotExportLayout{Other: true, Order: &model.PivotExportOrder{Direction: "desc", Limit: 1}}})
	stream, _, err := payApp(provider).openExportStream(context.Background(), provider, ticket, "xlsx")
	if err != nil {
		t.Fatal(err)
	}
	for _, row := range stream.(*model.SliceExportStream).Rows {
		t.Log(row)
		if label := csvValue(row[0]); strings.HasPrefix(label, "Ops") {
			for _, value := range row[1:] {
				if model.IsHidden(value) {
					t.Errorf("Ops hides %v", row)
				}
			}
		}
	}
	plain := peopleTicket("csv", spec, model.PivotExportOptions{Values: []model.PivotExportValue{{Measure: 0, Name: "Share", Kind: "percentOfRow"}}})
	text, _ := writtenText(t, payApp(provider), plain)
	if !strings.Contains(text, "Law,A,<5") || !strings.Contains(text, "Law,B,hidden") {
		t.Errorf("shares written:\n%s", text)
	}
}

func TestAPivotThatCannotBeReadWholeIsRefused(t *testing.T) {
	provider := people(map[[3]string]int{{"Law", "x", "A"}: 2})
	for at := range model.PivotLeafLimit(1) + 1 {
		provider.rows = append(provider.rows, map[string]any{"dept": fmt.Sprintf("d%05d", at), "site": "x", "grade": "A", "salary": float64(at)})
	}
	spec := peoplePivot(model.AggregateMeasure{Column: "salary", Function: "sum"})
	body, _ := json.Marshal(spec)
	recorder := httptest.NewRecorder()
	payApp(provider).handlePivot(recorder, httptest.NewRequest(http.MethodPost, "/api/pivot", bytes.NewReader(body)))
	if recorder.Code != http.StatusBadRequest || !strings.Contains(recorder.Body.String(), "too many cells to hide its small groups") {
		t.Errorf("status %d: %.300s", recorder.Code, recorder.Body)
	}
}

// Without the setting, a pivot of averages says how many of its cells are of a
// few rows, for the page to offer it; one of sums is not asked.
func TestAPivotOfAveragesCountsItsSmallGroups(t *testing.T) {
	provider := people(peopleSizes)
	spec := peoplePivot(model.AggregateMeasure{Column: "salary", Function: "median"})
	spec.HideSmall = nil
	result, text := postPivot(t, payApp(provider), spec)
	if result.SmallGroups != 4 || strings.Contains(text, "count") {
		t.Errorf("counted %d small groups in %.300s", result.SmallGroups, text)
	}
	spec.Measures = []model.AggregateMeasure{{Column: "salary", Function: "sum"}}
	if result, _ := postPivot(t, payApp(provider), spec); result.SmallGroups != 0 {
		t.Errorf("a sum counted %d", result.SmallGroups)
	}
}

func TestSmallGroupsAreHiddenOverThePivotsOwnFields(t *testing.T) {
	sum := model.AggregateMeasure{Column: "salary", Function: "sum"}
	for name, hide := range map[string]model.PivotSmallGroups{
		"below one":        {Below: 1},
		"below a million":  {Below: 1_000_000},
		"other fields":     {Below: 5, Rows: []string{"site", "dept"}, Columns: []string{"grade"}},
		"fewer than asked": {Below: 5, Rows: []string{"dept"}},
	} {
		spec := peoplePivot(sum)
		spec.HideSmall = &hide
		if err := model.ValidatePivotSpec(&spec); err == nil {
			t.Errorf("%s is accepted", name)
		}
	}
	compare := peoplePivot(sum)
	if err := model.ValidateComparedPivot(peoplePivot(sum), &compare); err == nil {
		t.Error("a pivot that hides small groups is compared with its own table")
	}
	compare = peoplePivot(sum)
	compare.Source, compare.HideSmall = "HR.PUBLIC.PLAN", nil
	if err := model.ValidateComparedPivot(peoplePivot(sum), &compare); err != nil || compare.HideSmall == nil || compare.HideSmall.Below != 5 {
		t.Errorf("a compared table does not hide its own: %v %+v", err, compare.HideSmall)
	}
}

// The dates a pivot covers are read before its whole periods are: with them
// must come no figure over the partial ones, not even how many rows.
func TestADatesOnlyReadHoldsNoFigure(t *testing.T) {
	provider := people(peopleSizes)
	app := payApp(provider)
	spec := peoplePivot(model.AggregateMeasure{Function: "sum", Column: "salary"})
	spec.Columns = []string{"hired@month"}
	body, err := json.Marshal(struct {
		model.PivotSpec
		SpansOnly bool `json:"spansOnly"`
	}{spec, true})
	if err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	app.handlePivot(response, httptest.NewRequest(http.MethodPost, "/api/v1/pivot", bytes.NewReader(body)))
	if response.Code != http.StatusOK {
		t.Fatalf("status %d: %s", response.Code, response.Body)
	}
	var result model.PivotResult
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Leaf.Rows)+len(result.RowTotals.Rows)+len(result.ColumnTotals.Rows)+len(result.GrandTotal.Rows)+len(result.LevelTotals) != 0 {
		t.Fatalf("figures came with the dates: %s", response.Body)
	}
	if strings.Contains(response.Body.String(), fmt.Sprint(len(provider.rows))) {
		t.Fatalf("the number of rows came with the dates: %s", response.Body)
	}
	if asked := *provider.asked; len(asked) != 1 || len(asked[0].Spans) != 1 || len(asked[0].Dimensions) != 0 {
		t.Fatalf("asked %+v", asked)
	}
}

func TestAScheduleSaysWhyItsSmallGroupsCannotBeHidden(t *testing.T) {
	if said := warehouseProblem(fmt.Errorf("sheet: %w", tooManyToProtect(25000))); !strings.Contains(said, "too many cells to hide its small groups") {
		t.Fatalf("said %q", said)
	}
}

// A run that still leaves out a column nobody has put back keeps saying so,
// though the column is no longer restricted.
func TestARunSaysAColumnIsStillLeftOut(t *testing.T) {
	left := &scheduleLeftOut{Columns: []leftOutColumn{{Source: peopleSource, Column: "salary"}}}
	ticket := model.ExportTicket{Labels: map[string]string{"salary": "Salary"}}
	said := sheetRestricted{StillOut: stillOut(left, ticket)}.sentences()
	if want := []string{"Still left out: Salary. It was taken out when it was restricted, and has not been put back."}; !slices.Equal(said, want) {
		t.Fatalf("said %q", said)
	}
	left.Request.RestrictedColumns = []string{"salary"}
	if names := stillOut(left, ticket); len(names) != 0 {
		t.Fatalf("restricted still, the usual line says it: %q", names)
	}
}

func TestPercentilesAreNamedInWords(t *testing.T) {
	measure := model.AggregateMeasure{Function: "p25", Column: "net_sales"}
	labels := map[string]string{"net_sales": "Net sales"}
	if got := measureText(measure, labels, restrictions{}); got != "25th percentile of Net sales" {
		t.Errorf("record: %q", got)
	}
	if got := defaultHeading(measure, labels); got != "25th percentile of Net sales" {
		t.Errorf("heading: %q", got)
	}
}

// What a comparison leaves out is named, never counted: a group only the
// compared table has is told by its name, with none of its hidden figures.
func TestWhatIsLeftOutOfAComparisonNamesNoHiddenFigure(t *testing.T) {
	sizes := maps.Clone(peopleSizes)
	sizes[[3]string{"Audit", "Berlin", "A"}] = 2
	provider := people(sizes)
	spec := model.PivotSpec{Source: peopleSource, Rows: []string{"dept"}, Measures: []model.AggregateMeasure{{Column: "salary", Function: "sum"}}, Limit: 100, HideSmall: &model.PivotSmallGroups{Below: 5}}
	compare := spec
	compare.Source, compare.HideSmall = "HR.PUBLIC.PAY_PLAN", &model.PivotSmallGroups{Below: 5}
	if err := model.ValidatePivotSpec(&compare); err != nil {
		t.Fatal(err)
	}
	spec.Filters = []model.Filter{{Column: "site", Operator: "equals", Value: "Leeds"}}
	ticket := peopleTicket("xlsx", spec, model.PivotExportOptions{Compare: &compare, Values: []model.PivotExportValue{{Measure: 0, Name: "Pay"}, {Measure: 1, Name: "Plan"}}})
	text, stream := writtenText(t, payApp(provider), ticket)
	if left := leftOutOf(stream); !strings.Contains(left, "(Audit)") || !strings.Contains(left, "PAY_PLAN") {
		t.Errorf("left out = %q", left)
	}
	var secrets []string
	for _, row := range provider.rows {
		if row["dept"] == "Audit" {
			secrets = append(secrets, numberText(row["salary"].(float64), row["salary"].(float64), 'f'))
		}
	}
	secrets = append(secrets, secretsOf(provider, "dept")...)
	mustHoldNone(t, "the file and what it leaves out", text+leftOutOf(stream), secrets)
}

// HR, round 37: a table with a row a month passes any limit on rows. Counting
// the different people instead, one person's six rows are a group of one.
func TestSmallGroupsAreCountedByTheDifferentValuesOfAColumn(t *testing.T) {
	provider := peopleProvider{asked: &[]model.AggregateSpec{}}
	salary := 40000.0
	add := func(dept, grade, person string, months int) {
		salary += 1013
		for range months {
			salary += 7
			provider.rows = append(provider.rows, map[string]any{"dept": dept, "grade": grade, "person": person, "salary": salary})
		}
	}
	add("Audit", "A", "solo", 6)
	for _, dept := range []string{"Legal", "Sales"} {
		for person := range 7 {
			add(dept, "A", fmt.Sprint(dept, person), 2)
		}
		add(dept, "B", dept+"only", 6)
	}
	spec := model.PivotSpec{Source: peopleSource, Rows: []string{"dept"}, Columns: []string{"grade"}, Measures: []model.AggregateMeasure{{Column: "salary", Function: "sum"}}, Limit: 100, HideSmall: &model.PivotSmallGroups{Below: 5}}
	solo := 0.0
	for _, row := range provider.rows {
		if row["person"] == "solo" {
			solo += row["salary"].(float64)
		}
	}
	secret := numberText(solo, solo, 'f')
	_, byRows := postPivot(t, payApp(provider), spec)
	if !strings.Contains(byRows, secret) {
		t.Fatal("counted by rows the one person's pay is shown, or the test proves nothing")
	}
	spec.HideSmall = &model.PivotSmallGroups{Below: 5, Of: "person"}
	result, text := postPivot(t, payApp(provider), spec)
	mustHoldNone(t, "the pivot", text, []string{secret})
	if result.Hidden == nil || result.Hidden.Small == 0 {
		t.Errorf("hidden %+v", result.Hidden)
	}
	for _, row := range result.Leaf.Rows {
		if row["grade"] == "B" && row["__aggregate__sum__salary"] != "<5" {
			t.Errorf("one person's cell is %v", row["__aggregate__sum__salary"])
		}
	}
	// A difference of two counts of people is not a count of the rest.
	spec.Measures = []model.AggregateMeasure{{Column: "salary", Function: "sum", When: &model.Filter{Column: "grade", Operator: "equals", Value: "A"}}}
	if err := model.ValidatePivotSpec(&spec); err == nil || !strings.Contains(err.Error(), "condition") {
		t.Errorf("err = %v", err)
	}
}
