package server

import (
	"fmt"
	"io"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// How a data sheet looks beyond its values: the columns that stay in view, the
// cells of months covered only in part, and the worksheet's conditional
// formatting, written as the sheet's own rules so it follows edits there. The
// same rules colour the rows a scheduled email lists.

// sheetLook is what one data sheet is drawn with.
type sheetLook struct {
	// labels is how many first columns name the rows; they stay in view.
	labels int
	// partial are cells, by row and column, set in italics as the pivot does.
	partial map[[2]int]bool
	rules   []sheetRule
	// partialNotes name those cells' months and the days covered.
	partialNotes []string
	// left names the rules the file does not carry, each with why.
	left []string
}

// cellBlock is a rectangle of cells: 0-based columns, and rows counted from
// the first under the headings. A last row of -1 runs to the sheet's end.
type cellBlock struct{ column, lastColumn, row, lastRow int }

// sheetRule is one rule with the cells it colours. All the cells of a ranking
// rule are ranked together, as on screen.
type sheetRule struct {
	model.ExportRule
	name   string
	column model.ExportColumn
	blocks []cellBlock
}

// maximumRuleBlocks bounds the separate blocks of cells one rule names (a
// pivot of many small groups has one for each group and value column).
const maximumRuleBlocks = 4000

// sheetLookOf is the look of an export's data sheet. A file that is not a
// workbook has none, and says which rules it leaves out; its stream may be nil.
func sheetLookOf(ticket model.ExportTicket, stream model.ExportStream) *sheetLook {
	look := &sheetLook{}
	laid, _ := stream.(*model.SliceExportStream)
	if ticket.Pivot != nil && laid != nil && laid.Labels+len(laid.ValueColumns) > 0 {
		look.labels, look.partial, look.partialNotes = laid.Labels, laid.PartialCells, laid.PartialNotes
	}
	restricted := map[string]bool{}
	for _, key := range ticket.RestrictedColumns {
		restricted[strings.TrimSpace(key)] = true
	}
	var columns []model.ExportColumn
	if stream != nil {
		columns = stream.Columns()
	}
	// On screen a cell takes the first highlight that matches and its column's
	// first scale, bar and icon set.
	first := map[string]bool{}
	for _, rule := range ticket.Rules[:min(len(ticket.Rules), model.MaximumExportRules)] {
		placed, why := placeRule(ticket, laid, columns, rule, restricted)
		if why != "" {
			look.left = append(look.left, why)
			continue
		}
		if slices.Contains([]string{"color_scale", "data_bar", "icon_set"}, rule.Condition) {
			key := rule.Condition + "\x1f" + placed.name
			if first[key] {
				continue
			}
			first[key] = true
		}
		look.rules = append(look.rules, placed)
	}
	return look
}

// placeRule finds the cells a rule colours, or says why the file cannot carry
// it. A rule on a column the file does not have is named by its column alone:
// what it compares with could tell of values kept back.
func placeRule(ticket model.ExportTicket, laid *model.SliceExportStream, columns []model.ExportColumn, rule model.ExportRule, restricted map[string]bool) (sheetRule, string) {
	placed := sheetRule{ExportRule: rule}
	kind := map[bool]string{true: "a formula rule", false: "a rule"}[rule.Condition == "formula"]
	if ticket.Pivot != nil {
		placed.name = model.PlainName(rule.Column)
		if rule.Measure != nil && *rule.Measure < len(ticket.PivotOptions.Values) {
			placed.name = firstNonEmpty(ticket.PivotOptions.Values[*rule.Measure].Name, placed.name)
		}
		placed.name = firstNonEmpty(mailLine(placed.name), "a value")
		if ticket.Format != "xlsx" {
			return placed, kind + " on " + placed.name
		}
		if rule.Measure == nil {
			return placed, kind + " on " + placed.name + ", which the file does not write as it is shown"
		}
		if laid == nil || *rule.Measure >= len(laid.ValueColumns) {
			return placed, kind + " on " + placed.name + ", as this pivot is too large to lay out as it is shown"
		}
		places := laid.ValueColumns[*rule.Measure]
		if len(places) == 0 || len(laid.Leaves) == 0 {
			return placed, kind + " on " + placed.name + ", which has no cells in this file"
		}
		placed.column = columns[places[0]]
		placed.blocks = leafBlocks(laid.Leaves, places)
		if len(placed.blocks) > maximumRuleBlocks {
			return placed, kind + " on " + placed.name + ", as its cells are in too many separate groups"
		}
	} else {
		at := slices.Index(ticket.Spec.Columns, rule.Column)
		placed.name = mailLine(fieldName(ticket.Labels, rule.Column))
		if ticket.Labels[rule.Column] == "" && at < 0 && len(ticket.Labels) > 0 {
			// Not a field of this table: nothing to name it by.
			placed.name = "a column that is not in the file"
		}
		switch {
		case restricted[rule.Column]:
			return placed, kind + " on " + placed.name + ", which is restricted"
		case at < 0:
			return placed, kind + " on " + placed.name + ", which is not in the file"
		case ticket.Format != "xlsx" || len(columns) != len(ticket.Spec.Columns):
			return placed, kind + " on " + placed.name
		}
		placed.column = columns[at]
		placed.blocks = []cellBlock{{at, at, 0, -1}}
	}
	if rule.Condition == "formula" || !rule.Styled() {
		return placed, kind + " on " + placed.name
	}
	if why := placed.unsupported(); why != "" {
		return placed, rule.Text(placed.name) + ", as " + why
	}
	return placed, ""
}

// leafBlocks are the blocks of a pivot's value cells: its innermost rows, by
// their unbroken runs, in the value's columns, side by side ones together.
func leafBlocks(leaves, columns []int) []cellBlock {
	var out []cellBlock
	for from := 0; from < len(leaves); {
		to := from
		for to+1 < len(leaves) && leaves[to+1] == leaves[to]+1 {
			to++
		}
		for left := 0; left < len(columns); {
			right := left
			for right+1 < len(columns) && columns[right+1] == columns[right]+1 {
				right++
			}
			out = append(out, cellBlock{columns[left], columns[right], leaves[from], leaves[to]})
			left = right + 1
		}
		from = to + 1
	}
	return out
}

// compares says how a rule reads its column's cells: "number", "date" or
// "text".
func (rule sheetRule) compares() string {
	switch {
	case numericExportType(rule.column.Type):
		return "number"
	case rule.column.Type == "date":
		return "date"
	}
	return "text"
}

// unsupported says why a workbook has no rule that picks the same cells, or "".
func (rule sheetRule) unsupported() string {
	kind := rule.compares()
	operand := func(text string) bool {
		if kind == "date" {
			_, ok := model.RuleDay(text)
			return ok
		}
		_, ok := model.RuleNumber(text)
		return ok
	}
	switch rule.Condition {
	case "blank", "not_blank":
		return ""
	case "data_bar", "icon_set":
		if kind != "number" {
			return "its column does not hold numbers"
		}
	case "color_scale", "top", "bottom":
		if kind == "text" {
			return "its column holds text"
		}
	case "text_contains":
		if kind != "text" {
			return "its column holds numbers or dates, not text"
		}
		if rule.Value == "" {
			return "it has no text to look for"
		}
	case "equal_to", "not_equal_to":
		if rule.Value == "" || (kind != "text" && !operand(rule.Value)) {
			return "what it compares with is not a " + kind
		}
	default:
		if kind == "text" {
			return "its column holds text"
		}
		if !operand(rule.Value) || (rule.Condition == "between" && !operand(rule.ValueTo)) {
			return "what it compares with is not a " + kind
		}
	}
	return ""
}

// lines are what the file's record says of the rules: those it carries, and
// those it leaves out.
func (look *sheetLook) lines(format string) [][2]string {
	var out [][2]string
	if len(look.rules) > 0 {
		names := make([]string, len(look.rules))
		for at, rule := range look.rules {
			names[at] = rule.Text(rule.name)
		}
		out = append(out, [2]string{"Conditional formatting", "written as the sheet's own rules: " + strings.Join(names, "; ")})
	}
	if len(look.left) > 0 {
		text := strings.Join(look.left, "; ")
		if format != "xlsx" {
			text += " (a file of this type holds values only)"
		}
		out = append(out, [2]string{"Conditional formatting left out", text})
	}
	if len(look.partial) > 0 {
		out = append(out, [2]string{"Partial months", someOf(look.partialNotes, 12) + "; set in italics on the sheet"})
	}
	return out
}

// ---- In the workbook --------------------------------------------------------

// withLook gives the sheet a format opens its look.
func withLook(format exportFormat, look *sheetLook) exportFormat {
	open := format.Open
	format.Open = func(w io.Writer, columns []model.ExportColumn) (rowSink, error) {
		sink, err := open(w, columns)
		if drawn, ok := sink.(interface{ setLook(*sheetLook) }); ok && err == nil {
			drawn.setLook(look)
		}
		return sink, err
	}
	return format
}

func (sink *xlsxSink) setLook(look *sheetLook) { sink.look = look }

// widestFrozen is how many characters of label columns stay in view: more
// would leave no room to scroll the values beside them.
const widestFrozen = 70

// viewXML is the sheet's view: its headings stay in view, and a pivot's row
// labels too, as many of their columns as leave room for the values.
func (sink *xlsxSink) viewXML() string {
	frozen, wide := 0, 0
	if sink.look != nil && sink.look.labels < len(sink.columns) {
		for frozen < sink.look.labels {
			wide += min(max(sink.widths.widest[frozen]+widthPadding, narrowestColumn), widestColumn)
			if wide > widestFrozen {
				break
			}
			frozen++
		}
	}
	// A report sheet has no headings to keep in view.
	if frozen == 0 && sink.headerRows == 0 {
		return `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`
	}
	across, pane := "", "bottomLeft"
	if frozen > 0 {
		across, pane = fmt.Sprintf(` xSplit="%d"`, frozen), "bottomRight"
	}
	return fmt.Sprintf(`<sheetViews><sheetView workbookViewId="0"><pane%s ySplit="%d" topLeftCell="%s%d" activePane="%s" state="frozen"/></sheetView></sheetViews>`, across, sink.headerRows, xlsxColumnName(frozen), sink.headerRows+1, pane)
}

// rulesXML is the sheet's conditional formatting, and what of it goes at the
// end of the sheet (data bars that show values under zero). The bars and icons
// come first, as they show with a highlight; a highlight that matches stops
// those after it, scales included, as on screen.
func (sink *xlsxSink) rulesXML() (rules, extension string) {
	if sink.look == nil || sink.rows == 0 {
		return "", ""
	}
	var out, bars strings.Builder
	priority := 0
	write := func(rule sheetRule) {
		reference := rule.reference(sink.headerRows, int(sink.rows))
		if reference == "" {
			return
		}
		priority++
		first := fmt.Sprintf("%s%d", xlsxColumnName(rule.blocks[0].column), sink.headerRows+1+rule.blocks[0].row)
		out.WriteString(`<conditionalFormatting sqref="` + reference + `">`)
		attributes := fmt.Sprintf(` priority="%d"`, priority)
		switch rule.Condition {
		case "data_bar":
			id := fmt.Sprintf("{6A1D0000-0000-4000-8000-%06X%06X}", sink.number, priority)
			colour := "FF" + strings.ToUpper(model.RuleBars[rule.Bar])
			fmt.Fprintf(&out, `<cfRule type="dataBar"%s><dataBar><cfvo type="num" val="0"/><cfvo type="max"/><color rgb="%s"/></dataBar><extLst><ext xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" uri="{B025F937-C7B1-47D3-B67F-A62EFF666E3E}"><x14:id>%s</x14:id></ext></extLst></cfRule>`, attributes, colour, id)
			fmt.Fprintf(&bars, `<x14:conditionalFormatting xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:cfRule type="dataBar" id="%s"><x14:dataBar minLength="0" maxLength="100" gradient="0"><x14:cfvo type="autoMin"/><x14:cfvo type="autoMax"/><x14:negativeFillColor rgb="FFE65050"/><x14:axisColor rgb="FF000000"/></x14:dataBar></x14:cfRule><xm:sqref>%s</xm:sqref></x14:conditionalFormatting>`, id, reference)
		case "icon_set":
			set, bands := map[string]string{"arrows": "3Arrows", "shapes": "3Signs", "symbols": "3Symbols2", "circles": "5Quarters"}[rule.Icons], []int{0, 33, 67}
			if rule.Icons == "circles" {
				// Empty, half and full of the five quarters.
				bands = []int{0, 33, 33, 67, 67}
			}
			reverse := ""
			if rule.Reverse {
				reverse = ` reverse="1"`
			}
			fmt.Fprintf(&out, `<cfRule type="iconSet"%s><iconSet iconSet="%s"%s>`, attributes, set, reverse)
			for _, band := range bands {
				fmt.Fprintf(&out, `<cfvo type="percent" val="%d"/>`, band)
			}
			out.WriteString(`</iconSet></cfRule>`)
		case "color_scale":
			stops := model.RuleScales[rule.Scale]
			fmt.Fprintf(&out, `<cfRule type="colorScale"%s><colorScale><cfvo type="min"/>`, attributes)
			if len(stops) > 2 {
				out.WriteString(`<cfvo type="percent" val="50"/>`)
			}
			out.WriteString(`<cfvo type="max"/>`)
			for _, stop := range stops {
				out.WriteString(`<color rgb="FF` + strings.ToUpper(stop) + `"/>`)
			}
			out.WriteString(`</colorScale></cfRule>`)
		case "top", "bottom":
			bottom := ""
			if rule.Condition == "bottom" {
				bottom = ` bottom="1"`
			}
			fmt.Fprintf(&out, `<cfRule type="top10" dxfId="%d"%s stopIfTrue="1"%s rank="%d"/>`, sink.styles.highlight(rule.Style), attributes, bottom, rule.Count)
		default:
			fmt.Fprintf(&out, `<cfRule type="expression" dxfId="%d"%s stopIfTrue="1"><formula>%s</formula></cfRule>`, sink.styles.highlight(rule.Style), attributes, xmlText(rule.formula(first)))
		}
		out.WriteString(`</conditionalFormatting>`)
	}
	order := func(rule sheetRule) int {
		switch rule.Condition {
		case "data_bar", "icon_set":
			return 0
		case "color_scale":
			return 2
		}
		return 1
	}
	for step := range 3 {
		for _, rule := range sink.look.rules {
			if order(rule) == step {
				write(rule)
			}
		}
	}
	if bars.Len() > 0 {
		extension = `<extLst><ext xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main" uri="{78C0D931-6437-407d-A8EE-F0AAD7539E65}"><x14:conditionalFormattings>` + bars.String() + `</x14:conditionalFormattings></ext></extLst>`
	}
	return out.String(), extension
}

// reference is the rule's cells as the sheet names them: "C3:C8 F3:F8".
func (rule sheetRule) reference(headerRows, rows int) string {
	parts := make([]string, 0, len(rule.blocks))
	for _, block := range rule.blocks {
		last := block.lastRow
		if last < 0 {
			last = rows - 1
		}
		if last < block.row {
			continue
		}
		parts = append(parts, fmt.Sprintf("%s%d:%s%d", xlsxColumnName(block.column), headerRows+1+block.row, xlsxColumnName(block.lastColumn), headerRows+1+last))
	}
	return strings.Join(parts, " ")
}

// formula is the condition as the sheet works it out for its first cell. A
// blank cell meets only the blank condition, as on screen.
func (rule sheetRule) formula(cell string) string {
	quoted := func(text string) string { return `"` + strings.ReplaceAll(text, `"`, `""`) + `"` }
	switch rule.Condition {
	case "blank":
		return "LEN(TRIM(" + cell + "))=0"
	case "not_blank":
		return "LEN(TRIM(" + cell + "))>0"
	case "text_contains":
		// A question mark, star or tilde is itself, not a wildcard.
		return "ISNUMBER(SEARCH(" + quoted(strings.NewReplacer("~", "~~", "?", "~?", "*", "~*").Replace(rule.Value)) + "," + cell + "))"
	}
	if rule.compares() == "text" {
		sign := map[bool]string{true: "=", false: "<>"}[rule.Condition == "equal_to"]
		return "AND(LEN(TRIM(" + cell + "))>0,TRIM(" + cell + ")" + sign + quoted(strings.Join(strings.Fields(rule.Value), " ")) + ")"
	}
	value := cell
	if rule.compares() == "date" {
		// The day alone, whatever the time.
		value = "INT(" + cell + ")"
	}
	low, high := rule.operands()
	number := func(value float64) string { return strconv.FormatFloat(value, 'f', -1, 64) }
	test := ""
	switch rule.Condition {
	case "between":
		test = value + ">=" + number(low) + "," + value + "<=" + number(high)
	default:
		test = value + map[string]string{"greater_than": ">", "greater_than_or_equal": ">=", "less_than": "<", "less_than_or_equal": "<=", "equal_to": "=", "not_equal_to": "<>"}[rule.Condition] + number(low)
	}
	// Tested apart: a sheet works out every part of AND, and INT of text fails.
	return "IF(ISNUMBER(" + cell + "),AND(" + test + "),FALSE)"
}

// operands are what a rule on numbers or dates compares with, dates as the
// sheet's day numbers, the lower of two first.
func (rule sheetRule) operands() (low, high float64) {
	read := func(text string) float64 {
		if rule.compares() == "date" {
			day, _ := model.RuleDay(text)
			serial, _, _ := excelDate(day)
			return serial
		}
		number, _ := model.RuleNumber(text)
		return number
	}
	low = read(rule.Value)
	if rule.Condition == "between" {
		high = read(rule.ValueTo)
	}
	if rule.Condition == "between" && high < low {
		low, high = high, low
	}
	return low, high
}

// ---- In the message ---------------------------------------------------------

// colourKept gives the values a message lists the look the rules give their
// cells. Only a laid-out pivot's rows are listed.
func (look *sheetLook) colourKept(laid *model.SliceExportStream) {
	if laid == nil || len(laid.Kept) == 0 {
		return
	}
	type ranged struct {
		rule    sheetRule
		cells   map[[2]int]bool
		numbers []float64
	}
	var rules []ranged
	for _, rule := range look.rules {
		each := ranged{rule: rule, cells: map[[2]int]bool{}}
		for _, block := range rule.blocks {
			for row := block.row; row <= block.lastRow && row < len(laid.Rows); row++ {
				for column := block.column; column <= block.lastColumn; column++ {
					each.cells[[2]int{row, column}] = true
					if number, ok := numericValue(laid.Rows[row][column]); ok && rule.Ranks() {
						each.numbers = append(each.numbers, number)
					}
				}
			}
		}
		slices.Sort(each.numbers)
		rules = append(rules, each)
	}
	for index := range laid.Kept {
		row := &laid.Kept[index]
		for at := range row.Items {
			item := &row.Items[at]
			if item.Hidden != "" {
				continue
			}
			highlighted := false
			var scale string
			for _, each := range rules {
				if !each.cells[[2]int{row.Row, item.At}] {
					continue
				}
				switch each.rule.Condition {
				case "icon_set":
					item.Look.Icon = each.rule.icon(item.Value, each.numbers)
				case "color_scale":
					scale = scaleColour(model.RuleScales[each.rule.Scale], item.Value, each.numbers)
				case "data_bar":
				default:
					if !highlighted && each.rule.matches(item.Value, each.numbers) {
						highlighted = true
						style := model.RuleStyles[each.rule.Style]
						item.Look.Fill, item.Look.Text = style.Fill, style.Text
					}
				}
			}
			if !highlighted {
				item.Look.Fill = scale
			}
		}
	}
}

// matches says whether a highlight rule picks a value; numbers are all its
// cells' values, sorted.
func (rule sheetRule) matches(value float64, numbers []float64) bool {
	switch rule.Condition {
	case "not_blank":
		return true
	case "top":
		return len(numbers) > 0 && value >= numbers[max(0, len(numbers)-rule.Count)]
	case "bottom":
		return len(numbers) > 0 && value <= numbers[min(len(numbers), rule.Count)-1]
	}
	low, high := rule.operands()
	switch rule.Condition {
	case "greater_than":
		return value > low
	case "greater_than_or_equal":
		return value >= low
	case "less_than":
		return value < low
	case "less_than_or_equal":
		return value <= low
	case "equal_to":
		return value == low
	case "not_equal_to":
		return value != low
	case "between":
		return value >= low && value <= high
	}
	return false
}

// icon is the icon of a value by its third of the range, as on screen.
func (rule sheetRule) icon(value float64, numbers []float64) model.RuleIcon {
	icons := model.RuleIcons[rule.Icons]
	if rule.Reverse {
		icons[0], icons[2] = icons[2], icons[0]
	}
	if len(numbers) == 0 {
		return model.RuleIcon{}
	}
	low, high := numbers[0], numbers[len(numbers)-1]
	span := high - low
	slack := span * 1e-9
	switch {
	case span == 0 || value >= low+0.67*span-slack:
		return icons[0]
	case value >= low+0.33*span-slack:
		return icons[1]
	}
	return icons[2]
}

// scaleColour blends a scale's colours at a value's place in the range.
func scaleColour(stops []string, value float64, numbers []float64) string {
	if len(numbers) == 0 || len(stops) < 2 {
		return ""
	}
	low, high := numbers[0], numbers[len(numbers)-1]
	position := 0.5
	if high > low {
		position = min(1, max(0, (value-low)/(high-low)))
	}
	span := position * float64(len(stops)-1)
	at := min(len(stops)-2, int(span))
	from, to := rgbOf(stops[at]), rgbOf(stops[at+1])
	out := ""
	for channel := range from {
		out += fmt.Sprintf("%02x", int(math.Round(from[channel]+(to[channel]-from[channel])*(span-float64(at)))))
	}
	return out
}

func rgbOf(colour string) [3]float64 {
	var out [3]float64
	for channel := range out {
		if len(colour) >= 2*channel+2 {
			value, _ := strconv.ParseUint(colour[2*channel:2*channel+2], 16, 8)
			out[channel] = float64(value)
		}
	}
	return out
}

// contrast is the contrast ratio of two colours (WCAG 2).
func contrast(one, other string) float64 {
	luminance := func(colour string) float64 {
		total := 0.0
		for channel, value := range rgbOf(colour) {
			value /= 255
			if value <= 0.04045 {
				value /= 12.92
			} else {
				value = math.Pow((value+0.055)/1.055, 2.4)
			}
			total += value * [3]float64{0.2126, 0.7152, 0.0722}[channel]
		}
		return total
	}
	light, dark := luminance(one), luminance(other)
	if light < dark {
		light, dark = dark, light
	}
	return (light + 0.05) / (dark + 0.05)
}

// readableText is a text colour that reads on a fill (4.5 to 1): the one
// asked for when it does, else dark or white, whichever reads better.
func readableText(text, fill string) string {
	if fill == "" {
		fill = "ffffff"
	}
	const dark = "1f2a44"
	if text == "" {
		text = dark
	}
	if contrast(text, fill) >= 4.5 {
		return text
	}
	if contrast(dark, fill) >= contrast("ffffff", fill) {
		return dark
	}
	return "ffffff"
}

// legend says under a message's table what its colours are, and what of the
// sheet's formatting only the file shows; "" when there is nothing to say.
func (look *sheetLook) legend(laid *model.SliceExportStream) string {
	if look == nil {
		return ""
	}
	var shown, bars []string
	for _, rule := range look.rules {
		switch rule.Condition {
		case "data_bar":
			bars = append(bars, rule.name)
		case "blank":
			// The message lists no blank values.
		default:
			shown = append(shown, rule.Text(rule.name))
		}
	}
	var parts []string
	if len(shown) > 0 {
		parts = append(parts, "Colors: "+strings.Join(shown, "; "))
	}
	if len(bars) > 0 {
		parts = append(parts, "The data bars on "+joinedNames(bars)+" are in the file only")
	}
	if len(look.left) > 0 {
		parts = append(parts, "Not colored here or in the file: "+strings.Join(look.left, "; "))
	}
	return strings.Join(parts, ". ")
}
