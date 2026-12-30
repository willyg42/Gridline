package server

import (
	"fmt"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// A scheduled report of whole weeks or months can come round before any is
// loaded in full: the feed is a day or two late. The file then holds the
// partial period, as the pivot shows it, and the message says so first. A run
// that wrote no file at all tells the people who expected one, too.

// partlyLoaded names the periods an export found only partly loaded, when it
// leaves partial periods out and no period is whole: "Business date in
// DEMO.PUBLIC.SALES is loaded only up to Oct 27, 2026: 2 of the 7 days of the
// week of Oct 26, 2026". Empty for any other export. When it is the pivot's
// own date filter that cuts the period, no data is late: cut says what it
// keeps instead.
func partlyLoaded(ticket model.ExportTicket, at time.Time) (parts, cut []string) {
	if ticket.NoWhole == nil || !ticket.NoWhole.None || ticket.Pivot == nil {
		return nil, nil
	}
	for _, period := range ticket.NoWhole.Kept {
		if period.First <= period.Last {
			continue
		}
		start, _, startOK := model.PeriodBounds(period.DataFirst, period.Period)
		last, end, lastOK := model.PeriodBounds(period.DataLast, period.Period)
		from, fromErr := time.Parse("2006-01-02", period.DataFirst)
		to, toErr := time.Parse("2006-01-02", period.DataLast)
		if !startOK || !lastOK || fromErr != nil || toErr != nil {
			continue
		}
		name := model.PlainName(firstNonEmpty(ticket.Labels[period.Column], period.Column)) + " in " + model.PlainName(ticket.Pivot.Source)
		days := func(from, to time.Time) int { return int(to.Sub(from).Hours()/24+0.5) + 1 }
		day := func(at time.Time) string { return at.Format("Jan 2, 2006") }
		if model.FilterCutsPeriod(ticket.Pivot.Filters, ticket.Pivot.PivotFilters, period, at) {
			text := fmt.Sprintf("%s for %s to %s only", name, day(from), day(to))
			if start.Equal(last) {
				text += fmt.Sprintf(": %d of the %d days of %s", days(from, to), days(start, end), periodTitle(start, period.Period))
			}
			cut = append(cut, text)
			continue
		}
		switch {
		case !start.Equal(last):
			// A part of two periods or more, and none of them whole.
			parts = append(parts, fmt.Sprintf("%s has data for %s to %s only, which holds no whole %s", name, day(from), day(to), period.Period))
		case from.Equal(start):
			parts = append(parts, fmt.Sprintf("%s has data only up to %s: %d of the %d days of %s", name, day(to), days(from, to), days(start, end), periodTitle(start, period.Period)))
		default:
			parts = append(parts, fmt.Sprintf("%s has data for %s to %s only: %d of the %d days of %s", name, day(from), day(to), days(from, to), days(start, end), periodTitle(start, period.Period)))
		}
	}
	if len(parts) == 0 && len(cut) == 0 {
		parts = append(parts, "The dates in "+model.PlainName(ticket.Pivot.Source)+" hold no whole "+ticket.NoWhole.Period)
	}
	return parts, cut
}

// periodTitle names a period by its first day: "the week of Oct 26, 2026",
// "Oct 2026", "Q4 2026" or "2026".
func periodTitle(start time.Time, period string) string {
	switch period {
	case "week":
		return "the week of " + start.Format("Jan 2, 2006")
	case "month":
		return start.Format("Jan 2006")
	case "quarter":
		return fmt.Sprintf("Q%d %d", (int(start.Month())-1)/3+1, start.Year())
	}
	return start.Format("2006")
}

// partlyOutcome is what a run's outcome adds when its rows are of partial
// periods alone.
func partlyOutcome(partly, cut []string) string {
	if len(partly)+len(cut) == 0 {
		return ""
	}
	return ", with partial periods only"
}

// failedRunText is the message sent when a run wrote no file: what failed,
// why, and what to do. The outcome is already in plain words, without
// internal details or credentials: those stay in the log.
func failedRunText(schedule exportSchedule, run scheduleRun, at time.Time) string {
	why := model.PlainName(strings.TrimPrefix(strings.TrimPrefix(run.Outcome, "Failed: "), "Skipped: "))
	again := "To try again, open Gridline on the computer that runs this schedule and choose Run now in File › Scheduled exports."
	if schedule.Zone != "" {
		again = "To try again, whoever made this schedule can choose Run now in Gridline, in File › Scheduled exports."
	}
	return fmt.Sprintf("WARNING: %s was not written, so there is no file this time. This does not mean there was nothing to report.\n\n", mailLine(schedule.Name)) +
		fmt.Sprintf("Why: %s.\n\n", strings.TrimSuffix(why, ".")) +
		fmt.Sprintf("Gridline tried at %s, reading %s on %s.\n\n", at.Format("15:04 on Monday, Jan 2, 2006"), scheduleSource(schedule), schedule.Connection) +
		again + " Otherwise it runs again at its next time.\n"
}

// emailFailedRun tells a schedule's people that a run wrote no file, and says
// how that went for the run log. A Run now that fails is seen by whoever
// pressed it, so it is not sent to everyone.
func (app application) emailFailedRun(schedule exportSchedule, run scheduleRun, at time.Time) string {
	switch {
	case run.RunNow:
		return "Not emailed: a Run now that fails is shown only here"
	case app.mail == nil:
		return "Not emailed: email runs only when Gridline runs on your computer"
	}
	message := mailMessage{
		Subject: fmt.Sprintf("Not written: %s · %s", mailLine(schedule.Name), at.Format("Mon, Jan 2, 2006")),
		Text:    failedRunText(schedule, run, at),
	}
	if err := app.mail.deliver(tellingOfFailure(app.runContext()), schedule.EmailTo, message); err != nil {
		app.logger.Warn("failed scheduled export not emailed", "schedule", schedule.ID, "error", err)
		return notEmailed(err)
	}
	return emailedText(schedule.EmailTo) + " that it was not written"
}
