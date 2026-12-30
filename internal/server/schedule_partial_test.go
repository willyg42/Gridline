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

// failingProvider is the demo with every pivot refused, with details that
// must stay in the log.
type failingProvider struct{ demo.Provider }

func (failingProvider) Aggregate(context.Context, model.AggregateSpec) (model.AggregateResult, error) {
	return model.AggregateResult{}, errors.New("dial tcp 10.0.0.7:443: secret-token refused")
}

// emailedRun schedules a pivot of the demo with an address, runs it, at its
// time or by Run now, and returns the schedule after and the message sent.
func emailedRun(t *testing.T, provider any, pivot, options string, runNow bool) (after exportSchedule, subject, text string) {
	t.Helper()
	server := startFakeMailServer(t)
	dir := t.TempDir()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	app := identityApp()
	app.provider, app.logger, app.identify, app.exports = provider.(model.TableProvider), logger, nil, newExportStore()
	defer app.exports.Close()
	app.schedules = newScheduleStore("", filepath.Join(dir, "files"), logger)
	app.mail = newMailStore(filepath.Join(dir, "mail.json"), nil, logger)
	handler := app.routes()
	send := func(method, path, body string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(method, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		return recorder
	}
	if saved := send(http.MethodPut, "/api/v1/mail-server", `{"host":"127.0.0.1","port":`+strconv.Itoa(server.port())+`,"security":"none","from":"reports@example.com"}`); saved.Code != http.StatusOK {
		t.Fatalf("settings: %d %s", saved.Code, saved.Body.String())
	}
	created := send(http.MethodPost, "/api/v1/export-schedules", `{"name":"Exceptions","every":"day","at":"07:00","emailTo":["ana@example.com"],"onlyWithRows":true,"export":{"format":"xlsx","pivot":`+pivot+`,"pivotOptions":`+options+`}}`)
	var schedule exportSchedule
	if err := json.NewDecoder(created.Body).Decode(&schedule); err != nil || created.Code != http.StatusCreated {
		t.Fatalf("created: %d %s", created.Code, created.Body.String())
	}
	app.runSchedule(schedule, runNow)
	after, _ = app.schedules.get(schedule.ID)
	_, _, _, messages := server.received()
	if len(messages) == 0 {
		return after, "", ""
	}
	parsed, err := mail.ReadMessage(strings.NewReader(messages[0]))
	if err != nil {
		t.Fatal(err)
	}
	if subject, err = new(mime.WordDecoder).DecodeHeader(parsed.Header.Get("Subject")); err != nil {
		t.Fatal(err)
	}
	body := parseMIME(t, []byte(messages[0]))
	for len(body.parts) > 0 {
		body = body.parts[0]
	}
	return after, subject, string(body.body)
}

// supply (round 28): with two days of the week loaded, the weekly report
// failed and no one was told, while the pivot showed the week marked partial.
func TestAPartlyLoadedWeekIsEmailedWithAWarning(t *testing.T) {
	pivot := `{"source":"` + demoSource + `","pivotFilters":[{"column":"business_date","operator":"between","value":"2026-10-26","valueTo":"2026-11-01"}],"rows":["region","business_date@week"],"columns":[],"measures":[{"function":"count"}],"limit":500}`
	after, subject, text := emailedRun(t, demo.Provider{}, pivot, `{"wholePeriods":true}`, false)
	if after.LastOutcome != "Written, with partial periods only" || after.LastRows != 6 {
		t.Errorf("the file holds the rows the pivot shows: %q, %d rows", after.LastOutcome, after.LastRows)
	}
	if want := "Business date in " + demoSource + " has data only up to Oct 27, 2026: 2 of the 7 days of the week of Oct 26, 2026"; !strings.Contains(text, want) || !strings.HasPrefix(text, "WARNING: no period is loaded in full. ") {
		t.Errorf("which week, and up to when: %s", text)
	}
	if !strings.HasPrefix(subject, "Check the data: Exceptions") {
		t.Errorf("the subject: %q", subject)
	}
	if !strings.Contains(text, "Week of Oct 26, 2026 (partial): ") {
		t.Errorf("its rows say they are partial: %s", text)
	}
	if !strings.HasPrefix(after.LastEmailed, "Emailed to ana@example.com, with a warning: no period is loaded in full: Business date") {
		t.Errorf("the run log: %q", after.LastEmailed)
	}
	// Part of a week that a value filter empties is still not a clean week.
	none := strings.Replace(pivot, `"limit":500`, `"limit":500,"rowRule":{"measureIndex":0,"direction":"asc","operator":"less_than","value":0}`, 1)
	if after, subject, _ := emailedRun(t, demo.Provider{}, none, `{"wholePeriods":true}`, false); after.LastRows != 0 || !strings.HasPrefix(subject, "Check the data: ") {
		t.Errorf("no rows of a part of a week: %d rows, %q, %q", after.LastRows, subject, after.LastEmailed)
	}
}

// steward (round 36): a pivot whose own filter cut the range warned that the
// data may be late.
func TestAFilterThatCutsAPeriodIsNoLateData(t *testing.T) {
	pivot := `{"source":"` + demoSource + `","rows":["business_date@month"],"columns":[],"measures":[{"function":"count"}],"filters":[{"column":"business_date","operator":"on_or_after","value":"2026-09-15"}],"limit":500}`
	after, subject, text := emailedRun(t, demo.Provider{}, pivot, `{"wholePeriods":true}`, false)
	if !strings.Contains(text, "This report's own date filter leaves no whole period: it keeps Business date in "+demoSource+" for Sep 15, 2026 to Oct 27, 2026 only.") {
		t.Errorf("the message: %s", text)
	}
	if strings.Contains(text, "may be late") || strings.HasPrefix(subject, "Check the data") || strings.Contains(after.LastEmailed, "warning") {
		t.Errorf("no data is late: %q, %q, %s", subject, after.LastEmailed, text)
	}
}

// steward (round 36): a pivot compared on screen with a table that lacks one
// of its fields was emailed without those values and without a word.
func TestAComparedTableNotInTheFileIsNamed(t *testing.T) {
	left := (&model.ComparedLeftOut{Table: "SALES_TARGETS", Reason: "SALES_TARGETS has no\nStatus field"}).Clean()
	const want = "Values from SALES_TARGETS are not in the file: SALES_TARGETS has no Status field"
	ticket := model.ExportTicket{Pivot: &model.PivotSpec{Source: "DB.S.T", Rows: []string{"region", "status"}}, Format: "csv", ComparedLeftOut: left}
	if got := recordMapOf(exportSourceLines(ticket))["Compared table"]; got != want {
		t.Errorf("the record: %q", got)
	}
	if got := narrowedLines(ticket, nil, &model.SliceExportStream{}); !strings.Contains(got, want) {
		t.Errorf("the message: %q", got)
	}
	if (&model.ComparedLeftOut{Table: "T"}).Clean() != nil || (*model.ComparedLeftOut)(nil).Clean() != nil {
		t.Error("without a reason there is nothing to say")
	}
}

func recordMapOf(lines [][2]string) map[string]string {
	out := map[string]string{}
	for _, line := range lines {
		out[line[0]] = line[1]
	}
	return out
}

// Run at its time, a schedule that writes no file tells the people who
// expected one, without the provider's details.
func TestAFailedRunIsEmailed(t *testing.T) {
	pivot := `{"source":"` + demoSource + `","rows":["region"],"columns":[],"measures":[{"function":"count"}],"limit":500}`
	after, subject, text := emailedRun(t, failingProvider{}, pivot, `{}`, false)
	if !strings.HasPrefix(after.LastOutcome, "Failed: ") || after.LastEmailed != "Emailed to ana@example.com that it was not written" {
		t.Fatalf("the run log: %q, %q", after.LastOutcome, after.LastEmailed)
	}
	if !strings.HasPrefix(subject, "Not written: Exceptions") || !strings.HasPrefix(text, "WARNING: Exceptions was not written") || !strings.Contains(text, "Why: the export could not start") {
		t.Errorf("%q: %s", subject, text)
	}
	if strings.Contains(text, "secret-token") || strings.Contains(text, "10.0.0.7") {
		t.Errorf("the details stay in the log: %s", text)
	}
	// Whoever pressed Run now sees it fail.
	if after, subject, _ := emailedRun(t, failingProvider{}, pivot, `{}`, true); subject != "" || !strings.HasPrefix(after.LastEmailed, "Not emailed: ") {
		t.Errorf("Run now: %q %q", subject, after.LastEmailed)
	}
}

func TestPartlyLoadedPeriodsAreNamed(t *testing.T) {
	label := func(fields []string, first, last string, filters ...model.Filter) string {
		periods := model.WholePeriodsOf(fields, []model.DateSpan{{Column: "d", First: first, Last: last}})
		late, cut := partlyLoaded(model.ExportTicket{Pivot: &model.PivotSpec{Source: "DB.S.T", Filters: filters}, NoWhole: &periods, Labels: map[string]string{"d": "Sold"}}, time.Date(2026, 10, 29, 9, 0, 0, 0, time.UTC))
		if len(cut) > 0 {
			return "cut: " + strings.Join(cut, "; ")
		}
		return strings.Join(late, "; ")
	}
	for _, check := range [][4]string{
		{"d@month", "2026-10-01", "2026-10-27", "Sold in DB.S.T has data only up to Oct 27, 2026: 27 of the 31 days of Oct 2026"},
		{"d@quarter", "2026-10-05", "2026-10-27", "Sold in DB.S.T has data for Oct 5, 2026 to Oct 27, 2026 only: 23 of the 92 days of Q4 2026"},
		{"d@week", "2026-10-23", "2026-10-27", "Sold in DB.S.T has data for Oct 23, 2026 to Oct 27, 2026 only, which holds no whole week"},
		{"d@week", "2026-10-19", "2026-10-25", ""},
	} {
		if got := label([]string{check[0]}, check[1], check[2]); got != check[3] {
			t.Errorf("%s: %q, want %q", check[0], got, check[3])
		}
	}
	// steward (round 36): the pivot's own filter set the start; no data is late.
	const twoParts = "cut: Sold in DB.S.T for Sep 15, 2026 to Oct 27, 2026 only"
	if got := label([]string{"d@month"}, "2026-09-15", "2026-10-27", model.Filter{Column: "d", Operator: "on_or_after", Value: "2026-09-15"}); got != twoParts {
		t.Errorf("a filter that cuts: %q", got)
	}
	if got := label([]string{"d@month"}, "2026-10-01", "2026-10-27", model.Filter{Column: "d", Operator: "between", Value: "2026-10-01", ValueTo: "2026-10-27"}); got != "cut: Sold in DB.S.T for Oct 1, 2026 to Oct 27, 2026 only: 27 of the 31 days of Oct 2026" {
		t.Errorf("a filter that ends it: %q", got)
	}
	// Data that stops before its filter does may still be late.
	for name, filter := range map[string]model.Filter{
		"this month":     {Column: "d", Operator: "this_month"},
		"another column": {Column: "e", Operator: "on_or_after", Value: "2026-10-15"},
		"from the 1st":   {Column: "d", Operator: "on_or_after", Value: "2026-10-01"},
	} {
		if got := label([]string{"d@month"}, "2026-10-01", "2026-10-27", filter); !strings.HasPrefix(got, "Sold in DB.S.T has data only up to Oct 27, 2026") {
			t.Errorf("%s: %q", name, got)
		}
	}
}

// "The latest 2 whole months" is worked out from where the data ends each
// time the file is written, and compared tables follow it.
func TestAnExportKeepsTheLatestWholePeriods(t *testing.T) {
	app := identityApp()
	spec := model.PivotSpec{Source: demoSource, Rows: []string{"business_date@month"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 500}
	ticket := model.ExportTicket{Pivot: &spec, RowLimit: 1000, PivotOptions: model.PivotExportOptions{WholePeriods: true, LatestPeriods: 2}}
	stream, notes, err := app.openTicketStream(context.Background(), demo.Provider{}, ticket)
	if err != nil {
		t.Fatal(err)
	}
	var months []string
	for _, row := range drain(t, stream) {
		months = append(months, csvValue(row[0])[:7])
	}
	if strings.Join(months, " ") != "2026-08 2026-09" {
		t.Errorf("the months kept: %v", months)
	}
	if len(notes) != 1 || notes[0][1] != "left out: only the latest 2 whole months are included, Aug 2026 to Sep 2026" {
		t.Errorf("the record: %v", notes)
	}
	// The date field taken out since: the setting means nothing and is not told.
	bare := model.ExportTicket{Pivot: &model.PivotSpec{Source: demoSource, Rows: []string{"region"}, Measures: spec.Measures, Limit: 500}, RowLimit: 1000, PivotOptions: ticket.PivotOptions}
	if stream, notes, err = app.openTicketStream(context.Background(), demo.Provider{}, bare); err != nil || len(notes) != 0 {
		t.Errorf("without a date field: %v %v", notes, err)
	} else {
		drain(t, stream)
	}
	app.identify = nil
	handler := app.routes()
	for _, latest := range []string{"-1", "121", `"2"`} {
		request := httptest.NewRequest(http.MethodPost, "/api/v1/exports", strings.NewReader(`{"format":"csv","pivot":{"source":"`+demoSource+`","rows":["business_date@month"],"columns":[],"measures":[{"function":"count"}],"limit":500},"pivotOptions":{"wholePeriods":true,"latestPeriods":`+latest+`}}`))
		request.Header.Set("Content-Type", "application/json")
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		if recorder.Code != http.StatusBadRequest {
			t.Errorf("latest %s: %d %s", latest, recorder.Code, recorder.Body.String())
		}
	}
}
