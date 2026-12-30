package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"net/http/httptest"
	"net/mail"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// supply (round 27): the table ended on Oct 27, and the Monday exceptions
// report for last week said "no rows this time, as asked": late data read as
// a clean week.
func TestAnEmptyRunIsEmailedWhenItsDatesHaveNoData(t *testing.T) {
	server := startFakeMailServer(t)
	dir := t.TempDir()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, logger, WithExportSchedules(filepath.Join(dir, "schedules.json"), filepath.Join(dir, "Scheduled exports")), WithMailServer(filepath.Join(dir, "mail.json"), nil))
	defer runtime.Close()
	send := func(method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	if saved := send(http.MethodPut, "/api/v1/mail-server", `{"host":"127.0.0.1","port":`+strconv.Itoa(server.port())+`,"security":"none","from":"reports@example.com"}`); saved.Code != http.StatusOK {
		t.Fatalf("settings: %d %s", saved.Code, saved.Body.String())
	}
	run := func(name, filters string) exportSchedule {
		t.Helper()
		pivot := `{"source":"` + demoSource + `","filters":[` + filters + `],"rows":["region"],"columns":[],"measures":[{"function":"count"}],"limit":500}`
		created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"`+name+`","every":"day","at":"07:00","emailTo":["ana@example.com"],"onlyWithRows":true,"export":{"format":"xlsx","pivot":`+pivot+`}}`)
		var schedule exportSchedule
		if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || created.Code != http.StatusCreated {
			t.Fatalf("created: %d %v", created.Code, err)
		}
		send(http.MethodPost, "/api/v1/export-schedules/"+schedule.ID+"/run", "")
		for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
			var listed scheduleList
			if err := json.NewDecoder(send(http.MethodGet, "/api/v1/export-schedules", "").Body).Decode(&listed); err != nil {
				t.Fatal(err)
			}
			for _, got := range listed.Schedules {
				if got.ID == schedule.ID && got.LastOutcome != "" {
					return got
				}
			}
		}
		t.Fatalf("%s did not run", name)
		return exportSchedule{}
	}
	nowhere := `{"column":"region","operator":"equals","value":"Nowhere","group":"g2"}`
	// Dates with data, and nothing kept by the other filter: a clean week.
	if clean := run("Clean", `{"column":"business_date","operator":"after","value":"2000-01-01"},`+nowhere); clean.LastEmailed != "Not emailed: no rows this time, as asked" {
		t.Errorf("a clean run stays quiet: %q", clean.LastEmailed)
	}
	late := run("Late", `{"column":"business_date","operator":"after","value":"2090-01-01"},`+nowhere)
	if !strings.HasPrefix(late.LastEmailed, "Emailed to ana@example.com, with a warning: no data at all for ") || !strings.Contains(late.LastEmailed, "2090-01-01 in "+demoSource) || strings.Contains(late.LastEmailed, "Nowhere") {
		t.Errorf("the run says why it was sent: %q", late.LastEmailed)
	}
	_, _, _, messages := server.received()
	if len(messages) != 1 {
		t.Fatalf("one message, for the dates without data: %d", len(messages))
	}
	parsed, err := mail.ReadMessage(strings.NewReader(messages[0]))
	if err != nil {
		t.Fatal(err)
	}
	root := parseMIME(t, []byte(messages[0]))
	subject, err := new(mime.WordDecoder).DecodeHeader(parsed.Header.Get("Subject"))
	if err != nil || !strings.HasPrefix(subject, "Check the data: Late") {
		t.Errorf("the warning in the subject: %q %v", subject, err)
	}
	body := root.parts[0]
	for len(body.parts) > 0 {
		body = body.parts[0]
	}
	if !strings.HasPrefix(string(body.body), "WARNING: there is no data at all for ") {
		t.Errorf("the warning first in the body: %s", body.body)
	}
}

// countingProvider answers counts, and keeps what it was asked.
type countingProvider struct {
	rows  int64
	err   error
	asked []model.AggregateSpec
}

func (provider *countingProvider) SourceColumns(context.Context, string) ([]model.Column, error) {
	return []model.Column{{Key: "sold", Label: "Sold", Type: "date"}, {Key: "region", Label: "Region", Type: "text"}, {Key: "due", Label: "Due", Type: "date", Calculated: true}}, nil
}

func (provider *countingProvider) Aggregate(_ context.Context, spec model.AggregateSpec) (model.AggregateResult, error) {
	provider.asked = append(provider.asked, spec)
	if provider.err != nil {
		return model.AggregateResult{}, provider.err
	}
	return model.AggregateResult{Columns: []model.Column{{Key: "measure_1"}}, Rows: []map[string]any{{"measure_1": provider.rows}}}, nil
}

func (provider *countingProvider) Sources(context.Context) ([]model.DataSource, error) {
	return nil, nil
}

func TestAnEmptyRunAsksOnlyAboutItsDates(t *testing.T) {
	app := identityApp()
	monday := time.Date(2026, 12, 21, 7, 0, 0, 0, time.UTC)
	lastWeek := model.Filter{Column: "sold", Operator: "last_week"}
	west := model.Filter{Column: "region", Operator: "equals", Value: "West"}
	export := func(filters ...model.Filter) exportRequest {
		return exportRequest{Pivot: &model.PivotSpec{Source: "DB.S.T", Search: "x", Rows: []string{"region"}, Filters: filters}}
	}
	provider := &countingProvider{}
	text, err := app.datesWithoutData(context.Background(), provider, export(lastWeek, west), monday)
	if err != nil || text != "Sold "+operatorWords("last_week")+" (Dec 14, 2026 to Dec 20, 2026) in DB.S.T" {
		t.Errorf("the dates by name: %q %v", text, err)
	}
	if len(provider.asked) != 1 || len(provider.asked[0].Filters) != 1 || provider.asked[0].Filters[0].Column != "sold" || provider.asked[0].Search != "" || provider.asked[0].Limit != 1 || len(provider.asked[0].Dimensions) != 0 {
		t.Errorf("one count, by its dates alone: %+v", provider.asked)
	}
	// Nothing that would read the whole table is asked.
	provider.asked = nil
	either := func(filter model.Filter) model.Filter { filter.GroupLogic = "or"; return filter }
	for name, request := range map[string]exportRequest{
		"no filter":                export(),
		"no date filter":           export(west),
		"not blank":                export(model.Filter{Column: "sold", Operator: "is_not_blank"}),
		"a calculated date":        export(model.Filter{Column: "due", Operator: "last_week"}),
		"a date or something else": export(either(lastWeek), either(west)),
		"everything but a period":  export(model.Filter{Column: "sold", Operator: "not_between", Value: "2026-01-01", ValueTo: "2026-02-01"}),
	} {
		if text, err := app.datesWithoutData(context.Background(), provider, request, monday); text != "" || err != nil || len(provider.asked) != 0 {
			t.Errorf("%s: asked %v, said %q %v", name, provider.asked, text, err)
		}
	}
	provider.rows = 3
	if text, err := app.datesWithoutData(context.Background(), provider, export(lastWeek), monday); text != "" || err != nil {
		t.Errorf("dates with data are not named: %q %v", text, err)
	}
	provider.err = errors.New("the warehouse is away")
	if _, err := app.datesWithoutData(context.Background(), provider, export(lastWeek), monday); err == nil {
		t.Error("a question that failed is not an answer")
	}
	if unchecked := (emptyDates{Unchecked: true}); !strings.Contains(unchecked.warning(), "could not check") || unchecked.record() == "" {
		t.Errorf("not knowing is said: %q %q", unchecked.warning(), unchecked.record())
	}
}

func TestAScheduleCanBeRenamedAndRetimed(t *testing.T) {
	dir := t.TempDir()
	runtime := NewRuntime(demo.Provider{}, "demo", false, nil, slog.New(slog.NewTextHandler(io.Discard, nil)), WithExportSchedules(filepath.Join(dir, "schedules.json"), filepath.Join(dir, "Scheduled exports")))
	defer runtime.Close()
	send := func(method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		runtime.Handler.ServeHTTP(recorder, request)
		return recorder
	}
	var made, saved exportSchedule
	created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Pack","every":"day","at":"07:00","export":{"format":"csv","source":"`+demoSource+`","limit":100,"offset":0}}`)
	if err := json.NewDecoder(created.Body).Decode(&made); err != nil || created.Code != http.StatusCreated {
		t.Fatalf("created: %d %v", created.Code, err)
	}
	edited := send(http.MethodPut, "/api/v1/export-schedules/"+made.ID+"/timing", `{"name":"Monday pack","every":"week","weekday":1,"monthDay":9,"at":"06:30"}`)
	if err := json.NewDecoder(edited.Body).Decode(&saved); err != nil || edited.Code != http.StatusOK {
		t.Fatalf("edited: %d %v", edited.Code, err)
	}
	if saved.Name != "Monday pack" || saved.Every != "week" || saved.Weekday != 1 || saved.MonthDay != 0 || saved.At != "06:30" || saved.Next.Weekday() != time.Monday {
		t.Errorf("its name, day and time: %+v", saved)
	}
	if saved.Request.Source != made.Request.Source || saved.Request.Format != "csv" || !saved.Created.Equal(made.Created) {
		t.Errorf("what it exports stays: %+v", saved)
	}
	for body, code := range map[string]int{
		`{"name":"","every":"day","at":"07:00"}`:         http.StatusBadRequest,
		`{"name":"Pack","every":"hour","at":"07:00"}`:    http.StatusBadRequest,
		`{"name":"Pack","every":"day","at":"7 o'clock"}`: http.StatusBadRequest,
		`nothing`: http.StatusBadRequest,
	} {
		if got := send(http.MethodPut, "/api/v1/export-schedules/"+made.ID+"/timing", body); got.Code != code {
			t.Errorf("%s: %d", body, got.Code)
		}
	}
	if got := send(http.MethodPut, "/api/v1/export-schedules/gone/timing", `{"name":"Pack","every":"day","at":"07:00"}`); got.Code != http.StatusNotFound {
		t.Errorf("a schedule that is gone: %d", got.Code)
	}
}

// Moving a daily 17:00 run to 09:00 in the afternoon must not run it at once.
func TestARetimedScheduleWaitsForItsNewTime(t *testing.T) {
	store := newScheduleStore("", "", slog.New(slog.NewTextHandler(io.Discard, nil)))
	now := time.Date(2026, 12, 21, 8, 0, 0, 0, time.UTC)
	store.now = func() time.Time { return now }
	schedule, err := store.add(exportSchedule{Name: "Pack", Every: "day", At: "17:00"})
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(6 * time.Hour)
	if schedule, err = store.retime(schedule.ID, exportSchedule{Name: "Pack", Every: "day", At: "09:00"}, nil); err != nil {
		t.Fatal(err)
	}
	if _, due := dueSince(schedule, now); due {
		t.Error("the time already past today does not count")
	}
	if _, due := dueSince(schedule, time.Date(2026, 12, 22, 9, 0, 0, 0, time.UTC)); !due {
		t.Error("due at its new time the next day")
	}
	// A new name alone keeps a run that is due.
	now = time.Date(2026, 12, 22, 10, 0, 0, 0, time.UTC)
	if schedule, err = store.retime(schedule.ID, exportSchedule{Name: "Daily pack", Every: "day", At: "09:00"}, nil); err != nil {
		t.Fatal(err)
	}
	if _, due := dueSince(schedule, now); !due || schedule.Name != "Daily pack" {
		t.Errorf("renamed, still due: %+v", schedule)
	}
}

// supply (round 27): the numbers came as long lines, "West: Net sales … ·
// Target … · Var % …"; the page shows them as a table, the text stays.
func TestAMessagesNumbersAreATableInItsPage(t *testing.T) {
	item := func(name string, value float64, kind string) model.ExportHeadline {
		return model.ExportHeadline{Column: model.ExportColumn{Header: name, Type: kind}, Value: value}
	}
	laid := &model.SliceExportStream{
		Headline: []model.ExportHeadline{item("Net sales", 2500000, "currency")},
		Kept: []model.ExportKeptRow{
			{Label: "West <b>", Items: []model.ExportHeadline{item("Net sales", 10, "currency"), item("Var %", -0.04, "percent")}},
			{Label: "East", Items: []model.ExportHeadline{item("Var %", -0.02, "percent")}},
		},
		KeptMore: 3,
		KeptBy:   "Region",
	}
	text, tables := headlineParts(laid, "", "Filtered: Region equals West", nil)
	if text != headlineText(laid, "", "Filtered: Region equals West") || len(tables) != 2 {
		t.Fatalf("the text as before, and its two blocks: %d", len(tables))
	}
	message := mailMessage{Subject: "Weekly", Text: "Weekly.\n\n" + text + "\nThe file is attached: x.xlsx.\n", Tables: tables}
	data, err := message.build("reports@example.com", []string{"ana@example.com"}, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	body := parseMIME(t, data).parts[0]
	if body.kind != "multipart/alternative" || len(body.parts) != 2 || body.parts[0].kind != "text/plain" {
		t.Fatalf("the text, or a page: %+v", body)
	}
	if !strings.Contains(string(body.parts[0].body), "West <b>: Net sales $10.00 · Var % -4.0%") {
		t.Errorf("the text keeps its lines: %s", body.parts[0].body)
	}
	page := string(body.parts[1].parts[0].body)
	if strings.Count(page, "<table") != 2 || strings.Contains(page, "West <b>") || !strings.Contains(page, ">West &lt;b&gt;</th>") || !strings.Contains(page, ">Var %</th>") || !strings.Contains(page, "and 3 more, in the file") {
		t.Errorf("two tables, every value escaped: %s", page)
	}
	// Read out by a screen reader: the language, and headings for rows and columns.
	if !strings.Contains(page, "<html lang=\"en\">") || strings.Count(page, "<th scope=\"row\"") != 3 || strings.Contains(page, "<th style") {
		t.Errorf("a language and scoped headings: %s", page)
	}
	if strings.Contains(page, "·") || !strings.Contains(page, "Filtered: Region equals West") || !strings.Contains(page, "The file is attached") {
		t.Errorf("no long lines, and the rest of the text: %s", page)
	}
	// Every heading says something, the labels' too.
	if strings.Contains(page, "></th>") || !strings.Contains(page, ">Region</th>") {
		t.Errorf("an empty heading: %s", page)
	}
	if head := keptTable(laid.Kept, "", nil).Head; head[0] != "Row" {
		t.Errorf("labels of no named field: %v", head)
	}
	// East has no Net sales: its cell is empty, its Var % under its heading.
	if table := keptTable(laid.Kept, laid.KeptBy, nil); len(table.Head) != 3 || table.Head[0] != "Region" || table.Rows[1][1] != "" || table.Rows[1][2] != "-2.0%" {
		t.Errorf("each value under its own heading: %v %v", table.Head, table.Rows)
	}
	long := mailTable{Rows: make([][]string, maximumMailTableRows+5)}
	if count := strings.Count(long.page(), "<tr>"); count != maximumMailTableRows {
		t.Errorf("at most %d rows: %d", maximumMailTableRows, count)
	}
}

// Last N weeks and months choose dates as Last week does, and are named with
// the days they cover; a day of the week does not choose a period.
func TestTheDateCheckReadsRollingDates(t *testing.T) {
	columns := []model.Column{{Key: "day", Label: "Business date", Type: "date"}}
	rolling := model.Filter{Column: "day", Operator: "last_n_months", Value: "2"}
	kept := dateFiltersOf([]model.Filter{rolling, {Column: "day", Operator: "on_weekday", Value: "Monday"}}, columns)
	if len(kept) != 1 || kept[0].Operator != "last_n_months" {
		t.Fatalf("kept %v, want the rolling filter alone", kept)
	}
	text := datesText(kept, columns, exportRequest{}, time.Date(2026, 12, 27, 8, 0, 0, 0, time.UTC))
	if want := "(Oct 1, 2026 to Nov 30, 2026)"; !strings.Contains(text, want) {
		t.Fatalf("%q does not say %q", text, want)
	}
}
