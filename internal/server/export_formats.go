package server

import (
	"archive/zip"
	"bufio"
	"bytes"
	"encoding/csv"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"image/color"
	"io"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/apache/arrow-go/v18/parquet"
	"github.com/apache/arrow-go/v18/parquet/compress"
	"github.com/apache/arrow-go/v18/parquet/file"
	"github.com/apache/arrow-go/v18/parquet/schema"

	"github.com/willyg42/gridline/internal/model"
)

// Export file formats. Each writes rows as they arrive; none holds the result.
// Parquet keeps one bounded row group in memory at a time.

// rowSink receives an export's rows and writes one file format.
type rowSink interface {
	WriteRow(row []any) error
	// Flush pushes buffered bytes toward the browser. It may do nothing.
	Flush() error
	// Finish completes the file: footers, directory records, final flush.
	Finish() error
}

type exportFormat struct {
	Name        string
	Extension   string
	ContentType string
	// MaxRows is a limit the format itself imposes; 0 means none.
	MaxRows int64
	Open    func(w io.Writer, columns []model.ExportColumn) (rowSink, error)
}

// leadingZeros finds a text made of digits that starts with 0.
var leadingZeros = regexp.MustCompile(`^\s*-?0[0-9]`)

// fileNumber is a value written as a number in a typed file. A month "03" or a
// store "0042" is a label, and as a number it would lose its zeros.
func fileNumber(value any) (float64, bool) {
	if text, isText := value.(string); isText && leadingZeros.MatchString(text) {
		return 0, false
	}
	return numericValue(value)
}

// numericExportType says whether a column's values are numbers in a typed
// file: plain numbers, money and percentages alike, so a spreadsheet can add
// up an exported revenue column. How they are shown stays in the grid.
func numericExportType(columnType string) bool {
	switch columnType {
	case "number", "currency", "percent":
		return true
	}
	return false
}

// xlsxMaxRows is a worksheet's row limit minus the header row.
const xlsxMaxRows = 1_048_575

var exportFormats = map[string]exportFormat{
	"csv":     {Name: "csv", Extension: ".csv", ContentType: "text/csv; charset=utf-8", Open: func(w io.Writer, c []model.ExportColumn) (rowSink, error) { return newDelimitedSink(w, c, ',') }},
	"tsv":     {Name: "tsv", Extension: ".tsv", ContentType: "text/tab-separated-values; charset=utf-8", Open: func(w io.Writer, c []model.ExportColumn) (rowSink, error) { return newDelimitedSink(w, c, '\t') }},
	"jsonl":   {Name: "jsonl", Extension: ".jsonl", ContentType: "application/x-ndjson; charset=utf-8", Open: newJSONLinesSink},
	"parquet": {Name: "parquet", Extension: ".parquet", ContentType: "application/vnd.apache.parquet", Open: newParquetSink},
	"xlsx":    {Name: "xlsx", Extension: ".xlsx", ContentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", MaxRows: xlsxMaxRows, Open: newXLSXSink},
}

// numericValue returns a finite number for a value a number column holds.
func numericValue(value any) (float64, bool) {
	switch typed := value.(type) {
	case int:
		return float64(typed), true
	case int64:
		return float64(typed), true
	case float32:
		return float64(typed), !math.IsNaN(float64(typed)) && !math.IsInf(float64(typed), 0)
	case float64:
		return typed, !math.IsNaN(typed) && !math.IsInf(typed, 0)
	case string:
		parsed, err := strconv.ParseFloat(strings.TrimSpace(typed), 64)
		return parsed, err == nil && !math.IsNaN(parsed) && !math.IsInf(parsed, 0) && strings.TrimSpace(typed) != ""
	}
	return 0, false
}

// fifteenDigits rounds a computed number (an average, a share) to the 15
// significant digits a spreadsheet keeps, so 0.1 + 0.2 is written 0.3 rather
// than 0.30000000000000004. Whole numbers and the warehouse's own decimal
// text are written exactly as they are.
func fifteenDigits(number float64) float64 {
	rounded, err := strconv.ParseFloat(strconv.FormatFloat(number, 'g', 15, 64), 64)
	if err != nil {
		return number
	}
	return rounded
}

// numberText is a number for a text file: integers exactly, a float to 15
// significant digits.
func numberText(value any, number float64, format byte) string {
	switch typed := value.(type) {
	case int:
		return strconv.Itoa(typed)
	case int64:
		return strconv.FormatInt(typed, 10)
	}
	rounded := fifteenDigits(number)
	// A workbook cell is written as plain decimals where that is short, as a
	// spreadsheet would show it: 521447326478.9, not 5.214473264789e+11.
	if format == 'g' && (rounded == 0 || (math.Abs(rounded) >= 1e-6 && math.Abs(rounded) < 1e15)) {
		format = 'f'
	}
	return strconv.FormatFloat(rounded, format, -1, 64)
}

// ---- CSV and TSV ---------------------------------------------------------

// delimitedSink writes CSV or TSV. A byte-order mark lets spreadsheet programs
// read non-ASCII text; line endings follow RFC 4180. Text that would run as a
// formula is neutralized.
type delimitedSink struct {
	writer  *csv.Writer
	columns []model.ExportColumn
	record  []string
}

func newDelimitedSink(w io.Writer, columns []model.ExportColumn, comma rune) (rowSink, error) {
	if _, err := w.Write([]byte("\xef\xbb\xbf")); err != nil {
		return nil, err
	}
	sink := &delimitedSink{writer: csv.NewWriter(w), columns: columns, record: make([]string, len(columns))}
	sink.writer.Comma = comma
	sink.writer.UseCRLF = true
	header := make([]string, len(columns))
	for index, name := range model.ShownHeaders(columns) {
		header[index] = neutralizeCSV(name, "text")
	}
	return sink, sink.writer.Write(header)
}

func (sink *delimitedSink) WriteRow(row []any) error {
	for index, value := range row {
		// A total (of a laid-out pivot) is the same value, not bold here.
		if total, ok := value.(totalCell); ok {
			value = total.value
		}
		sink.record[index] = neutralizeCSV(csvValue(value), sink.columns[index].Type)
	}
	return sink.writer.Write(sink.record)
}

func (sink *delimitedSink) Flush() error {
	sink.writer.Flush()
	return sink.writer.Error()
}

func (sink *delimitedSink) Finish() error { return sink.Flush() }

// ---- JSON Lines ----------------------------------------------------------

type jsonLinesSink struct {
	out     *bufio.Writer
	keys    [][]byte
	columns []model.ExportColumn
}

func newJSONLinesSink(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
	keys := make([][]byte, len(columns))
	for index, column := range columns {
		encoded, err := json.Marshal(column.Header)
		if err != nil {
			return nil, err
		}
		keys[index] = encoded
	}
	return &jsonLinesSink{out: bufio.NewWriterSize(w, 64*1024), keys: keys, columns: columns}, nil
}

func (sink *jsonLinesSink) WriteRow(row []any) error {
	sink.out.WriteByte('{')
	for index, value := range row {
		if index > 0 {
			sink.out.WriteByte(',')
		}
		sink.out.Write(sink.keys[index])
		sink.out.WriteByte(':')
		encoded := []byte("null")
		if value != nil {
			if numericExportType(sink.columns[index].Type) {
				if number, ok := fileNumber(value); ok {
					// Keep the warehouse's own digits when it sent them as text.
					if text, isText := value.(string); isText {
						encoded = []byte(strings.TrimSpace(text))
					} else {
						encoded = []byte(numberText(value, number, 'f'))
					}
				} else {
					encoded, _ = json.Marshal(csvValue(value))
				}
			} else if typed, ok := value.(bool); ok {
				encoded = []byte(strconv.FormatBool(typed))
			} else {
				encoded, _ = json.Marshal(csvValue(value))
			}
		}
		sink.out.Write(encoded)
	}
	sink.out.WriteString("}\n")
	return nil
}

func (sink *jsonLinesSink) Flush() error { return sink.out.Flush() }

func (sink *jsonLinesSink) Finish() error { return sink.out.Flush() }

// ---- Parquet -------------------------------------------------------------

const parquetRowGroupRows = 20_000

// parquetSink writes number columns as DOUBLE and everything else as UTF-8
// text, buffering one row group of rows at a time.
type parquetSink struct {
	writer    *file.Writer
	columns   []model.ExportColumn
	numeric   []bool
	numbers   [][]float64
	texts     [][]parquet.ByteArray
	defLevels [][]int16
	buffered  int
	rows      int64
	record    exportRecord
}

func (sink *parquetSink) setRecord(record exportRecord) { sink.record = record }

// writeOnly hides a writer's Close: the Parquet writer closes what it
// writes to when it can, and the file belongs to the caller, which closes it
// itself (a scheduled export's temporary file, before naming it).
type writeOnly struct{ io.Writer }

func newParquetSink(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
	fields := make(schema.FieldList, len(columns))
	numeric := make([]bool, len(columns))
	for index, column := range columns {
		name := column.Header
		if name == "" {
			name = fmt.Sprintf("column_%d", index+1)
		}
		var node schema.Node
		var err error
		if numericExportType(column.Type) {
			numeric[index] = true
			node, err = schema.NewPrimitiveNode(name, parquet.Repetitions.Optional, parquet.Types.Double, -1, -1)
		} else {
			node, err = schema.NewPrimitiveNodeLogical(name, parquet.Repetitions.Optional, schema.StringLogicalType{}, parquet.Types.ByteArray, -1, -1)
		}
		if err != nil {
			return nil, fmt.Errorf("column %q cannot be written as Parquet: %w", column.Header, err)
		}
		fields[index] = node
	}
	root, err := schema.NewGroupNode("schema", parquet.Repetitions.Required, fields, -1)
	if err != nil {
		return nil, err
	}
	props := parquet.NewWriterProperties(parquet.WithCompression(compress.Codecs.Snappy), parquet.WithMaxRowGroupLength(parquetRowGroupRows))
	sink := &parquetSink{
		writer: file.NewParquetWriter(writeOnly{w}, root, file.WithWriterProps(props)), columns: columns, numeric: numeric,
		numbers: make([][]float64, len(columns)), texts: make([][]parquet.ByteArray, len(columns)), defLevels: make([][]int16, len(columns)),
	}
	return sink, nil
}

func (sink *parquetSink) WriteRow(row []any) error {
	for index, value := range row {
		var level int16
		if value != nil {
			level = 1
			if sink.numeric[index] {
				if number, ok := numericValue(value); ok {
					sink.numbers[index] = append(sink.numbers[index], number)
				} else {
					level = 0
				}
			} else {
				sink.texts[index] = append(sink.texts[index], parquet.ByteArray(csvValue(value)))
			}
		}
		sink.defLevels[index] = append(sink.defLevels[index], level)
	}
	sink.buffered++
	sink.rows++
	if sink.buffered >= parquetRowGroupRows {
		return sink.writeGroup()
	}
	return nil
}

func (sink *parquetSink) writeGroup() error {
	if sink.buffered == 0 {
		return nil
	}
	group := sink.writer.AppendRowGroup()
	for index := range sink.columns {
		column, err := group.NextColumn()
		if err != nil {
			return err
		}
		if sink.numeric[index] {
			_, err = column.(*file.Float64ColumnChunkWriter).WriteBatch(sink.numbers[index], sink.defLevels[index], nil)
		} else {
			_, err = column.(*file.ByteArrayColumnChunkWriter).WriteBatch(sink.texts[index], sink.defLevels[index], nil)
		}
		if err != nil {
			return err
		}
		if err := column.Close(); err != nil {
			return err
		}
		sink.numbers[index], sink.texts[index], sink.defLevels[index] = sink.numbers[index][:0], sink.texts[index][:0], sink.defLevels[index][:0]
	}
	sink.buffered = 0
	return group.Close()
}

func (sink *parquetSink) Flush() error { return nil }

func (sink *parquetSink) Finish() error {
	if err := sink.writeGroup(); err != nil {
		return err
	}
	if sink.record != nil {
		for _, line := range sink.record(sink.rows) {
			if err := sink.writer.AppendKeyValueMetadata("gridline."+strings.ToLower(strings.ReplaceAll(line[0], " ", "_")), line[1]); err != nil {
				return err
			}
		}
	}
	return sink.writer.Close()
}

// ---- Excel workbook ------------------------------------------------------

// xlsxSink streams a one-sheet workbook. Text goes in as inline strings, which
// a spreadsheet never evaluates as formulas, so no neutralizing is needed.
type xlsxSink struct {
	zip     *zip.Writer
	sheet   io.Writer
	out     *bufio.Writer
	columns []model.ExportColumn
	// edits, when present, are listed on a second sheet written at the end.
	edits []model.ExportEdit
	// record, when present, is written as the last sheet, named Provenance.
	record exportRecord
	rows   int64
	// styles are the workbook's cell styles, written once its sheets are;
	// columnStyles is each column's style for its numbers.
	styles       *xlsxStyleSet
	columnStyles []int
	// merges are the cell ranges merged in the header (a month over its values).
	merges []string
	// number and sheetName are the sheet's place and name in the workbook,
	// headerRows how many header rows it has (1, or 2 for a pivot's months),
	// and types the workbook's content types, which a chart adds to.
	number     int
	sheetName  string
	headerRows int
	types      *xlsxContentTypes
	// chart, when set, is drawn beside the data from chartRows.
	chart     *model.ExportChart
	chartRows xlsxChartRows
	// plan is the chart as worked out from its rows, and chartColours the
	// colours of its series, by their places on screen, or of its slices.
	plan         *mailChartPlan
	chartColours []color.RGBA
	// widths are the columns' widths, measured from the headings and the
	// first rows, which wait in held until the widths are written.
	widths *columnWidths
	held   *bytes.Buffer
	// look is how the sheet is drawn beyond its values, when it is known.
	look *sheetLook
}

// setChart asks the sheet to draw a chart from its rows.
func (sink *xlsxSink) setChart(chart *model.ExportChart) { sink.chart = chart }

func (sink *xlsxSink) setRecord(record exportRecord) { sink.record = record }

const (
	xlsxHeader = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n"
	xlsxTypes  = xlsxHeader + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`
	xlsxRels   = xlsxHeader + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`
	xlsxBook   = xlsxHeader + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Export" sheetId="1" r:id="rId1"/></sheets></workbook>`
	xlsxBookRe = xlsxHeader + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`
)

func newXLSXSink(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
	return newXLSXSinkWithEdits(w, columns, nil)
}

var xlsxEditsHeaders = []string{"Worksheet", "Row", "Column", "Kind", "Typed value or formula"}

// newXLSXSinkWithEdits opens a workbook whose second sheet, "Edits", lists the
// cells typed into the grid. They are not in the warehouse, so the data sheet
// cannot hold them.
func newXLSXSinkWithEdits(w io.Writer, columns []model.ExportColumn, edits []model.ExportEdit) (rowSink, error) {
	return newXLSXSinkWithRecord(w, "", columns, edits, false)
}

// newXLSXSinkWithRecord also reserves a last sheet, "Provenance", filled in by
// setRecord. The data sheet is named `sheet` (the worksheet tab), made safe,
// or Export.
func newXLSXSinkWithRecord(w io.Writer, sheet string, columns []model.ExportColumn, edits []model.ExportEdit, withRecord bool) (rowSink, error) {
	archive := zip.NewWriter(w)
	types, book, bookRels := xlsxTypes, xlsxBook, xlsxBookRe
	book = strings.Replace(book, `<sheet name="Export"`, `<sheet name="`+xmlText(xlsxDataSheetName(sheet, len(edits) > 0))+`"`, 1)
	addSheet := func(name string, number int) {
		types = strings.Replace(types, `<Override PartName="/xl/styles.xml"`, fmt.Sprintf(`<Override PartName="/xl/worksheets/sheet%d.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml"`, number), 1)
		book = strings.Replace(book, `</sheets>`, fmt.Sprintf(`<sheet name="%s" sheetId="%d" r:id="rId%d"/></sheets>`, name, number, number+1), 1)
		bookRels = strings.Replace(bookRels, `</Relationships>`, fmt.Sprintf(`<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet%d.xml"/></Relationships>`, number+1, number), 1)
	}
	next := 2
	if len(edits) > 0 {
		addSheet("Edits", next)
		next++
	}
	if withRecord {
		addSheet("Provenance", next)
	}
	for _, part := range []struct{ name, body string }{
		{"_rels/.rels", xlsxRels}, {"xl/workbook.xml", book},
		{"xl/_rels/workbook.xml.rels", bookRels},
	} {
		entry, err := archive.Create(part.name)
		if err != nil {
			return nil, err
		}
		if _, err := io.WriteString(entry, part.body); err != nil {
			return nil, err
		}
	}
	sink, err := startXLSXSheet(archive, 1, columns, newXLSXStyleSet())
	if err != nil {
		return nil, err
	}
	sink.edits = edits
	sink.sheetName = xlsxDataSheetName(sheet, len(edits) > 0)
	sink.types = &xlsxContentTypes{body: types}
	return sink, nil
}

// startXLSXSheet begins a data sheet: its frozen header row of column names.
// The sink it returns writes rows into it; the caller ends the sheet.
func startXLSXSheet(archive *zip.Writer, number int, columns []model.ExportColumn, styles *xlsxStyleSet) (*xlsxSink, error) {
	sheet, err := archive.Create(fmt.Sprintf("xl/worksheets/sheet%d.xml", number))
	if err != nil {
		return nil, err
	}
	sink := &xlsxSink{zip: archive, number: number, headerRows: 1, sheet: sheet, held: &bytes.Buffer{}, columns: columns, styles: styles, columnStyles: make([]int, len(columns))}
	sink.out = bufio.NewWriterSize(sink.held, 64*1024)
	for index, column := range columns {
		sink.columnStyles[index] = styles.forColumn(column)
	}
	if _, err := io.WriteString(sheet, xlsxHeader+`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`); err != nil {
		return nil, err
	}
	above := false
	for _, column := range columns {
		above = above || column.Above != ""
	}
	if !above {
		sink.out.WriteString("<sheetData><row>")
		headings := make([]string, len(columns))
		for index, column := range columns {
			headings[index] = column.Shown()
			sink.text(headings[index], true)
		}
		sink.widths = newColumnWidths(columns, headings)
		sink.out.WriteString("</row>")
		return sink, nil
	}
	// Two header rows, as a pivot is laid out: each heading above (a month)
	// merged across its values, then the values' own names under it.
	sink.headerRows = 2
	sink.out.WriteString("<sheetData><row>")
	headings := make([]string, len(columns))
	for index, column := range columns {
		headings[index] = strings.TrimPrefix(column.Header, column.Above+" · ")
	}
	sink.widths = newColumnWidths(columns, headings)
	for index := 0; index < len(columns); {
		end := index
		for end+1 < len(columns) && columns[index].Above != "" && columns[end+1].Above == columns[index].Above {
			end++
		}
		sink.text(columns[index].Above, true)
		for blank := index + 1; blank <= end; blank++ {
			sink.out.WriteString(`<c s="1"/>`)
		}
		// A heading above is spread over the columns it is merged across.
		for over := index; over <= end; over++ {
			sink.widths.see(over, charactersWide(columns[index].Above)*11/10/(end-index+1)+1)
		}
		if end > index {
			sink.merges = append(sink.merges, fmt.Sprintf("%s1:%s1", xlsxColumnName(index), xlsxColumnName(end)))
		}
		index = end + 1
	}
	sink.out.WriteString("</row><row>")
	for _, heading := range headings {
		sink.text(heading, true)
	}
	sink.out.WriteString("</row>")
	return sink, nil
}

// xlsxColumnName is a column's letters: 0 is A, 26 is AA.
func xlsxColumnName(index int) string {
	name := ""
	for index++; index > 0; index = (index - 1) / 26 {
		name = string(rune('A'+(index-1)%26)) + name
	}
	return name
}

// endSheet closes a data sheet's rows.
func (sink *xlsxSink) endSheet() error {
	if err := sink.writeHeld(); err != nil {
		return err
	}
	sink.out.WriteString("</sheetData>")
	if len(sink.merges) > 0 {
		sink.out.WriteString(fmt.Sprintf(`<mergeCells count="%d">`, len(sink.merges)))
		for _, ref := range sink.merges {
			sink.out.WriteString(`<mergeCell ref="` + ref + `"/>`)
		}
		sink.out.WriteString("</mergeCells>")
	}
	rules, extension := sink.rulesXML()
	sink.out.WriteString(rules)
	chart := sink.drawsChart()
	if chart {
		sink.out.WriteString(`<drawing xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/>`)
	}
	sink.out.WriteString(extension + "</worksheet>")
	if chart {
		if err := sink.out.Flush(); err != nil {
			return err
		}
		return sink.writeChart()
	}
	return sink.out.Flush()
}

func xmlText(text string) string {
	text = strings.Map(func(r rune) rune {
		if r == utf8.RuneError || (r < 0x20 && r != '\t' && r != '\n' && r != '\r') || r == 0xFFFE || r == 0xFFFF {
			return -1
		}
		return r
	}, text)
	var builder strings.Builder
	_ = xml.EscapeText(&builder, []byte(text))
	return builder.String()
}

func (sink *xlsxSink) text(value string, header bool) {
	style := ""
	if header {
		style = ` s="1"`
	}
	sink.out.WriteString(`<c t="inlineStr"` + style + `><is><t xml:space="preserve">` + xmlText(value) + `</t></is></c>`)
}

func (sink *xlsxSink) WriteRow(row []any) error {
	sink.rows++
	sink.collectChart(row)
	if sink.held != nil {
		sink.widths.measure(row)
	}
	sink.out.WriteString("<row>")
	for index, value := range row {
		// A total (of a laid-out pivot) is the same value in bold.
		total, bold := value.(totalCell)
		if bold {
			value = total.value
		}
		styled := func(style int) string {
			if bold {
				style = sink.styles.bold(style)
			}
			if sink.look != nil && sink.look.partial[[2]int{int(sink.rows - 1), index}] {
				style = sink.styles.italic(style)
			}
			return styleAttribute(style)
		}
		switch {
		case value == nil:
			sink.out.WriteString("<c/>")
		case numericExportType(sink.columns[index].Type):
			if number, ok := fileNumber(value); ok {
				sink.out.WriteString("<c" + styled(sink.columnStyles[index]) + "><v>" + numberText(value, number, 'g') + "</v></c>")
			} else {
				sink.text(csvValue(value), bold)
			}
		case sink.columns[index].Type == "date":
			// A date is a spreadsheet date, so it sorts, groups and adds up as one.
			if serial, withTime, ok := excelDate(value); ok {
				style := sink.columnStyles[index]
				if withTime {
					style = xlsxDateTimeStyle
				} else if style == 0 {
					style = xlsxDateStyle
				}
				sink.out.WriteString("<c" + styled(style) + "><v>" + strconv.FormatFloat(serial, 'f', -1, 64) + "</v></c>")
			} else {
				sink.text(csvValue(value), bold)
			}
		default:
			sink.text(csvValue(value), bold)
		}
	}
	_, err := sink.out.WriteString("</row>")
	if err == nil && (sink.rows >= widthSampleRows || (sink.held != nil && sink.held.Len() >= widthSampleBytes)) {
		err = sink.writeHeld()
	}
	return err
}

func (sink *xlsxSink) Flush() error { return sink.out.Flush() }

func (sink *xlsxSink) Finish() error {
	if err := sink.endSheet(); err != nil {
		return err
	}
	if len(sink.edits) > 0 {
		if err := sink.writeEditsSheet(); err != nil {
			return err
		}
	}
	if sink.record != nil {
		if err := sink.writeRecordSheet(); err != nil {
			return err
		}
	}
	if err := sink.styles.write(sink.zip); err != nil {
		return err
	}
	if err := sink.types.write(sink.zip); err != nil {
		return err
	}
	return sink.zip.Close()
}

// writeEditsSheet adds the second sheet. Every cell is inline text, so typed
// formulas are listed as text and never run.
func (sink *xlsxSink) writeEditsSheet() error {
	entry, err := sink.zip.Create("xl/worksheets/sheet2.xml")
	if err != nil {
		return err
	}
	out := bufio.NewWriter(entry)
	out.WriteString(xlsxHeader + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="24" customWidth="1"/><col min="2" max="2" width="12" customWidth="1"/><col min="3" max="3" width="24" customWidth="1"/><col min="4" max="4" width="12" customWidth="1"/><col min="5" max="5" width="50" customWidth="1"/></cols><sheetData><row>`)
	cell := func(value string, style string) {
		out.WriteString(`<c t="inlineStr"` + style + `><is><t xml:space="preserve">` + xmlText(value) + `</t></is></c>`)
	}
	for _, header := range xlsxEditsHeaders {
		cell(header, ` s="1"`)
	}
	out.WriteString("</row>")
	for _, edit := range sink.edits {
		out.WriteString("<row>")
		for _, value := range []string{edit.Worksheet, edit.Row, edit.Column, edit.Kind, edit.Typed} {
			cell(value, "")
		}
		out.WriteString("</row>")
	}
	out.WriteString("</sheetData></worksheet>")
	return out.Flush()
}

// writeRecordSheet adds the Provenance sheet: two columns, every cell inline text.
func (sink *xlsxSink) writeRecordSheet() error {
	number := 2
	if len(sink.edits) > 0 {
		number = 3
	}
	return writeXLSXRecordSheet(sink.zip, number, sink.record(sink.rows))
}

// writeXLSXRecordSheet writes a Provenance sheet of item and value lines.
func writeXLSXRecordSheet(archive *zip.Writer, number int, lines [][2]string) error {
	entry, err := archive.Create(fmt.Sprintf("xl/worksheets/sheet%d.xml", number))
	if err != nil {
		return err
	}
	out := bufio.NewWriter(entry)
	out.WriteString(xlsxHeader + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="34" customWidth="1"/><col min="2" max="2" width="90" customWidth="1"/></cols><sheetData>`)
	cell := func(value, style string) {
		out.WriteString(`<c t="inlineStr"` + style + `><is><t xml:space="preserve">` + xmlText(value) + `</t></is></c>`)
	}
	out.WriteString("<row>")
	cell("Item", ` s="1"`)
	cell("Value", ` s="1"`)
	out.WriteString("</row>")
	for _, line := range lines {
		out.WriteString("<row>")
		cell(line[0], "")
		cell(line[1], "")
		out.WriteString("</row>")
	}
	out.WriteString("</sheetData></worksheet>")
	return out.Flush()
}

// ---- Excel pack ----------------------------------------------------------

// maximumPackSheets is the most sheets one scheduled pack writes.
const maximumPackSheets = 10

// xlsxPack streams a workbook of several data sheets written one after
// another, such as a Monday pack of a pivot and two views, then a Provenance
// sheet. Each sheet is streamed as a one-sheet export is, so a pack holds no
// more in memory than one sheet's buffer.
type xlsxPack struct {
	zip    *zip.Writer
	sheets int
	next   int
	styles *xlsxStyleSet
	names  []string
	types  *xlsxContentTypes
}

// newXLSXPack starts a workbook with a data sheet for each name, in order,
// and a last sheet named Provenance. Names are made safe by xlsxSheetNames.
func newXLSXPack(w io.Writer, names []string) (*xlsxPack, error) {
	archive := zip.NewWriter(w)
	var types, book, rels strings.Builder
	types.WriteString(xlsxHeader + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`)
	book.WriteString(xlsxHeader + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>`)
	rels.WriteString(xlsxHeader + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`)
	for index, name := range append(xlsxSheetNames(names), "Provenance") {
		number := index + 1
		fmt.Fprintf(&types, `<Override PartName="/xl/worksheets/sheet%d.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`, number)
		fmt.Fprintf(&book, `<sheet name="%s" sheetId="%d" r:id="rId%d"/>`, xmlText(name), number, number)
		fmt.Fprintf(&rels, `<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet%d.xml"/>`, number, number)
	}
	types.WriteString(`<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`)
	book.WriteString(`</sheets></workbook>`)
	fmt.Fprintf(&rels, `<Relationship Id="rId%d" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`, len(names)+2)
	for _, part := range []struct{ name, body string }{
		{"_rels/.rels", xlsxRels}, {"xl/workbook.xml", book.String()},
		{"xl/_rels/workbook.xml.rels", rels.String()},
	} {
		entry, err := archive.Create(part.name)
		if err != nil {
			return nil, err
		}
		if _, err := io.WriteString(entry, part.body); err != nil {
			return nil, err
		}
	}
	return &xlsxPack{zip: archive, sheets: len(names), next: 1, styles: newXLSXStyleSet(), names: xlsxSheetNames(names), types: &xlsxContentTypes{body: types.String()}}, nil
}

// format is the Excel format with Open writing the pack's next data sheet;
// the sheet's Finish ends that sheet only, not the workbook.
func (pack *xlsxPack) format() exportFormat {
	format := exportFormats["xlsx"]
	format.Open = func(_ io.Writer, columns []model.ExportColumn) (rowSink, error) {
		if pack.next > pack.sheets {
			return nil, errors.New("the pack has no more sheets")
		}
		sink, err := startXLSXSheet(pack.zip, pack.next, columns, pack.styles)
		if err != nil {
			return nil, err
		}
		sink.sheetName, sink.types = pack.names[pack.next-1], pack.types
		pack.next++
		return packSheet{sink}, nil
	}
	return format
}

// packSheet is one data sheet of a pack.
type packSheet struct{ *xlsxSink }

func (sheet packSheet) Finish() error { return sheet.endSheet() }

// finish writes the sheets that were not reached as empty ones, so the
// workbook is whole, then the Provenance sheet, and closes the file.
func (pack *xlsxPack) finish(record [][2]string) error {
	for ; pack.next <= pack.sheets; pack.next++ {
		sink, err := startXLSXSheet(pack.zip, pack.next, nil, pack.styles)
		if err != nil {
			return err
		}
		if err := sink.endSheet(); err != nil {
			return err
		}
	}
	if err := writeXLSXRecordSheet(pack.zip, pack.sheets+1, record); err != nil {
		return err
	}
	if err := pack.styles.write(pack.zip); err != nil {
		return err
	}
	if err := pack.types.write(pack.zip); err != nil {
		return err
	}
	return pack.zip.Close()
}

// xlsxSheetNames makes names a spreadsheet accepts as sheet names: none of
// : \ / ? * [ ], at most 31 characters, not blank, not Provenance (the pack's
// own last sheet), and no two the same ignoring case, which gets " (2)". A
// longer one ends at a whole word.
func xlsxSheetNames(names []string) []string {
	out := make([]string, len(names))
	seen := map[string]bool{"provenance": true}
	for index, name := range names {
		clean := strings.Join(strings.Fields(strings.Map(func(r rune) rune {
			if strings.ContainsRune(`:\/?*[]`, r) || unicode.IsControl(r) {
				return ' '
			}
			return r
		}, name)), " ")
		clean = strings.Trim(clean, "'")
		if clean == "" {
			clean = fmt.Sprintf("Sheet %d", index+1)
		}
		base := cutAtWord(clean, 31)
		candidate := base
		for count := 2; seen[strings.ToLower(candidate)]; count++ {
			suffix := fmt.Sprintf(" (%d)", count)
			candidate = truncateRunes(base, 31-utf8.RuneCountInString(suffix)) + suffix
		}
		seen[strings.ToLower(candidate)] = true
		out[index] = candidate
	}
	return out
}

// xlsxDataSheetName is a single export's data sheet name: the tab's, made
// safe, or Export; not Edits when the file has an Edits sheet.
func xlsxDataSheetName(sheet string, edits bool) string {
	if strings.TrimSpace(sheet) == "" {
		return "Export"
	}
	names := []string{sheet}
	if edits {
		names = []string{"Edits", sheet}
	}
	return xlsxSheetNames(names)[len(names)-1]
}

// cutAtWord cuts text to at most limit characters at the end of a word, and
// not at one that joins ("by") or a dash. A text whose first word is most of it
// is cut within that.
func cutAtWord(text string, limit int) string {
	if utf8.RuneCountInString(text) <= limit {
		return text
	}
	cut := truncateRunes(text, limit)
	at := strings.LastIndex(string([]rune(text)[:limit+1]), " ")
	if at < 0 || at > len(cut) {
		return cut
	}
	if utf8.RuneCountInString(cut[:at]) < limit/2 {
		return cut
	}
	words := cut[:at]
	for {
		shorter := strings.TrimRight(words, " ,-–·(")
		for _, joins := range []string{" by", " and", " of"} {
			shorter = strings.TrimSuffix(shorter, joins)
		}
		if shorter == words {
			return words
		}
		words = shorter
	}
}

func truncateRunes(text string, limit int) string {
	if utf8.RuneCountInString(text) <= limit {
		return text
	}
	return strings.TrimSpace(string([]rune(text)[:limit]))
}

// ---- Excel number formats and dates ---------------------------------------

// Cell styles every workbook has: 0 plain, 1 the bold header, 2 a date and
// 3 a date with its time. Number formats used by columns come after.
const (
	xlsxHeaderStyle   = 1
	xlsxDateStyle     = 2
	xlsxDateTimeStyle = 3
)

// Default formats by column type, as the grid shows them: money in dollars
// with cents, and percentages (kept as fractions) to one decimal.
var xlsxTypeFormats = map[string]string{
	"currency": `"$"#,##0.00`,
	"percent":  `0.0%`,
}

// xlsxStyleSet collects the cell styles a workbook's sheets use, each a
// number format and whether it is bold, and writes them as its styles part
// once every sheet is written. The first four are fixed (see above).
type xlsxStyleSet struct {
	codes   []string
	formats map[string]int
	styles  []xlsxCellStyle
	index   map[xlsxCellStyle]int
	// highlights are the conditional formatting styles used, by name.
	highlights []string
}

type xlsxCellStyle struct {
	format int
	bold   bool
	italic bool
}

func newXLSXStyleSet() *xlsxStyleSet {
	set := &xlsxStyleSet{formats: map[string]int{}, index: map[xlsxCellStyle]int{}}
	for _, style := range []xlsxCellStyle{{}, {bold: true}, {format: 14}, {format: 163}} {
		set.style(style)
	}
	return set
}

func (set *xlsxStyleSet) style(style xlsxCellStyle) int {
	if found, ok := set.index[style]; ok {
		return found
	}
	set.styles = append(set.styles, style)
	set.index[style] = len(set.styles) - 1
	return len(set.styles) - 1
}

// forColumn is the style of a column's numbers: its own format, or its
// type's, or plain (0). A date column may have a format of its own (a month
// as "mmm yyyy"); without one it is shown as a date (2).
func (set *xlsxStyleSet) forColumn(column model.ExportColumn) int {
	code := column.Format
	if code == "" {
		code = xlsxTypeFormats[column.Type]
	}
	if code == "" || !(numericExportType(column.Type) || column.Type == "date") {
		return 0
	}
	format, ok := set.formats[code]
	if !ok {
		set.codes = append(set.codes, code)
		format = 163 + len(set.codes)
		set.formats[code] = format
	}
	return set.style(xlsxCellStyle{format: format})
}

// bold is the bold form of a style, for a total.
func (set *xlsxStyleSet) bold(style int) int {
	if style < 0 || style >= len(set.styles) {
		return xlsxHeaderStyle
	}
	return set.style(xlsxCellStyle{format: set.styles[style].format, bold: true})
}

// italic is the italic form of a style, for a value of a partial month.
func (set *xlsxStyleSet) italic(style int) int {
	if style < 0 || style >= len(set.styles) {
		return style
	}
	form := set.styles[style]
	form.italic = true
	return set.style(form)
}

// highlight is the number of a conditional formatting style (light-red).
func (set *xlsxStyleSet) highlight(name string) int {
	if at := slices.Index(set.highlights, name); at >= 0 {
		return at
	}
	set.highlights = append(set.highlights, name)
	return len(set.highlights) - 1
}

func styleAttribute(style int) string {
	if style == 0 {
		return ""
	}
	return ` s="` + strconv.Itoa(style) + `"`
}

// write adds the styles part: a custom number format (ids from 164, as
// spreadsheets number theirs) for each code used, then every cell style.
func (set *xlsxStyleSet) write(archive *zip.Writer) error {
	var out strings.Builder
	out.WriteString(xlsxHeader + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`)
	fmt.Fprintf(&out, `<numFmts count="%d"><numFmt numFmtId="163" formatCode="yyyy-mm-dd hh:mm:ss"/>`, len(set.codes)+1)
	for index, code := range set.codes {
		fmt.Fprintf(&out, `<numFmt numFmtId="%d" formatCode="%s"/>`, 164+index, xmlAttribute(code))
	}
	out.WriteString(`</numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><i/><sz val="11"/><name val="Calibri"/></font><font><b/><i/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`)
	fmt.Fprintf(&out, `<cellXfs count="%d">`, len(set.styles))
	for _, style := range set.styles {
		font, apply := 0, ""
		if style.bold {
			font++
		}
		if style.italic {
			font += 2
		}
		if font > 0 {
			apply = ` applyFont="1"`
		}
		if style.format != 0 {
			apply += ` applyNumberFormat="1"`
		}
		fmt.Fprintf(&out, `<xf numFmtId="%d" fontId="%d" fillId="0" borderId="0" xfId="0"%s/>`, style.format, font, apply)
	}
	out.WriteString(`</cellXfs>`)
	if len(set.highlights) > 0 {
		fmt.Fprintf(&out, `<dxfs count="%d">`, len(set.highlights))
		for _, name := range set.highlights {
			style := model.RuleStyles[name]
			out.WriteString(`<dxf>`)
			if style.Text != "" {
				out.WriteString(`<font><color rgb="FF` + strings.ToUpper(style.Text) + `"/></font>`)
			}
			if style.Fill != "" {
				out.WriteString(`<fill><patternFill><bgColor rgb="FF` + strings.ToUpper(style.Fill) + `"/></patternFill></fill>`)
			}
			out.WriteString(`</dxf>`)
		}
		out.WriteString(`</dxfs>`)
	}
	out.WriteString(`</styleSheet>`)
	entry, err := archive.Create("xl/styles.xml")
	if err != nil {
		return err
	}
	_, err = io.WriteString(entry, out.String())
	return err
}

func xmlAttribute(text string) string {
	var builder strings.Builder
	_ = xml.EscapeText(&builder, []byte(text))
	return builder.String()
}

// excelDate is a date as a spreadsheet's day number (days since 1899-12-30,
// with the time of day as a fraction), and whether it has a time. A date
// written as text, such as "2026-05-01" or "2026-05-01 07:30:00", is read
// as written, with no time zone applied.
func excelDate(value any) (serial float64, withTime bool, ok bool) {
	var moment time.Time
	switch typed := value.(type) {
	case time.Time:
		moment = typed
		withTime = typed.Hour() != 0 || typed.Minute() != 0 || typed.Second() != 0 || typed.Nanosecond() != 0
	case string:
		text := strings.TrimSpace(typed)
		for _, layout := range []string{"2006-01-02", "2006-01-02 15:04:05", "2006-01-02T15:04:05", "2006-01-02T15:04:05Z07:00", "2006-01-02 15:04:05.999999999", "2006-01-02T15:04:05.999999999Z07:00"} {
			if parsed, err := time.Parse(layout, text); err == nil {
				moment = parsed
				withTime = layout != "2006-01-02"
				break
			}
		}
		if moment.IsZero() {
			return 0, false, false
		}
	default:
		return 0, false, false
	}
	if moment.Year() < 1900 || moment.Year() > 9999 {
		return 0, false, false
	}
	wall := time.Date(moment.Year(), moment.Month(), moment.Day(), moment.Hour(), moment.Minute(), moment.Second(), moment.Nanosecond(), time.UTC)
	days := wall.Sub(time.Date(1899, 12, 30, 0, 0, 0, 0, time.UTC)).Hours() / 24
	return days, withTime, true
}

// ---- Money ------------------------------------------------------------------

// moneyPlaces is how many decimals an amount of money is written with at most.
// A sum of billions of amounts, or the difference of two such sums, carries
// float noise in the last digits ("-399297614.599976"); no currency needs more
// than four places, so the noise is dropped and the cents kept.
const moneyPlaces = 4

// withMoneyRounded rounds the computed amounts (floats) of a stream's money
// columns to moneyPlaces. The warehouse's own decimal text is left exact.
func withMoneyRounded(stream model.ExportStream) model.ExportStream {
	var money []int
	for index, column := range stream.Columns() {
		if column.Type == "currency" {
			money = append(money, index)
		}
	}
	if len(money) == 0 {
		return stream
	}
	return &moneyRounded{ExportStream: stream, money: money}
}

type moneyRounded struct {
	model.ExportStream
	money []int
}

func (stream *moneyRounded) Next() ([]any, bool, error) {
	row, ok, err := stream.ExportStream.Next()
	if !ok || err != nil {
		return row, ok, err
	}
	for _, index := range stream.money {
		if index < len(row) {
			if amount, isFloat := row[index].(float64); isFloat {
				row[index] = roundMoney(amount)
			}
		}
	}
	return row, true, nil
}

// roundMoney rounds through decimal text, which stays exact where scaling
// by 10,000 would overflow a float's whole-number precision. A large amount
// keeps only the places a float holds without noise (14 significant digits),
// never fewer than cents: a sum of 521,447,326,478.90 that the float carries
// as ...478.8989 is written 521447326478.9.
func roundMoney(amount float64) float64 {
	if math.IsNaN(amount) || math.IsInf(amount, 0) {
		return amount
	}
	places := moneyPlaces
	if whole := math.Abs(amount); whole >= 1 {
		digits := int(math.Floor(math.Log10(whole))) + 1
		places = max(2, min(moneyPlaces, 14-digits))
	}
	rounded, err := strconv.ParseFloat(strconv.FormatFloat(amount, 'f', places, 64), 64)
	if err != nil {
		return amount
	}
	return rounded
}
