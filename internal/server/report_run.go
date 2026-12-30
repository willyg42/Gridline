package server

import (
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"maps"
	"math"
	"os"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// A scheduled run of a report sheet: it works the sheet out (report_eval.go),
// writes it as an Excel or CSV file with every cell where it is on the sheet,
// and keeps what the message shows of it.

// maximumFormulaLines is how many formulas a file's record lists.
const maximumFormulaLines = 100

// reportResult is a report worked out: the rows of the sheet as shown.
type reportResult struct {
	name  string
	cells [][]reportShown
	// hidden are the worksheets whose small groups left a figure out.
	hidden []string
	// whys says of each hidden cell why, as "B4: the pivot hides that figure".
	whys []string
	// cut names the cells that total rows pasted from a cut list, and cutLists
	// the list formulas that show only their first rows. approximate says a
	// median or percentile is Snowflake's estimate.
	cut         string
	cutLists    string
	approximate bool
}

// reportShown is one cell as written: its value, its text as the sheet shows
// it, and how it looks. A blank cell has an empty text.
type reportShown struct {
	value any
	text  string
	code  string
	bold  bool
}

func (shown reportShown) number() (float64, bool) {
	number, ok := shown.value.(float64)
	return number, ok
}

// showReport lays the worked-out cells on the sheet's rows and columns.
func showReport(run *reportRun) *reportResult {
	plan := run.plan
	rows, columns := plan.rows, plan.columns
	places := slices.Clone(plan.order)
	for place := range run.spills {
		rows, columns = max(rows, place.row), max(columns, place.column+1)
		if _, typed := plan.cells[place]; !typed {
			places = append(places, place)
		}
	}
	result := &reportResult{name: model.PlainName(firstNonEmpty(plan.report.Sheet, "Report")), cells: make([][]reportShown, rows)}
	for row := range result.cells {
		result.cells[row] = make([]reportShown, columns)
	}
	for _, place := range places {
		cell := plan.cells[place]
		shown := reportShown{code: cell.Code, bold: cell.Bold, value: run.cell(place)}
		if spill, known := run.spills[place]; known && shown.code == "" {
			shown.code = spill.code
		}
		switch value := shown.value.(type) {
		case reportRestricted:
			shown.value, shown.text = value.mark(), value.mark()
		case reportError:
			shown.value, shown.text = string(value), string(value)
		case float64:
			value = fifteenDigits(value)
			shown.value, shown.text = value, reportNumber(value, shown.code)
		case bool:
			shown.text = strings.ToUpper(textOf(value))
			shown.value = shown.text
		case string:
			shown.text = value
		default:
			shown.value, shown.text = "", ""
		}
		result.cells[place.row-1][place.column] = shown
	}
	return result
}

// reportNumber writes a number as a cell shows it: by its format code, else
// grouped in thousands with the digits it has.
func reportNumber(value float64, code string) string {
	if text, ok := codeNumber(value, code); ok {
		return text
	}
	magnitude := math.Abs(value)
	if magnitude >= 1e15 || (magnitude != 0 && magnitude < 1e-9) {
		return strconv.FormatFloat(value, 'g', 15, 64)
	}
	text := strconv.FormatFloat(magnitude, 'f', -1, 64)
	_, fraction, _ := strings.Cut(text, ".")
	return signedText(groupedDecimal(magnitude, len(fraction)), value, false)
}

// writeScheduledReport is writeScheduledExport for a report sheet.
func (app application) writeScheduledReport(schedule exportSchedule, started time.Time, runNow bool) scheduleRun {
	format := exportFormats[schedule.Request.Format]
	report, err := app.ruleReport(schedule.Request.Report)
	if err != nil {
		return scheduleRun{Outcome: "Failed: " + err.Error()}
	}
	schedule.Request.Report = report
	plan, err := planReport(report, false)
	if err != nil {
		return scheduleRun{Outcome: "Failed: " + err.Error()}
	}
	ctx := app.runContext()
	provider, err := app.providerFor(ctx)
	if err != nil {
		return scheduleRun{Outcome: "Failed: no connection to Snowflake"}
	}
	totalled, ok := provider.(model.TotalsProvider)
	if !ok {
		return scheduleRun{Outcome: "Failed: this data cannot be totalled on the server"}
	}
	release, ok := app.exports.acquire("schedule:" + schedule.ID)
	if !ok {
		return scheduleRun{Outcome: "Skipped: another export was running"}
	}
	defer release()
	ctx, cancel := context.WithTimeout(ctx, app.exports.timeout)
	defer cancel()
	ticket := app.withRecordContext(ctx, provider, report.ticket(format.Name))
	worked, err := workOutWith(ctx, totalled, plan, app.reportPivotReader(started), app.reportFigureReader(started))
	if err != nil {
		app.logger.Error("scheduled report could not be worked out", "schedule", schedule.ID, "error", err)
		var limit reportLimit
		if errors.As(worked.failed, &limit) {
			return scheduleRun{Outcome: fmt.Sprintf("Failed: cell %s: %s", worked.failedPlace.name(), limit)}
		}
		if problem := warehouseProblem(worked.failed); problem != "" {
			return scheduleRun{Outcome: fmt.Sprintf("Failed: cell %s: %s", worked.failedPlace.name(), problem)}
		}
		return scheduleRun{Outcome: fmt.Sprintf("Failed: cell %s could not be worked out; File › Download support bundle has the details", worked.failedPlace.name())}
	}
	result := showReport(worked)
	if err := os.MkdirAll(app.schedules.folder, 0o700); err != nil {
		app.logger.Error("scheduled export folder", "error", err)
		return scheduleRun{Outcome: "Failed: the export folder could not be made"}
	}
	name := scheduleFileName(schedule.Name, format, started)
	temp, err := os.CreateTemp(app.schedules.folder, ".gridline-*"+format.Extension)
	if err != nil {
		app.logger.Error("scheduled export file", "error", err)
		return scheduleRun{Outcome: "Failed: the file could not be written"}
	}
	keep := false
	defer func() {
		if !keep {
			_ = os.Remove(temp.Name())
		}
	}()
	rows := int64(len(result.cells))
	left, everyone := app.reportLeftOut(ctx, provider, report, worked.left)
	record := app.reportRecord(ctx, provider, schedule, worked, ticket, format, started, runNow, rows, left, everyone)
	if format.Name == "xlsx" {
		err = writeReportXLSX(temp, result, record)
	} else {
		err = writeReportCSV(temp, result)
	}
	if closeErr := temp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		app.logger.Error("scheduled report stopped", "schedule", schedule.ID, "error", err)
		return scheduleRun{Outcome: "Failed: the file could not be written", Rows: rows}
	}
	if name, err = placeRunFile(app.schedules.folder, temp.Name(), name); err != nil {
		app.logger.Error("scheduled export rename", "error", err)
		return scheduleRun{Outcome: "Failed: the file could not be named", Rows: rows}
	}
	keep = true
	recordFile := ""
	if format.Name != "xlsx" {
		recordFile = app.writeRunRecord(name, record)
	}
	run := scheduleRun{Outcome: "Written", File: name, RecordFile: recordFile, Rows: rows, QueryID: strings.Join(worked.queryIDs, ", "), Columns: sentColumns(ticket), Report: result}
	result.hidden = worked.hidden
	for _, place := range plan.order {
		if why := worked.whys[place]; why != "" {
			result.whys = append(result.whys, place.name()+": "+why)
		}
	}
	result.cut = plan.cutNote()
	result.cutLists = worked.listNote()
	result.approximate = worked.approximate
	if len(left)+len(everyone) > 0 {
		restricted := sheetRestricted{Left: left}
		for _, each := range everyone {
			restricted.Everyone = append(restricted.Everyone, each[0])
		}
		run.Restricted = []sheetRestricted{restricted}
	}
	return run
}

// reportLeftOut names the restricted columns that left figures out, as the
// grid names them: those restricted in the workbook, and apart from them those
// restricted for everyone, each with its rule.
func (app application) reportLeftOut(ctx context.Context, provider any, report *sheetReport, keys []string) (own []string, everyone [][2]string) {
	if len(keys) == 0 {
		return nil, nil
	}
	rules := map[string]string{}
	for _, source := range report.sources() {
		maps.Copy(rules, app.forEveryone(source))
	}
	labels := map[string]string{}
	for _, source := range report.sources() {
		for key, label := range app.sourceLabels(ctx, provider, source) {
			labels[key] = label
		}
	}
	if app.rules != nil {
		for _, source := range report.sources() {
			withheld, _ := app.rules.Withheld(source)
			for _, column := range withheld {
				labels[column.Key] = firstNonEmpty(column.Label, column.Key)
			}
		}
	}
	for _, table := range report.Tables {
		for _, column := range table.CalculatedColumns {
			labels[column.Key] = column.Name
		}
	}
	for _, pivot := range report.Pivots {
		for _, column := range pivot.Spec.CalculatedColumns {
			labels[column.Key] = column.Name
		}
	}
	for _, key := range keys {
		name := firstNonEmpty(labels[key], key)
		if rules[key] != "" {
			everyone = append(everyone, [2]string{name, rules[key]})
		} else {
			own = appendNew(own, []string{name})
		}
	}
	return own, everyone
}

// reportRecord is where the figures came from. A formula whose figure was left
// out is not repeated: its conditions could name a restricted value.
func (app application) reportRecord(ctx context.Context, provider any, schedule exportSchedule, run *reportRun, ticket model.ExportTicket, format exportFormat, started time.Time, runNow bool, rows int64, left []string, everyone [][2]string) [][2]string {
	lines := exportHeaderLines(app.scheduleRunner(schedule, runNow), app.versionText(), format, started)
	if identity := ticket.Identity; identity != nil {
		if identity.User != "" {
			lines = append(lines, [2]string{"Warehouse user", identity.User})
		}
		if identity.Role != "" {
			lines = append(lines, [2]string{"Warehouse role", identity.Role})
		}
	}
	lines = append(lines, [2]string{"Kind", "Report sheet, worked out on the server at this run"}, [2]string{"Table read as of", "the time of export (not pinned)"})
	for _, table := range run.plan.report.Tables {
		lines = append(lines, [2]string{"Source", table.Source + " (worksheet " + table.Sheet + ", every row)"})
	}
	for _, pivot := range run.plan.report.Pivots {
		lines = append(lines, [2]string{"Source", pivot.Spec.Source + " (pivot sheet " + pivot.Sheet + ", with its own filters)"})
	}
	listed, more := 0, 0
	for _, place := range run.plan.order {
		cell := run.plan.cells[place]
		if cell.Formula == "" {
			continue
		}
		if _, withheld := run.values[place].(reportRestricted); withheld {
			continue
		}
		if listed >= maximumFormulaLines {
			more++
			continue
		}
		listed++
		lines = append(lines, [2]string{"Formula " + place.name(), cell.Formula})
	}
	if more > 0 {
		lines = append(lines, [2]string{"Formulas not listed", strconv.Itoa(more)})
	}
	if len(left) > 0 {
		lines = append(lines, [2]string{"Restricted columns left out", strings.Join(left, ", ")})
	}
	for _, each := range everyone {
		lines = append(lines, [2]string{"Restricted for everyone, left out", each[0] + ", " + each[1]})
	}
	if len(run.hidden) > 0 {
		lines = append(lines, [2]string{"Hidden for small groups", "figures of " + strings.Join(run.hidden, ", ") + " that no pivot hiding its small groups shows"})
	}
	whys := 0
	for _, place := range run.plan.order {
		if why := run.whys[place]; why != "" && whys < maximumFormulaLines {
			whys++
			lines = append(lines, [2]string{"Hidden " + place.name(), why})
		}
	}
	if cut := run.plan.cutNote(); cut != "" {
		lines = append(lines, [2]string{"Not a total of all rows", cut})
	}
	if cut := run.listNote(); cut != "" {
		lines = append(lines, [2]string{"Lists cut short", cut})
	}
	if run.approximate {
		lines = append(lines, [2]string{"Estimates", "medians and percentiles are Snowflake's estimates over all the rows"})
	}
	lines = append(lines, [2]string{"Rows written", strconv.FormatInt(rows, 10)})
	if len(run.queryIDs) > 0 {
		lines = append(lines, [2]string{"Warehouse query ID", strings.Join(run.queryIDs, ", ")})
	}
	return append(lines, computeLines(ticket.Compute, time.Since(started))...)
}

func writeReportCSV(w io.Writer, result *reportResult) error {
	if _, err := io.WriteString(w, "\xef\xbb\xbf"); err != nil {
		return err
	}
	writer := csv.NewWriter(w)
	writer.UseCRLF = true
	for _, row := range result.cells {
		record := make([]string, len(row))
		for index, cell := range row {
			// A number is written as one, not as it is shown, as other files are.
			if number, ok := cell.number(); ok {
				record[index] = numberText(number, number, 'f')
			} else {
				record[index] = neutralizeCSV(cell.text, "text")
			}
		}
		if err := writer.Write(record); err != nil {
			return err
		}
	}
	writer.Flush()
	return writer.Error()
}

// writeReportXLSX writes the sheet with every cell where it is, without a row
// of headings, and its record on a Provenance sheet.
func writeReportXLSX(w io.Writer, result *reportResult, record [][2]string) error {
	columns := make([]model.ExportColumn, 0)
	if len(result.cells) > 0 {
		columns = make([]model.ExportColumn, len(result.cells[0]))
	}
	opened, err := newXLSXSinkWithRecord(w, result.name, columns, nil, true)
	if err != nil {
		return err
	}
	sink := opened.(*xlsxSink)
	if err := sink.out.Flush(); err != nil {
		return err
	}
	// The sink began a heading row, which a sheet of cells has none of.
	sink.held.Reset()
	sink.held.WriteString("<sheetData>")
	sink.headerRows = 0
	for _, row := range result.cells {
		sink.out.WriteString("<row>")
		for index, cell := range row {
			style := 0
			if number, ok := cell.number(); ok {
				style = sink.styles.forColumn(model.ExportColumn{Type: "number", Format: cell.code})
				if cell.bold {
					style = sink.styles.bold(style)
				}
				sink.widths.see(index, charactersWide(cell.text))
				sink.out.WriteString("<c" + styleAttribute(style) + "><v>" + numberText(number, number, 'g') + "</v></c>")
				continue
			}
			if cell.text == "" {
				sink.out.WriteString("<c/>")
				continue
			}
			// Text that runs across empty cells, such as a title, does not widen
			// its column as if it had to fit in it.
			if index+1 < len(row) && row[index+1].text != "" {
				sink.widths.see(index, charactersWide(cell.text))
			}
			if cell.bold {
				style = xlsxHeaderStyle
			}
			sink.out.WriteString(`<c t="inlineStr"` + styleAttribute(style) + `><is><t xml:space="preserve">` + xmlText(cell.text) + `</t></is></c>`)
		}
		sink.out.WriteString("</row>")
	}
	sink.rows = int64(len(result.cells))
	sink.setRecord(func(int64) [][2]string { return record })
	return sink.Finish()
}

// cutNote names the cells that total rows pasted from a cut list, or "".
func (plan *sheetPlan) cutNote() string {
	var cells []string
	for _, place := range plan.order {
		if plan.cells[place].CutRows > 0 {
			cells = append(cells, place.name())
		}
	}
	if len(cells) == 0 {
		return ""
	}
	return cellList(cells) + " read cells pasted from a list cut to its first rows"
}

// reportBlock is the message's text of a report, row by row, and the same as a
// table for its page. Empty rows are left out.
func reportBlock(result *reportResult) (string, mailTable) {
	table := mailTable{Title: result.name, Grid: true, Right: map[[2]int]bool{}, Bold: map[[2]int]bool{}}
	columns := 0
	for _, row := range result.cells {
		for index, cell := range row {
			if cell.text != "" {
				columns = max(columns, index+1)
			}
		}
	}
	var lines []string
	for _, row := range result.cells {
		cells := make([]string, columns)
		var written []string
		at := len(table.Rows)
		for index := range columns {
			cell := row[index]
			cells[index] = mailCellText(cell.text)
			if cells[index] == "" {
				continue
			}
			written = append(written, cells[index])
			if _, number := cell.number(); number {
				table.Right[[2]int{at, index}] = true
			}
			if cell.bold {
				table.Bold[[2]int{at, index}] = true
			}
		}
		if len(written) == 0 {
			continue
		}
		if len(table.Rows) >= maximumMailTableRows {
			table.Notes = []string{"and more, in the file"}
			lines = append(lines, "  and more, in the file")
			break
		}
		table.Rows = append(table.Rows, cells)
		lines = append(lines, "  "+strings.Join(written, "   "))
	}
	text := strings.Join(append([]string{result.name}, lines...), "\n")
	table.Text = text
	return text, table
}

// mailCellText is a cell's text as one line of a message; a long comment is
// kept whole, up to a cell's own bound.
func mailCellText(text string) string {
	return model.PlainName(text)
}

// listNote names the lists that show only their first rows.
func (run *reportRun) listNote() string {
	if len(run.cutLists) == 0 {
		return ""
	}
	return "the list at " + cellList(run.cutLists) + " shows only its first rows"
}

// reportFigureReader reads a figure out of a pivot that hides small groups,
// from the warehouse as it is at this run.
func (app application) reportFigureReader(started time.Time) figureReader {
	return func(ctx context.Context, pivots []hidingPivot, query model.QuerySpec, below int, ask figureAsk) (float64, string, error) {
		return app.shownFigure(readingAgain(ctx, started), pivots, query, below, ask)
	}
}

// reportPivotReader reads a report's pivots as a scheduled pivot file does,
// from the warehouse as it is at this run.
func (app application) reportPivotReader(started time.Time) pivotReader {
	return func(ctx context.Context, spec model.PivotSpec, pivot reportPivot) (model.PivotResult, []model.PivotLevelTotals, error) {
		ctx = readingAgain(ctx, started)
		provider, err := app.providerFor(ctx)
		if err != nil {
			return model.PivotResult{}, nil, err
		}
		if pivot.WholePeriods {
			ticket := model.ExportTicket{Pivot: &spec, PivotOptions: model.PivotExportOptions{WholePeriods: true, LatestPeriods: pivot.LatestPeriods}}
			folded, _, err := app.foldWholePeriods(ctx, provider, ticket, false)
			if err != nil {
				return model.PivotResult{}, nil, err
			}
			spec = *folded.Pivot
		}
		if err := model.ValidatePivotSpec(&spec); err != nil {
			return model.PivotResult{}, nil, err
		}
		result, err := app.pivot(ctx, spec)
		if err != nil {
			return model.PivotResult{}, nil, err
		}
		levels, err := app.pivotLevelTotals(ctx, spec)
		return result, levels, err
	}
}
