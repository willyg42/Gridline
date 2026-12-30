package server

import (
	"context"
	"io"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/willyg42/gridline/internal/demo"
	"github.com/willyg42/gridline/internal/model"
)

// A condition on a blank has no value: a run read it as text and panicked.
func TestAReportFiltersOnBlanksAsTheScreenDoes(t *testing.T) {
	run := workedReport(t, []string{targetRegions + `}`}, map[string]string{
		"A1": `=FILTER(Targets!A:A,Targets!A:A<>"")`,
		"C1": `=FILTER(Targets!A:A,Targets!A:A="","none")`,
		"E1": `=FILTER(Targets!A:A,Targets!A:A<>Z1)`,
		"G1": `=GROUPBY(Targets!A:A,Targets!C:C,SUM,,,,Targets!A:A<>"")`,
		"J1": `=GROUPBY(Targets!A:A,Targets!C:C,SUM,,,,Targets!C:C<>"")`,
	})
	if seen(run, "C1") != "none" {
		t.Errorf("no region is blank: %v", seen(run, "C1"))
	}
	for _, cell := range []string{"A1", "E1", "G1", "J1"} {
		if text, ok := seen(run, cell).(string); !ok || text == "" || strings.HasPrefix(text, "#") {
			t.Errorf("%s: %v", cell, seen(run, cell))
		}
	}
}

// panickingProvider is the demo with a fault in every pivot's read.
type panickingProvider struct{ demo.Provider }

func (panickingProvider) Aggregate(context.Context, model.AggregateSpec) (model.AggregateResult, error) {
	var value any
	_ = value.(string)
	return model.AggregateResult{}, nil
}

func TestAPanicInAScheduledRunFailsThatRunOnly(t *testing.T) {
	after, _, text := emailedRun(t, panickingProvider{}, `{"source":"`+demoSource+`","rows":["region"],"measures":[{"function":"count"}]}`, `{}`, false)
	if !strings.HasPrefix(after.LastOutcome, "Failed: ") || strings.Contains(after.LastOutcome, "interface") || after.LastFile != "" {
		t.Errorf("outcome: %q %q", after.LastOutcome, after.LastFile)
	}
	if !strings.Contains(text, "not written") && !strings.Contains(text, "Failed") {
		t.Errorf("the people are told: %q", text)
	}
}

func TestAListCriterionCountsTheQueriesItMayAsk(t *testing.T) {
	cells := []string{formulaCell("A1", `=UNIQUE(Targets!A:A)`)}
	for row := range 9 {
		cells = append(cells, formulaCell("H"+strconv.Itoa(10*row+1), `=SUMIFS(Targets!C:C,Targets!A:A,A1#)`))
	}
	for row := range 60 {
		cells = append(cells, formulaCell("F"+strconv.Itoa(row+1), `=SUM(Targets!C:C)`))
	}
	_, err := planReport(reportOfCells(strings.Join(cells, ","), targetRegions+`}`), false)
	if err == nil || !strings.Contains(err.Error(), "at most 100 totals") {
		t.Fatalf("nine lists of up to 500 criteria and sixty totals are up to 106 queries: %v", err)
	}
}

func TestASummarySortsTextFiguresAsTheScreenDoes(t *testing.T) {
	var lines []summaryLine
	for _, name := range []string{"zebra", "Éclair", "apple", "co-op", "coat", "_x", "Banana"} {
		lines = append(lines, summaryLine{"region": name, "figure": name})
	}
	sorted := reportTable{}.inOrder(lines, []string{"region"}, 2, func(line summaryLine, _ int) any { return line["figure"] })
	var got []string
	for _, line := range sorted {
		got = append(got, line["figure"].(string))
	}
	// As localeCompare orders them.
	if want := "_x apple Banana co-op coat Éclair zebra"; strings.Join(got, " ") != want {
		t.Errorf("got %q, want %q", strings.Join(got, " "), want)
	}
}

func TestPageValuesKeepGroupedTextAsText(t *testing.T) {
	if got := pageValue("1,000", "number"); got != "1,000" {
		t.Errorf("got %#v", got)
	}
}

func TestASavedMailPasswordStaysWithItsServerAndUser(t *testing.T) {
	secrets := memorySecrets{}
	store := newMailStore(t.TempDir()+string(os.PathSeparator)+"mail.json", secrets, slog.New(slog.NewTextHandler(io.Discard, nil)))
	first := mailSettings{Host: "smtp.example.com", Security: "starttls", From: "a@example.com", Username: "ana"}
	for name, change := range map[string]func(*mailSettings){
		"host": func(s *mailSettings) { s.Host = "smtp.example.net" },
		"user": func(s *mailSettings) { s.Username = "ben" },
	} {
		if err := store.save(first, "s3cret-pass", false); err != nil {
			t.Fatal(err)
		}
		next := first
		change(&next)
		if err := store.save(next, "", false); err != nil {
			t.Fatal(err)
		}
		if secrets[mailPasswordKey] != "" || store.view().PasswordSaved {
			t.Errorf("a new %s: the old password is kept", name)
		}
	}
	// The same server and user, on another port, keeps it.
	if err := store.save(first, "s3cret-pass", false); err != nil {
		t.Fatal(err)
	}
	next := first
	next.Host, next.Port, next.Security = "SMTP.example.com", 465, "tls"
	if err := store.save(next, "", false); err != nil || secrets[mailPasswordKey] != "s3cret-pass" {
		t.Errorf("same server: %v", err)
	}
}
