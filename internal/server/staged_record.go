package server

import (
	"fmt"
	"net/http"
	"path"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// A large export is written by Snowflake, so its file cannot carry a record inside it.
// Its record is a plain note made from the job, with the same items a direct export
// records, plus what only a finished job knows: how many rows were written, whether the
// result was complete, the warehouse query ID and the files.

// stagedRecordLines lists the record of a finished job.
func stagedRecordLines(job model.StagedExport, person, version string) [][2]string {
	format := exportFormats[job.Format]
	if format.Name == "" {
		format = exportFormat{Name: job.Format}
	}
	ticket := model.ExportTicket{Connection: job.Connection, AsOf: job.AsOf, Spec: job.Spec, RowLimit: job.RowLimit, RestrictedColumns: job.RestrictedColumns,
		HiddenColumns: job.HiddenColumns, NotesLeftOut: job.NotesLeftOut, TypedLeftOut: job.TypedLeftOut, Labels: job.Labels, SourceTypes: job.SourceTypes}
	lines := exportRecordLines(ticket, person, version, format, job.CreatedAt)
	// The note was made once the job finished; the start time is when the export was asked for.
	lines = append(lines, [2]string{"Prepared in", "Snowflake (a large export), not streamed through Gridline"})
	lines = append(lines, [2]string{"Rows written", fmt.Sprintf("%d", job.Rows)})
	complete := "yes"
	if job.Truncated {
		complete = "no: stopped at the row limit"
	}
	lines = append(lines, [2]string{allIncludedItem, complete})
	// A finished job has no running statement; ResultID is the query that produced the rows.
	if job.ResultID != "" {
		lines = append(lines, [2]string{"Warehouse query ID", job.ResultID})
	}
	if len(job.Files) > 1 {
		lines = append(lines, [2]string{"Files", fmt.Sprintf("%d parts, each a range of the ordered rows, to be read in this order", len(job.Files))})
	}
	for index, file := range job.Files {
		lines = append(lines, [2]string{fmt.Sprintf("File %d", index+1), fmt.Sprintf("%s (%d bytes)", file.Name, file.Size)})
	}
	return lines
}

// recordNote writes the lines as the plain note the browser saves for a direct export.
func recordNote(fileName string, lines [][2]string) string {
	width := 0
	for _, line := range lines {
		if len(line[0]) > width {
			width = len(line[0])
		}
	}
	var note strings.Builder
	note.WriteString("Record of " + fileName + "\r\n\r\n")
	for _, line := range lines {
		note.WriteString(line[0] + strings.Repeat(" ", width-len(line[0])) + "  " + line[1] + "\r\n")
	}
	return note.String()
}

// recordFileName names the note after the export: report.csv gives report-record.txt.
func recordFileName(fileName string) string {
	base := strings.TrimSuffix(fileName, path.Ext(fileName))
	if base == "" {
		base = "export"
	}
	return base + "-record.txt"
}

// handleStagedExportRecord returns the record of a finished large export as a text note.
func (app application) handleStagedExportRecord(w http.ResponseWriter, r *http.Request) {
	job, ok := app.ownedStagedExport(w, r)
	if !ok {
		return
	}
	if job.Phase != model.StagedReady {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "the record is available once the export is ready"})
		return
	}
	version := app.versionText()
	note := recordNote(job.FileName, stagedRecordLines(job, principalFrom(r.Context()).ID, version))
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+recordFileName(job.FileName)+`"`)
	w.Header().Set("Cache-Control", "no-store")
	_, _ = w.Write([]byte(note))
}
