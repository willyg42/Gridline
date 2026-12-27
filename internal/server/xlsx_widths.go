package server

import (
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/willyg42/gridline/internal/model"
)

// A sheet's column widths come before its rows in the file, so a sheet holds
// back its first rows, already written as XML, until enough were measured. A
// column left at the default width shows a formatted amount or date that does
// not fit as ########.

const (
	// widthSampleRows and widthSampleBytes bound what a sheet holds back.
	widthSampleRows  = 200
	widthSampleBytes = 1 << 20
	// Widths are in characters. Text past the widest is cut at the cell's
	// edge; a number or date is given the room its format needs.
	narrowestColumn = 9
	widestColumn    = 60
	// widthPadding is the cell's margins and the difference between a digit
	// and a wide letter.
	widthPadding = 2
)

// columnWidths is the widest text seen in each column.
type columnWidths struct {
	columns []model.ExportColumn
	widest  []int
}

func newColumnWidths(columns []model.ExportColumn, headings []string) *columnWidths {
	widths := &columnWidths{columns: columns, widest: make([]int, len(columns))}
	for index := range columns {
		// The heading is bold, a little wider than its letters.
		widths.see(index, charactersWide(headings[index])*11/10)
		if columns[index].Type == "date" {
			widths.see(index, dateCodeWidth(columns[index].Format))
		}
	}
	return widths
}

func (widths *columnWidths) see(index, width int) {
	if index < len(widths.widest) && width > widths.widest[index] {
		widths.widest[index] = width
	}
}

// measure widens the columns to a row's values as their formats show them.
func (widths *columnWidths) measure(row []any) {
	for index, value := range row {
		if index >= len(widths.columns) {
			return
		}
		if total, bold := value.(totalCell); bold {
			value = total.value
		}
		if value == nil {
			continue
		}
		widths.see(index, valueWidth(value, widths.columns[index]))
	}
}

func valueWidth(value any, column model.ExportColumn) int {
	if numericExportType(column.Type) {
		if number, ok := numericValue(value); ok {
			code := column.Format
			if code == "" {
				code = xlsxTypeFormats[column.Type]
			}
			if text, ok := codeNumber(number, code); ok {
				return charactersWide(text)
			}
			return charactersWide(numberText(value, number, 'g'))
		}
	}
	if column.Type == "date" {
		if _, withTime, ok := excelDate(value); ok {
			if withTime {
				return len("yyyy-mm-dd hh:mm:ss")
			}
			return dateCodeWidth(column.Format)
		}
	}
	return charactersWide(csvValue(value))
}

// charactersWide is a text's longest line, in characters.
func charactersWide(text string) int {
	widest := 0
	for _, line := range strings.Split(text, "\n") {
		widest = max(widest, utf8.RuneCountInString(line))
	}
	return widest
}

// dateCodeWidth is the most characters a date format writes: `"Week of "mmm
// d, yyyy` is 20. Without a format a date is ten.
func dateCodeWidth(code string) int {
	widest := len("yyyy-mm-dd")
	for _, section := range splitCodeSections(code) {
		width, quoted, bracketed := 0, false, false
		for _, r := range section {
			switch {
			case r == '"':
				quoted = !quoted
			case !quoted && (r == '[' || r == ']'):
				bracketed = r == '['
			case !bracketed:
				width++
			}
		}
		// d may write two digits, and mmmm or dddd a name such as September.
		width++
		if strings.Contains(section, "mmmm") || strings.Contains(section, "dddd") {
			width += 5
		}
		widest = max(widest, width)
	}
	return widest
}

// xml is the sheet's cols element, or nothing for a sheet with no columns.
func (widths *columnWidths) xml() string {
	if len(widths.widest) == 0 {
		return ""
	}
	var out strings.Builder
	out.WriteString("<cols>")
	for index, widest := range widths.widest {
		width := min(max(widest+widthPadding, narrowestColumn), widestColumn)
		fmt.Fprintf(&out, `<col min="%d" max="%d" width="%d" customWidth="1"/>`, index+1, index+1, width)
	}
	out.WriteString("</cols>")
	return out.String()
}

// measureAhead measures the last rows of a result already in memory: a
// pivot's totals are its widest numbers, and come after the rows held back.
func (sink *xlsxSink) measureAhead(rows [][]any) {
	for _, row := range rows[max(0, len(rows)-widthSampleRows):] {
		sink.widths.measure(row)
	}
}

// writeHeld writes the sheet's view, the column widths and the rows held back, once; later rows
// go straight to the file.
func (sink *xlsxSink) writeHeld() error {
	if sink.held == nil {
		return nil
	}
	if err := sink.out.Flush(); err != nil {
		return err
	}
	held := sink.held
	sink.held = nil
	sink.out.Reset(sink.sheet)
	sink.out.WriteString(sink.viewXML() + sink.widths.xml())
	_, err := held.WriteTo(sink.out)
	return err
}
