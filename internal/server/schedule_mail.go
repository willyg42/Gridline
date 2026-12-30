package server

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/willyg42/gridline/internal/model"
)

// maximumIntro is the most characters a schedule's own opening line holds.
const maximumIntro = 300

// cleanIntro is a schedule's opening line as one plain paragraph: line breaks
// and control characters become spaces, so it cannot add lines or headers of
// its own; one too long is refused rather than cut.
func cleanIntro(text string) (string, error) {
	cleaned := model.PlainName(text)
	if utf8.RuneCountInString(cleaned) > maximumIntro {
		return "", fmt.Errorf("keep the message to %d characters", maximumIntro)
	}
	return cleaned, nil
}

// setEmail changes whom a schedule emails its files to; none stops emailing.
// onlyWithRows, when given, says whether a file without data rows is emailed,
// and intro, when given, the line each message opens with.
func (store *scheduleStore) setEmail(id string, to []string, onlyWithRows *bool, intro *string) (exportSchedule, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	index := slices.IndexFunc(store.schedules, func(schedule exportSchedule) bool { return schedule.ID == id })
	if index < 0 {
		return exportSchedule{}, errScheduleGone
	}
	store.schedules[index].EmailTo = to
	if onlyWithRows != nil {
		store.schedules[index].OnlyWithRows = *onlyWithRows
	}
	if intro != nil {
		store.schedules[index].Intro = *intro
	}
	if len(to) == 0 {
		store.schedules[index].OnlyWithRows = false
		store.schedules[index].Intro = ""
	}
	if err := store.saveLocked(); err != nil {
		return exportSchedule{}, err
	}
	return store.schedules[index], nil
}

func (app application) handleScheduleEmail(w http.ResponseWriter, r *http.Request) {
	if app.schedulesUnavailable(w) || app.mailUnavailable(w) {
		return
	}
	var request struct {
		To           []string `json:"to"`
		OnlyWithRows *bool    `json:"onlyWithRows"`
		Intro        *string  `json:"intro"`
		// SeenPaused is as in scheduleRequest.
		SeenPaused []string `json:"seenPaused"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, mailRequestMaxBytes)).Decode(&request); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "give the addresses to email"})
		return
	}
	to, err := cleanRecipients(request.To)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if err := app.checkRecipients(to); err != nil {
		if schedule, found := app.schedules.get(r.PathValue("id")); found {
			app.auditRefusal(r, schedule, to)
		}
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	var intro *string
	if request.Intro != nil {
		cleaned, err := cleanIntro(*request.Intro)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		intro = &cleaned
	}
	if schedule, found := app.schedules.get(r.PathValue("id")); found {
		after := schedule
		after.EmailTo = to
		if app.asksAboutPaused(w, schedule, after, request.SeenPaused) {
			return
		}
	}
	saved, err := app.schedules.setEmail(r.PathValue("id"), to, request.OnlyWithRows, intro)
	app.writeScheduleChange(w, saved, err)
}

// emailScheduledFile sends a run's file to the schedule's people and says
// how that went, for the run log: whom it went to, or why it did not.
func (app application) emailScheduledFile(schedule exportSchedule, run scheduleRun, at time.Time) string {
	if app.mail == nil {
		return "Not emailed: email runs only when Gridline runs on your computer"
	}
	path := filepath.Join(app.schedules.folder, run.File)
	message := mailMessage{
		Subject: fmt.Sprintf("%s · %s", mailLine(schedule.Name), at.Format("Mon, Jan 2, 2006")),
	}
	var text strings.Builder
	// Dates without any data come before everything, in the subject too.
	if warning := run.Dates.warning(); warning != "" {
		message.Subject = "Check the data: " + message.Subject
		text.WriteString(warning + "\n\n")
		message.ChartsAfter++
	} else if note := dataAgeText(run, at); note != "" {
		// Old data next, above the numbers it is behind.
		text.WriteString(note + "\n\n")
		message.ChartsAfter++
	}
	if note := run.Dates.note(); note != "" {
		text.WriteString(note + "\n\n")
		message.ChartsAfter++
	}
	// The schedule's own line first, as a person's note above a report.
	if intro, err := cleanIntro(schedule.Intro); err == nil && intro != "" {
		text.WriteString(intro + "\n\n")
		message.ChartsAfter++
	}
	fmt.Fprintf(&text, "%s, written by Gridline at %s.\n\n", mailLine(schedule.Name), at.Format("15:04 on Monday, Jan 2, 2006"))
	// The charts come next, above the numbers, as a reader opens it for them.
	message.ChartsAfter++
	message.Charts = app.mailCharts(schedule, run)
	details := ""
	if run.Report != nil {
		fmt.Fprintf(&text, "Figures worked out from %s, on %s.\n", sourcesText(schedule.Request), schedule.Connection)
		block, table := reportBlock(run.Report)
		details = "\n" + block + "\n"
		if run.Report.cut != "" {
			details += "\nNot a total of all rows: " + run.Report.cut + ".\n"
		}
		if run.Report.cutLists != "" {
			details += "\nCut short: " + run.Report.cutLists + ".\n"
		}
		if run.Report.approximate {
			details += "\nMedians and percentiles are Snowflake's estimates.\n"
		}
		if len(run.Report.hidden) > 0 {
			details += fmt.Sprintf("\nA pivot of %s hides small groups, so figures of its rows or of only some of them read hidden.\n", strings.Join(run.Report.hidden, ", "))
		}
		message.Tables = append(message.Tables, table)
	} else {
		text.WriteString(runSummary(run, sourcesText(schedule.Request), schedule.Connection))
	}
	for _, headline := range run.Headlines {
		block, tables := headlineParts(headline.figures(), headline.sheet, headline.filtered, headline.look)
		details += block
		message.Tables = append(message.Tables, tables...)
	}
	if left := leftOutText(run); left != "" {
		// A paragraph of its own: whoever answers for the data looks for it.
		text.WriteString("\n" + left)
		if details != "" && !strings.HasPrefix(details, "\n") {
			text.WriteString("\n")
		}
	}
	text.WriteString(details)
	info, err := os.Stat(path)
	switch {
	case err != nil:
		app.logger.Error("scheduled file to email not found", "schedule", schedule.ID, "error", err)
		return "Not emailed: the file could not be read"
	case info.Size() > maximumMailAttachment:
		where := "it is in the scheduled exports folder on the computer that wrote it"
		if app.hosted != nil {
			where = "it was not kept, so ask for a schedule of fewer rows or columns"
		}
		fmt.Fprintf(&text, "\nThe file, %s, is %s MB, too large to attach; %s.\n", run.File, groupDigits(info.Size()>>20), where)
	default:
		data, err := os.ReadFile(path)
		if err != nil {
			app.logger.Error("scheduled file to email not read", "schedule", schedule.ID, "error", err)
			return "Not emailed: the file could not be read"
		}
		message.FileName, message.File = run.File, data
		fmt.Fprintf(&text, "\nThe file is attached: %s.%s\n", run.File, chartNote(run.Headlines, run.File))
		if run.RecordFile != "" {
			if record, err := os.ReadFile(filepath.Join(app.schedules.folder, run.RecordFile)); err == nil {
				message.RecordName, message.Record = run.RecordFile, record
				fmt.Fprintf(&text, "Where it came from is attached too: %s.\n", run.RecordFile)
			}
		}
	}
	// Demo data has no query anyone could look up.
	if run.QueryID != "" && !strings.HasPrefix(run.QueryID, "demo") {
		fmt.Fprintf(&text, "Snowflake query ID: %s\n", run.QueryID)
	}
	message.Text = text.String()
	if err := app.mail.deliver(app.runContext(), schedule.EmailTo, message); err != nil {
		app.logger.Warn("scheduled file not emailed", "schedule", schedule.ID, "error", err)
		return notEmailed(err)
	}
	return emailedText(schedule.EmailTo) + run.Dates.record()
}

// dataEndsText says where a pivot's data ends, "the data ends Oct 27, 2026"
// or, for monthly figures, "the data ends with Oct 2026" (as the page does,
// see endDay), and of which rows when filters narrowed them.
func dataEndsText(end model.DataEnd) string {
	rows := "the data"
	if end.Filtered {
		rows = "the data under its filters"
	}
	if day, err := time.Parse(time.DateOnly, end.Day); end.Monthly && err == nil {
		return rows + " ends with " + day.Format("Jan 2006")
	}
	return rows + " ends " + readableDay(end.Day)
}

// dataAgeText is the message's own paragraph about data that ends well before
// the run, so its latest month is not read as last month: "" when the data
// reaches the last whole period, or it is not known where it ends. A pack
// says it once for the sheets that agree.
func dataAgeText(run scheduleRun, at time.Time) string {
	var notes []string
	ends := append([]model.DataEnd(nil), run.RowEnds...)
	for _, headline := range run.Headlines {
		if headline.figures() != nil && headline.figures().DataEnd != nil {
			ends = append(ends, *headline.figures().DataEnd)
		}
	}
	for _, end := range ends {
		if days := end.Late(at); days > 0 {
			if note := fmt.Sprintf("%s, %d days before this run", dataEndsText(end), days); !slices.Contains(notes, note) {
				notes = append(notes, note)
			}
		}
	}
	if len(notes) == 0 {
		return ""
	}
	return "NOTE: " + strings.Join(notes, "; ") + ". Nothing newer is in this report."
}

// mailCharts are the pictures of the charts a run's Excel file draws, for the
// message's body: at most maximumMailCharts, each as the file draws it. A
// chart that cannot be drawn here is left to the file.
func (app application) mailCharts(schedule exportSchedule, run scheduleRun) []mailChartImage {
	if !strings.HasSuffix(strings.ToLower(run.File), ".xlsx") {
		return nil
	}
	var charts []mailChartImage
	for _, headline := range run.Headlines {
		if len(charts) == maximumMailCharts {
			break
		}
		plan := mailChartOf(headline.laid)
		if plan == nil {
			continue
		}
		title := plan.title
		if title == "" {
			title = headline.sheet
		}
		if title == "" {
			title = schedule.Name
		}
		plan.title = mailLine(title)
		picture, err := mailChartPNG(plan)
		if err != nil || len(picture) > maximumMailChartBytes {
			app.logger.Warn("a chart was left out of the scheduled email", "schedule", schedule.ID, "error", err, "bytes", len(picture))
			continue
		}
		charts = append(charts, mailChartImage{Title: plan.title, Note: model.PlainName(plan.note), PNG: picture})
	}
	return charts
}

// sheetHeadline is what a run wrote, for the message: its sheet's name in a
// pack (empty for a file of one sheet), the laid-out pivot when it is one,
// and the search and filters it was read with, so a total in the message is
// not taken for the whole table's.
type sheetHeadline struct {
	sheet    string
	laid     *model.SliceExportStream
	filtered string
	// rows and source are what a pack's sheet holds and read, for the
	// message to say sheet by sheet.
	rows   int64
	source string
	// look has the sheet's conditional formatting, for the rows listed.
	look *sheetLook
	// told is the pivot laid out only to be read, of a file that is not.
	told *model.SliceExportStream
}

// figures is what a message says of the sheet's pivot.
func (headline sheetHeadline) figures() *model.SliceExportStream {
	if headline.laid != nil {
		return headline.laid
	}
	return headline.told
}

// leftOutText is the message's lines on hidden columns, and on the restricted ones: those the
// file uses, "Uses restricted columns: Pay (shown as Sum of Pay).", and those
// it left out, "Left out: Bonus (restricted).", or "" with none. A pack whose
// sheets differ says it sheet by sheet. Names only: whoever restricted them
// knows them, and no value is sent.
func leftOutText(run scheduleRun) string {
	var texts []string
	sheets := map[string][]string{}
	for _, restricted := range run.Restricted {
		for _, text := range restricted.sentences() {
			if sheets[text] == nil {
				texts = append(texts, text)
			}
			sheets[text] = append(sheets[text], mailLine(restricted.Sheet))
		}
	}
	var out strings.Builder
	for _, text := range texts {
		if len(sheets[text]) < len(run.Restricted) {
			out.WriteString(strings.Join(sheets[text], ", ") + ": ")
			text = strings.ToLower(text[:1]) + text[1:]
		}
		out.WriteString(text + "\n")
	}
	if text := omittedText(run.Omitted); text != "" {
		out.WriteString(mailLine(text) + "\n")
	}
	return out.String()
}

// sentences are what a message says of one sheet's restricted columns.
func (restricted sheetRestricted) sentences() []string {
	columns := func(count int) string {
		if count == 1 {
			return "1 restricted column"
		}
		return fmt.Sprintf("%d restricted columns", count)
	}
	var out []string
	if restricted.Uses != "" {
		// Whole, however long: one cut short would leave a column unsaid.
		out = append(out, "Uses restricted columns: "+model.PlainName(restricted.Uses)+".")
	}
	names := make([]string, 0, len(restricted.Left))
	for _, name := range restricted.Left {
		names = append(names, mailLine(name))
	}
	switch {
	case len(names) == 0 && restricted.Unnamed == 0:
	case len(names) == 0:
		out = append(out, "Left out: "+columns(restricted.Unnamed)+".")
	case restricted.Unnamed > 0:
		out = append(out, fmt.Sprintf("Left out: %s and %d more (restricted).", strings.Join(names, ", "), restricted.Unnamed))
	default:
		out = append(out, fmt.Sprintf("Left out: %s (restricted).", strings.Join(names, ", ")))
	}
	if len(restricted.Everyone) > 0 {
		everyone := make([]string, len(restricted.Everyone))
		for index, name := range restricted.Everyone {
			everyone[index] = mailLine(name)
		}
		out = append(out, fmt.Sprintf("Left out: %s (restricted for everyone).", strings.Join(everyone, ", ")))
	}
	if len(restricted.Hidden) > 0 {
		hidden := make([]string, len(restricted.Hidden))
		for index, name := range restricted.Hidden {
			hidden[index] = mailLine(name)
		}
		out = append(out, fmt.Sprintf("Left out: %s (hidden on the sheet).", strings.Join(hidden, ", ")))
	}
	if restricted.TakenOut != "" {
		out = append(out, "Because of a restriction, it "+restricted.TakenOut+".")
	}
	if count := len(restricted.StillOut); count > 0 {
		left := make([]string, count)
		for index, name := range restricted.StillOut {
			left[index] = mailLine(name)
		}
		was := "It was taken out when it was restricted, and has"
		if count > 1 {
			was = "They were taken out when they were restricted, and have"
		}
		out = append(out, fmt.Sprintf("Still left out: %s. %s not been put back.", andList(left), was))
	}
	if restricted.Unchecked > 0 {
		out = append(out, "Not checked: "+columns(restricted.Unchecked)+", saved without a name.")
	}
	return out
}

// rowsWord is "row" for one row and "rows" for any other number.
func rowsWord(rows int64) string {
	if rows == 1 {
		return "row"
	}
	return "rows"
}

// runSummary is the message's line of what a run wrote: one table's rows,
// or, for a pack whose sheets read more than one table or that names its
// sheets, a line per sheet, "Pivot: 3 rows from DEMO.PUBLIC.SALES".
func runSummary(run scheduleRun, source, connection string) string {
	sheets := 0
	for _, headline := range run.Headlines {
		if headline.sheet != "" {
			sheets++
		}
	}
	// A plain "Written" says nothing to whoever the file was sent to; how a
	// run fell short of it is said.
	outcome, pack := run.Outcome+": ", strings.TrimPrefix(run.Outcome, "Written, ")+", "
	if run.Outcome == "Written" {
		outcome, pack = "", ""
	}
	if sheets < 2 {
		// A pivot laid out as shown counts its total lines apart, so the
		// number matches the rows the pivot shows and the schedule's card.
		if len(run.Headlines) == 1 {
			rows := dataRowsOf(run)
			if rows == 0 && run.Rows > 0 {
				// Its total line alone is not a row of data.
				return fmt.Sprintf("%s0 rows from %s, on %s.\n", outcome, source, connection)
			}
			if totals := run.Rows - rows; totals > 0 {
				others := 0
				if laid := run.Headlines[0].laid; laid != nil {
					others = laid.OtherLines
				}
				return fmt.Sprintf("%s%s from %s, on %s.\n", outcome, rowsText(rows, totals, others), source, connection)
			}
		}
		return fmt.Sprintf("%s%s %s from %s, on %s.\n", outcome, groupDigits(run.Rows), rowsWord(run.Rows), source, connection)
	}
	// A pack counts its data rows, as its card does: a pivot sheet's total
	// lines are named beside it, not added in.
	var text strings.Builder
	all := dataRowsOf(run)
	fmt.Fprintf(&text, "%s%s %s in all, on %s:\n", pack, groupDigits(all), rowsWord(all), connection)
	for _, headline := range run.Headlines {
		rows := headlineDataRows(run, headline)
		held := rowsText(rows, 0, 0)
		if headline.laid != nil {
			held = rowsText(rows, headline.rows-rows, headline.laid.OtherLines)
		}
		fmt.Fprintf(&text, "  %s: %s from %s\n", mailLine(headline.sheet), held, headline.source)
	}
	return text.String()
}

// rowsText counts a sheet's rows as every record of it does: "6 rows and a
// total line", or "10 rows, an Other line and a total line" when `others` of
// the `more` lines add up the rows a filter left out.
func rowsText(rows, more int64, others int) string {
	parts := []string{groupDigits(rows) + " " + rowsWord(rows)}
	switch {
	case more <= 0:
		return parts[0]
	case others == 1:
		parts = append(parts, "an Other line")
	case others > 1:
		parts = append(parts, fmt.Sprintf("%d Other lines", others))
	}
	if totals := more - int64(others); totals > 0 {
		parts = append(parts, totalLinesText(totals))
	}
	return joinedNames(parts)
}

// otherLinesText names the Other lines after the rows they follow, or is
// nothing when there are none.
func otherLinesText(others int) string {
	switch {
	case others <= 0:
		return ""
	case others == 1:
		return " and the Other line"
	}
	return " and the Other lines"
}

// totalLinesText is "a total line" or "3 total lines".
func totalLinesText(totals int64) string {
	if totals == 1 {
		return "a total line"
	}
	return fmt.Sprintf("%d total lines", totals)
}

// totalLines counts a laid-out pivot's total lines (Grand total, a group's
// Total): the rows whose label is a total.
func totalLines(laid *model.SliceExportStream) int {
	count := 0
	for _, row := range laid.Rows {
		for _, value := range row {
			if total, ok := value.(totalCell); ok {
				if _, label := total.value.(string); label {
					count++
					break
				}
			}
		}
	}
	return count
}

// chartNote says that an Excel file holds a chart of its pivot, which a
// reader of the message would not otherwise know to look for.
func chartNote(headlines []sheetHeadline, file string) string {
	if !strings.HasSuffix(strings.ToLower(file), ".xlsx") {
		return ""
	}
	charts := 0
	for _, headline := range headlines {
		if headline.laid != nil && headline.laid.Chart != nil {
			charts++
		}
	}
	switch charts {
	case 0:
		return ""
	case 1:
		return " It has a chart beside the pivot."
	}
	return fmt.Sprintf(" It has %d charts, each beside its pivot.", charts)
}

// filteredText is the search and filters an export reads with, as one line
// of a message ("Filtered: Region equals West"), or empty with none. It
// names them as the file's Provenance sheet does.
func filteredText(ticket model.ExportTicket) string {
	search, searchColumns, filters := ticket.Spec.Search, ticket.Spec.SearchColumns, ticket.Spec.Filters
	if ticket.Pivot != nil {
		search, searchColumns = ticket.Pivot.Search, ticket.Pivot.SearchColumns
		filters = append(append([]model.Filter{}, ticket.Pivot.Filters...), ticket.Pivot.PivotFilters...)
	}
	var parts []string
	for _, line := range searchAndFilterLines(ticket.Labels, restrictionsOf(ticket), search, searchColumns, filters) {
		switch {
		case line[0] == "Search" && line[1] == searchNotKept:
			parts = append(parts, "search "+searchNotKept)
		case line[0] == "Search" && line[1] != "none":
			parts = append(parts, "search \""+mailLine(line[1])+"\"")
		case strings.HasPrefix(line[0], "Filter "):
			parts = append(parts, mailLine(line[1]))
		}
	}
	if len(parts) == 0 {
		return ""
	}
	return "Filtered: " + strings.Join(parts, "; ")
}

// headlineText is the numbers a reader opens the file for, readable in the
// message: the latest whole period first, when the pivot runs across
// periods, then the grand total, which says what partial periods it holds.
// In a pack each block is named for its sheet.
func headlineText(laid *model.SliceExportStream, sheet, filtered string) string {
	text, _ := headlineParts(laid, sheet, filtered, nil)
	return text
}

// headlineParts is headlineText with each of its blocks as a table too, for
// the message's page.
func headlineParts(laid *model.SliceExportStream, sheet, filtered string, look *sheetLook) (string, []mailTable) {
	var text strings.Builder
	var tables []mailTable
	// begin and end mark a block: the paragraph a table stands for.
	from := 0
	begin := func(title string) {
		text.WriteString("\n")
		from = text.Len()
		text.WriteString(title + "\n")
		tables = append(tables, mailTable{Title: title})
	}
	line := func(cells ...string) {
		table := &tables[len(tables)-1]
		table.Rows = append(table.Rows, cells)
	}
	end := func() { tables[len(tables)-1].Text = strings.TrimSuffix(text.String()[from:], "\n") }
	// A line each for the filters, the pivot's own rule and the periods left out.
	for line := range strings.SplitSeq(filtered, "\n") {
		if line == "" {
			continue
		}
		if sheet != "" {
			line = mailLine(sheet) + " · " + line
		}
		text.WriteString(model.PlainName(line) + "\n")
	}
	if laid == nil || (len(laid.Headline) == 0 && laid.Period == "" && len(laid.Kept) == 0 && laid.Highest == nil) {
		return text.String(), nil
	}
	block := func(title string, items []model.ExportHeadline) {
		if sheet != "" {
			title = mailLine(sheet) + " · " + title
		}
		// The heading is built here around names already cut to length; only
		// its line breaks and the like are taken out, so it is never cut short.
		begin(model.PlainName(title))
		for _, item := range items {
			fmt.Fprintf(&text, "  %s: %s\n", mailLine(headlineName(item.Column)), headlineValue(item))
			line(mailLine(headlineName(item.Column)), headlineValue(item))
		}
		end()
	}
	// The highest first, as a reader asks for it, then the lowest.
	extremes := func() {
		for _, extreme := range []struct {
			name string
			row  *model.ExportLowest
		}{{"Highest", laid.Highest}, {"Lowest", laid.Lowest}} {
			if extreme.row == nil {
				continue
			}
			label, value := extremeLine(extreme.name, extreme.row, rowsLeftOut(laid))
			fmt.Fprintf(&text, "  %s, %s\n", label, value)
			line(label, value)
			if extreme.row.All {
				// One line says it of both.
				break
			}
		}
		end()
	}
	if laid.Period != "" {
		title := laid.Period + ", the latest complete period"
		if laid.PeriodNewer != "" {
			title += " with rows here; " + laid.PeriodNewer + " has none"
		}
		if laid.DataEnd != nil {
			title += " (" + dataEndsText(*laid.DataEnd) + ")"
		}
		block(title, laid.PeriodHeadline)
		extremes()
	}
	// Named for the periods it covers, so it is not taken for the table's.
	title := "Grand total"
	if laid.AllRowsTotal {
		// The rows listed are only those the rule keeps; the total is not theirs.
		title = "Total of all rows, including those " + firstNonEmpty(laid.AllRowsBy, "its own rule leaves out")
	}
	if laid.Periods != "" {
		title += ", " + laid.Periods
	}
	if len(laid.Partial) > 0 {
		title += " (only part of " + strings.Join(laid.Partial, " and ") + ")"
	}
	if len(laid.Headline) > 0 {
		block(title, laid.Headline)
	}
	if laid.Period == "" && laid.Highest != nil {
		if len(laid.Headline) == 0 {
			// Shares only: no total to head them, so they are named by their field.
			block("By "+laid.Highest.Field, nil)
		}
		extremes()
	}
	if len(laid.Kept) > 0 {
		// The rows a filter keeps are often the point of the report (the
		// regions under target), so they are listed, not only attached.
		rows, columns := fitKept(laid.Kept, laid.KeptBy, laid.KeptColumns)
		shown, others := len(rows)+laid.KeptMore, 0
		for _, row := range rows {
			if row.Other {
				shown, others = shown-1, others+1
			}
		}
		heading := fmt.Sprintf("The %d %s the pivot shows", shown, rowsWord(int64(shown)))
		heading += otherLinesText(others)
		otherColumns := ""
		if of := columns; of != nil && of.Shown < of.Of {
			which := "first"
			if of.Latest {
				which = "latest"
			}
			heading += fmt.Sprintf(", for the %s %d of %s %s", which, of.Shown, groupDigits(int64(of.Of)), of.Name)
			if of.Total {
				heading += " and the total"
			}
			otherColumns = fmt.Sprintf("the other %s %s are in the file", groupDigits(int64(of.Of-of.Shown)), of.Name)
			if of.Of-of.Shown == 1 {
				otherColumns = fmt.Sprintf("the other %s is in the file", strings.TrimSuffix(of.Name, "s"))
			}
		}
		if sheet != "" {
			heading = mailLine(sheet) + " · " + heading
		}
		begin(model.PlainName(heading))
		table := &tables[len(tables)-1]
		listed := keptTable(rows, laid.KeptBy, columns)
		listed.Title = table.Title
		*table = listed
		partial := false
		for _, row := range rows {
			text.WriteString(keptRowText(row))
			partial = partial || slices.ContainsFunc(row.Items, func(item model.ExportHeadline) bool { return item.Partial })
		}
		var notes []string
		if laid.KeptMore > 0 {
			more := fmt.Sprintf("and %d more", laid.KeptMore)
			if otherColumns != "" {
				more += " " + rowsWord(int64(laid.KeptMore))
			}
			more += otherLinesText(laid.OtherLines - others)
			notes = append(notes, more+", in the file")
		}
		if otherColumns != "" {
			notes = append(notes, otherColumns)
		}
		if partial {
			table.Notes = append(table.Notes, "* Partial: "+someOf(laid.PartialNotes, 3))
		}
		if len(notes) > 0 {
			table.Notes = append(table.Notes, strings.Join(notes, "; "))
		}
		if legend := look.legend(laid); legend != "" {
			table.Notes = append(table.Notes, legend)
		}
		for _, note := range table.Notes {
			fmt.Fprintf(&text, "  %s\n", note)
		}
		end()
	}
	return text.String(), tables
}

// keptRowText is a kept row's lines of the message: its values on one line,
// or, for a pivot of several values across columns, a line for each column.
func keptRowText(row model.ExportKeptRow) string {
	type group struct {
		under  string
		values []string
	}
	var groups []group
	several := false
	for _, item := range row.Items {
		if len(groups) == 0 || groups[len(groups)-1].under != item.Under {
			groups = append(groups, group{under: item.Under})
		}
		last := &groups[len(groups)-1]
		last.values = append(last.values, mailLine(headlineName(item.Column))+" "+keptValue(item))
		several = several || len(last.values) > 1
	}
	label := mailLine(row.Label)
	if len(groups) == 0 || groups[0].under == "" {
		var values []string
		for _, each := range groups {
			values = append(values, each.values...)
		}
		return fmt.Sprintf("  %s: %s\n", label, strings.Join(values, " · "))
	}
	if !several {
		values := make([]string, len(row.Items))
		for at, item := range row.Items {
			values[at] = mailLine(item.Under) + " " + keptValue(item)
		}
		return fmt.Sprintf("  %s: %s\n", label, strings.Join(values, " · "))
	}
	text := "  " + label + "\n"
	for _, each := range groups {
		text += fmt.Sprintf("    %s: %s\n", mailLine(each.under), strings.Join(each.values, " · "))
	}
	return text
}

// keptValue is a listed value as the pivot shows it: with its icon, its F or U
// against plan, and a star for a month covered only in part.
func keptValue(item model.ExportHeadline) string {
	text := headlineValue(item)
	if icon := item.Look.Icon.Glyph; icon != "" {
		text = icon + " " + text
	}
	return text + keptMarks(item)
}

func keptMarks(item model.ExportHeadline) string {
	marks := ""
	if mark := mailLine(item.Mark); mark != "" {
		marks = " " + mark
	}
	if item.Partial {
		marks += "*"
	}
	return marks
}

// widestMailTable is how wide, in pixels, a message's table of rows is: more
// is cut off or shrunk in a mail window.
const widestMailTable = 900

// fitKept leaves columns (weeks) out of the rows a message lists until their
// table is not too wide: the oldest first when the latest are listed, else the
// last. The text lists the same ones, and the note under them counts the rest.
func fitKept(rows []model.ExportKeptRow, by string, columns *model.ExportKeptColumns) ([]model.ExportKeptRow, *model.ExportKeptColumns) {
	for columns != nil && columns.Shown > 1 && keptTable(rows, by, columns).wide() > widestMailTable {
		headings := slices.Clone(columns.Headings)
		at := 0
		if !columns.Latest {
			at = len(headings) - 1
			if columns.Total {
				at--
			}
		}
		if at < 0 || at >= len(headings) {
			break
		}
		left := headings[at]
		fewer := *columns
		fewer.Shown, fewer.Headings = columns.Shown-1, slices.Delete(headings, at, at+1)
		columns = &fewer
		narrower := make([]model.ExportKeptRow, len(rows))
		for index, row := range rows {
			row.Items = slices.DeleteFunc(slices.Clone(row.Items), func(item model.ExportHeadline) bool { return item.Under == left })
			narrower[index] = row
		}
		rows = narrower
	}
	return rows, columns
}

// keptTable is the rows a filter keeps under a heading for each value, in the
// order the values first come, those of a pivot with column fields column by
// column: a row of the columns (Week of Oct 19, 2026) over a row of the values
// (Sum of Net sales), or the columns alone when there is one value. A value a
// row lacks is left empty. The labels are headed by their field (Region), so a
// screen reader never meets an empty heading.
func keptTable(kept []model.ExportKeptRow, by string, columns *model.ExportKeptColumns) mailTable {
	first := mailLine(by)
	if first == "" {
		first = "Row"
	}
	name := func(item model.ExportHeadline) string { return mailLine(headlineName(item.Column)) }
	var names []string
	for _, row := range kept {
		for _, item := range row.Items {
			if item.Under != "" && !slices.Contains(names, name(item)) {
				names = append(names, name(item))
			}
		}
	}
	type heading struct{ under, name string }
	heads := []heading{{}}
	of := func(item model.ExportHeadline) heading { return heading{item.Under, name(item)} }
	if columns != nil {
		// Every column that has a value in any row, in the pivot's order.
		for _, under := range columns.Headings {
			for _, each := range names {
				if slices.ContainsFunc(kept, func(row model.ExportKeptRow) bool {
					return slices.ContainsFunc(row.Items, func(item model.ExportHeadline) bool { return of(item) == heading{under, each} })
				}) {
					heads = append(heads, heading{under, each})
				}
			}
		}
	}
	table := mailTable{Looks: map[[2]int]mailCellLook{}}
	for index, row := range kept {
		cells := make([]string, len(heads))
		cells[0] = mailLine(row.Label)
		for _, item := range row.Items {
			at := slices.Index(heads[1:], of(item)) + 1
			// Two values of one name each keep a column of their own.
			if at == 0 || cells[at] != "" {
				heads, cells = append(heads, of(item)), append(cells, "")
				at = len(heads) - 1
			}
			cells[at] = headlineValue(item) + keptMarks(item)
			if item.Look != (model.CellLook{}) || item.Partial {
				table.Looks[[2]int{index, at}] = mailCellLook{CellLook: item.Look, partial: item.Partial}
			}
		}
		table.Rows = append(table.Rows, cells)
	}
	table.Head = []string{first}
	for at, head := range heads[1:] {
		switch {
		case head.under == "":
			table.Head = append(table.Head, head.name)
		case len(names) == 1:
			// One value: its columns' names say enough.
			table.Head = append(table.Head, mailLine(head.under))
		default:
			table.Head = append(table.Head, head.name)
			if last := len(table.Groups) - 1; last >= 0 && heads[at].under == head.under && at > 0 {
				table.Groups[last].Span++
			} else {
				table.Groups = append(table.Groups, mailHeadGroup{Name: mailLine(head.under), Span: 1})
			}
		}
	}
	return table
}

// maximumMailLabel is how many characters of a name from the data or the
// workbook (a region, a value's name) the message text holds.
const maximumMailLabel = 80

// mailLine is text from the warehouse or a workbook as one plain line of a
// message: line breaks, other control characters and direction overrides
// become spaces, runs of spaces one, and a long one is cut with "…", so a
// label cannot add lines of its own to a report.
func mailLine(text string) string {
	cleaned := model.PlainName(text)
	if utf8.RuneCountInString(cleaned) > maximumMailLabel {
		cleaned = strings.TrimSpace(string([]rune(cleaned)[:maximumMailLabel-1])) + "…"
	}
	return cleaned
}

// headlineName is a value's name without the "Total · " its grand total
// column carries.
func headlineName(column model.ExportColumn) string {
	name := strings.TrimPrefix(column.Header, "Total · ")
	if name == "Total" || name == "" {
		return "Value"
	}
	return name
}

// headlineValue is a grand total as its column reads in the file: by the
// value's number format code when it has one (so a total in millions reads
// "$3,027,305.6M", as its cell does), else a percentage, dollars and cents, or
// a number grouped in thousands.
func headlineValue(item model.ExportHeadline) string {
	if item.Largest != "" {
		largest := item.Largest
		item.Largest = ""
		return "largest " + mailLine(largest) + ", " + headlineValue(item)
	}
	if item.Hidden != "" {
		return item.Hidden
	}
	value, column := item.Value, item.Column
	if text, ok := codeNumber(value, column.Format); ok {
		if item.Signed && value > 0 && strings.ContainsAny(text, "123456789") && !strings.HasPrefix(text, "+") {
			text = "+" + text
		}
		return text
	}
	if strings.Contains(column.Format, "%") || column.Type == "percent" {
		return signedText(strconv.FormatFloat(math.Abs(value)*100, 'f', 1, 64)+"%", value, item.Signed)
	}
	decimals := 0
	if column.Type == "currency" || value != math.Trunc(value) {
		decimals = 2
	}
	text := groupedDecimal(math.Abs(value), decimals)
	if column.Type == "currency" {
		text = "$" + text
	}
	return signedText(text, value, item.Signed)
}

// signedText puts a number's sign before its text: "-", or "+" for a rise
// when signed. One that rounds to nothing has none: "0.0%", never "-0.0%".
func signedText(text string, value float64, signed bool) string {
	switch {
	case !strings.ContainsAny(text, "123456789"):
		return text
	case value < 0:
		return "-" + text
	case signed && value > 0:
		return "+" + text
	}
	return text
}

// groupedDecimal writes a non-negative number with thousands separators.
func groupedDecimal(value float64, decimals int) string {
	// A half rounds up, as the page rounds it: $550.50 is $551 in both.
	if scale := math.Pow10(decimals); value*scale < 1<<52 {
		if whole, half := math.Modf(value * scale); half == 0.5 {
			value = (whole + 1) / scale
		}
	}
	whole, fraction, _ := strings.Cut(strconv.FormatFloat(value, 'f', decimals, 64), ".")
	var out strings.Builder
	for index, digit := range whole {
		if index > 0 && (len(whole)-index)%3 == 0 {
			out.WriteByte(',')
		}
		out.WriteRune(digit)
	}
	if fraction != "" {
		out.WriteString("." + fraction)
	}
	return out.String()
}

// emailedText names the people a file went to: each of up to three, or how many.
func emailedText(to []string) string {
	if len(to) <= 3 {
		return "Emailed to " + strings.Join(to, ", ")
	}
	return fmt.Sprintf("Emailed to %d people", len(to))
}
