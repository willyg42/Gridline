package server

import (
	"context"
	"fmt"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// An export carries a record of where it came from: the table, the filters, the
// time it reads as of, who ran it and how many rows it holds. Excel files get a
// sheet named Provenance and Parquet files get file metadata. Delimited and JSON
// Lines files stay plain so other tools can read them line by line: a scheduled
// run writes the record as a text file beside the file and emails both, and the
// browser offers it for a download (File > Save export record).

// exportRecord returns the lines of the record, given the number of rows written.
// It is called once, as the file is finished.
type exportRecord func(rows int64) [][2]string

// recordedSink is a sink that can carry an export record.
type recordedSink interface {
	rowSink
	setRecord(record exportRecord)
}

// exportRecordLines describes what an export was asked for, in plain words. It holds no
// credentials and no SQL.
func exportRecordLines(ticket model.ExportTicket, person, version string, format exportFormat, exportedAt time.Time) [][2]string {
	return append(exportHeaderLines(person, version, format, exportedAt), exportSourceLines(ticket)...)
}

// exportHeaderLines are who exported the file, when, and how.
func exportHeaderLines(person, version string, format exportFormat, exportedAt time.Time) [][2]string {
	return [][2]string{
		{"Exported by", person},
		{"Exported at (UTC)", exportedAt.UTC().Format(time.RFC3339)},
		{"Gridline version", firstNonEmpty(version, "unknown")},
		{"File type", format.Name},
	}
}

// exportSourceLines are what one export read: its table, kind, filters,
// sort, columns or pivot, and limits.
func exportSourceLines(ticket model.ExportTicket) [][2]string {
	var lines [][2]string
	restricted := restrictionsOf(ticket)
	if ticket.Connection != "" {
		lines = append(lines, [2]string{"Connection", ticket.Connection})
	}
	if identity := ticket.Identity; identity != nil {
		if identity.User != "" {
			lines = append(lines, [2]string{"Warehouse user", identity.User})
		}
		if identity.Role != "" {
			lines = append(lines, [2]string{"Warehouse role", identity.Role})
		}
	}
	if ticket.AsOf != "" {
		lines = append(lines, [2]string{"Table read as of", ticket.AsOf})
	} else {
		lines = append(lines, [2]string{"Table read as of", "the time of export (not pinned)"})
	}
	if ticket.Pivot != nil {
		pivot := ticket.Pivot
		lines = append(lines, [2]string{"Source", pivot.Source}, [2]string{"Kind", "Pivot table"})
		lines = append(lines, [2]string{"Pivot rows", listOrNone(fieldNames(ticket.Labels, pivot.Rows))}, [2]string{"Pivot columns", listOrNone(fieldNames(ticket.Labels, pivot.Columns))})
		// Every value read, numbered as the Value columns line counts them: this
		// table's, then the compared table's (a target), named for its table.
		measures := make([]string, 0, len(pivot.Measures))
		// plain are the values as read, without their headings, for the lines
		// that name each column by its heading already.
		plain := make([]string, 0, len(pivot.Measures))
		for index, measure := range pivot.Measures {
			text := measureText(measure, ticket.Labels, restricted)
			plain = append(plain, text)
			if index < len(ticket.MeasureNames) && ticket.MeasureNames[index] != "" {
				// Its heading in the pivot; how it is shown (week over week)
				// is told on the Value columns line.
				text += " (headed " + ticket.MeasureNames[index] + ")"
			}
			measures = append(measures, text)
		}
		if compare := ticket.PivotOptions.Compare; compare != nil {
			table := compare.Source[strings.LastIndex(compare.Source, ".")+1:]
			for _, measure := range compare.Measures {
				text := measureText(measure, ticket.CompareLabels, comparedRestrictionsOf(ticket))
				measures = append(measures, text+" from "+table)
				plain = append(plain, text+" from "+table)
			}
		}
		named := append([]string(nil), measures...)
		// Listed in the order the pivot shows them: a target may be first.
		listed := shownOrder(ticket.PivotOptions.Values, len(measures))
		for position, index := range listed {
			measures[position] = named[index]
			if len(listed) > 1 {
				measures[position] = fmt.Sprintf("%d. %s", position+1, named[index])
			}
		}
		lines = append(lines, [2]string{"Pivot values", listOrNone(measures)})
		read := append(append([]string(nil), pivot.Rows...), pivot.Columns...)
		for _, measure := range pivot.Measures {
			read = append(read, measure.Column)
		}
		// A filter's column is read too, though it is not shown.
		for _, filter := range append(append([]model.Filter{}, pivot.Filters...), pivot.PivotFilters...) {
			read = append(read, filter.Column)
		}
		if text := sourceColumnsText(ticket.Labels, ticket.SourceTypes, read); text != "" {
			lines = append(lines, [2]string{"Source columns", text})
		}
		if columns := valueColumnsText(ticket.PivotOptions.Values, plain); columns != "" {
			lines = append(lines, [2]string{"Value columns", columns})
		}
		sorted := sortedByText(ticket.PivotOptions, named, ticket.Labels, pivot.Rows, pivot.Columns, rankedFieldText(ticket))
		if rule := pivot.RowRule; rule != nil && ticket.PivotOptions.Layout.Order == nil && ticket.PivotOptions.Layout.LabelOrder == "" {
			// Asked for no order of its own, it keeps the warehouse's ranking.
			sorted = model.PlainName(valueHeading(ticket, rule.MeasureIndex)) + map[bool]string{true: ", smallest first", false: ", largest first"}[rule.Direction == "asc"]
		}
		lines = append(lines, [2]string{"Sorted by", sorted})
		if laidOutAs(ticket.Format, ticket) {
			if flags := flagsText(ticket.PivotOptions.Values, plain); flags != "" {
				lines = append(lines, [2]string{"Flags", flags})
			}
		}
		lines = append(lines, searchAndFilterLines(ticket.Labels, restricted, pivot.Search, pivot.SearchColumns, append(append([]model.Filter{}, pivot.Filters...), pivot.PivotFilters...))...)
		if text := comparedFiltersText(ticket); text != "" {
			lines = append(lines, [2]string{comparedFiltersItem, text})
		}
		if text := notReachedText(ticket); text != "" {
			lines = append(lines, [2]string{filtersNotReachedItem, text})
		}
		if text := rowsKeptText(ticket, nil); text != "" {
			lines = append(lines, [2]string{rowsKeptItem, text})
		}
		if text := smallGroupsText(ticket, nil); text != "" {
			lines = append(lines, [2]string{smallGroupsItem, text})
		}
		if text := totalsLeftOutText(ticket); text != "" && laidOutAs(ticket.Format, ticket) {
			lines = append(lines, [2]string{"Totals not shown", text})
		}
		if text := parentTotalsAbsentText(ticket); text != "" {
			lines = append(lines, [2]string{"Totals not in the file", text})
		}
		if text := ticket.ComparedLeftOut.Text(); text != "" {
			lines = append(lines, [2]string{"Compared table", text})
		}
		lines = append(lines, calculatedColumnLines(pivotCalculatedColumns(*pivot), restricted)...)
	} else {
		spec := ticket.Spec
		lines = append(lines, [2]string{"Source", spec.Source}, [2]string{"Kind", "Rows"})
		lines = append(lines, searchAndFilterLines(ticket.Labels, restricted, spec.Search, spec.SearchColumns, spec.Filters)...)
		lines = append(lines, [2]string{"Sort", sortText(ticket.Labels, spec)})
		lines = append(lines, [2]string{"Columns", listOrNone(fieldNames(ticket.Labels, spec.Columns))})
		if text := sourceColumnsText(ticket.Labels, ticket.SourceTypes, spec.Columns); text != "" {
			lines = append(lines, [2]string{"Source columns", text})
		}
		lines = append(lines, calculatedColumnLines(viewCalculatedColumns(spec), restricted)...)
	}
	lines = append(lines, [2]string{"Row limit", fmt.Sprintf("%d", ticket.RowLimit)})
	if len(ticket.Edits) > 0 {
		lines = append(lines, [2]string{"Typed cells not in the data", fmt.Sprintf("%d (listed on the Edits sheet when the file type has one)", len(ticket.Edits))})
	}
	lines = append(lines, restrictedLines(ticket)...)
	if names := hiddenLeftOut(ticket); len(names) > 0 {
		lines = append(lines, [2]string{"Hidden columns not in the file", strings.Join(names, ", ") + ": hidden on the sheet"})
	}
	if ticket.NotesLeftOut > 0 {
		lines = append(lines, [2]string{"Cell notes not in the file", fmt.Sprintf("%d, kept in the workbook (Show all notes lists them)", ticket.NotesLeftOut)})
	}
	if ticket.TypedLeftOut > 0 {
		lines = append(lines, [2]string{"Typed values not in the file", fmt.Sprintf("%d, kept in the workbook: the file has the values from Snowflake", ticket.TypedLeftOut)})
	}
	return lines
}

// hiddenLeftOut names the columns hidden on the sheet that a file of rows is
// without. A restricted one is told as restricted (restrictedLines), and a key
// that is no field of the table is not named. Names only, never values.
func hiddenLeftOut(ticket model.ExportTicket) []string {
	if ticket.Pivot != nil {
		return nil
	}
	var names []string
	for _, key := range ticket.HiddenColumns {
		if slices.Contains(ticket.Spec.Columns, key) || slices.Contains(ticket.RestrictedColumns, key) || ticket.ForEveryone[key] != "" {
			continue
		}
		if label := ticket.Labels[key]; label != "" {
			names = append(names, label)
		}
	}
	return names
}

// shownOrder is the order a pivot's `count` values are first shown in, by
// their numbers, with any that no column shows after them.
func shownOrder(columns []model.PivotExportValue, count int) []int {
	order := make([]int, 0, count)
	add := func(index int) {
		if index >= 0 && index < count && !slices.Contains(order, index) {
			order = append(order, index)
		}
	}
	for _, column := range columns {
		add(column.Measure)
	}
	for index := range count {
		add(index)
	}
	return order
}

// dataAgeLines say in a file's record that a pivot's data ends well before it
// was written, so that a forwarded file keeps the warning its email had.
func dataAgeLines(stream model.ExportStream, at time.Time) [][2]string {
	laid, ok := stream.(*model.SliceExportStream)
	if !ok {
		return nil
	}
	return ageLines(laid.DataEnd, at)
}

// ageLines is that line for data that ends on `end`, which may be unknown.
func ageLines(end *model.DataEnd, at time.Time) [][2]string {
	if end == nil {
		return nil
	}
	days := end.Late(at)
	if days <= 0 {
		return nil
	}
	return [][2]string{{"Data age", fmt.Sprintf("%s, %d days before this file was written", dataEndsText(*end), days)}}
}

// rowsDataEnd is where the data of a file of rows ends: the last day of the
// first date column it shows, over the whole table, as the grid says it. A
// pivot works its own out. nil when there is no date or it cannot be read,
// which holds up no file.
func (app application) rowsDataEnd(ctx context.Context, provider any, ticket model.ExportTicket) *model.DataEnd {
	catalog, ok := provider.(model.SourceCatalog)
	if ticket.Pivot != nil || !ok {
		return ticket.DataEnd
	}
	lookup, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	columns, err := catalog.SourceColumns(lookup, ticket.Spec.Source)
	if err != nil {
		return nil
	}
	date := ""
	for _, key := range ticket.Spec.Columns {
		if slices.ContainsFunc(columns, func(column model.Column) bool { return column.Key == key && column.Type == "date" }) {
			date = key
			break
		}
	}
	if date == "" {
		return nil
	}
	spec := model.PivotSpec{Source: ticket.Spec.Source, Rows: []string{date + "@month"}, Measures: []model.AggregateMeasure{{Function: "count"}}, Limit: 1}
	if err := model.ValidatePivotSpec(&spec); err != nil {
		return nil
	}
	periods, err := wholePeriodsOf(lookup, provider, spec, 0)
	if err != nil {
		app.logger.Debug("export record leaves out the data's age", "error", err)
		return nil
	}
	return model.DataEndOf(periods, nil, "", time.Now())
}

// finishRecord adds what is only known when the file is done: its rows, the
// query, and the warehouse with an estimate of the credits since `started`.
func finishRecord(ticket model.ExportTicket, lines [][2]string, stream model.ExportStream, rows int64, compute *model.ExportCompute, started time.Time) [][2]string {
	out := append([][2]string{}, lines...)
	for index := range out {
		if out[index][0] == rowsKeptItem {
			// How many it kept is known now.
			out[index][1] = rowsKeptText(ticket, stream)
		}
		if out[index][0] == comparedFiltersItem && slices.ContainsFunc(lines, func(line [2]string) bool { return line[0] == monthsSharedItem }) {
			out[index][1] += " (read by whole months; see " + monthsSharedItem + ")"
		}
		if out[index][0] == smallGroupsItem {
			out[index][1] = smallGroupsText(ticket, stream)
		}
	}
	written := fmt.Sprintf("%d", rows)
	if laid, ok := stream.(*model.SliceExportStream); ok && laid.DataRows > 0 && rows > laid.DataRows {
		// A pivot's total lines are counted apart, as the app and the email do.
		written = rowsText(laid.DataRows, rows-laid.DataRows, laid.OtherLines)
	}
	if ticket.Pivot == nil {
		out = append(out, ageLines(ticket.DataEnd, started)...)
	} else {
		out = append(out, dataAgeLines(stream, started)...)
	}
	if text := periodGapsOf(stream); text != "" {
		out = append(out, [2]string{periodGapsItem, strings.TrimPrefix(text, "no rows ")})
	}
	if text := leftOutOf(stream); text != "" {
		out = append(out, [2]string{leftOutItem, text})
	}
	out = append(out, [2]string{"Rows written", written})
	if stream != nil {
		out = append(out, [2]string{allIncludedItem, allIncludedText(ticket, out, stream)})
		if id := stream.QueryID(); id != "" {
			out = append(out, [2]string{"Warehouse query ID", id})
		}
	}
	return append(out, computeLines(compute, time.Since(started))...)
}

// computeLines name the warehouse and estimate the credits a run of `took`
// spent on it at its size's rate. The time includes writing the file, so the
// estimate is at most what the warehouse charged for its share.
func computeLines(compute *model.ExportCompute, took time.Duration) [][2]string {
	if compute == nil || compute.Warehouse == "" {
		return nil
	}
	warehouse := compute.Warehouse
	if compute.Size != "" {
		warehouse += " (" + compute.Size + ")"
	}
	lines := [][2]string{{"Warehouse", warehouse}}
	if compute.CreditsPerHour > 0 {
		credits := took.Hours() * compute.CreditsPerHour
		lines = append(lines, [2]string{"Estimated credits", fmt.Sprintf("%s for %s, including writing the file (the size's published rate × the time; not a bill)", creditsAtMost(credits), secondsText(took))})
	}
	return lines
}

// creditsAtMost writes an upper bound on credits in the app's words
// (formatCredits): "less than 0.0001 credits", "at most 0.0042 credits",
// "at most 3.50 credits".
func creditsAtMost(credits float64) string {
	switch {
	case credits < 0.0001:
		return "less than 0.0001 credits"
	case credits < 0.01:
		return fmt.Sprintf("at most %.4f credits", credits)
	case credits < 1:
		return fmt.Sprintf("at most %.3f credits", credits)
	default:
		return fmt.Sprintf("at most %.2f credits", credits)
	}
}

// secondsText is a run's time: "0.4 s", "12.3 s", "2 min 5 s".
func secondsText(took time.Duration) string {
	if took < time.Minute {
		return fmt.Sprintf("%.1f s", took.Seconds())
	}
	return fmt.Sprintf("%d min %d s", int(took.Minutes()), int(took.Seconds())%60)
}

// valueColumnsText says which value columns a pivot export writes, when it
// lists them: "Sales: sum of Net sales; Attainment: sum of Net sales as % of
// sum of Target sales from SALES_TARGETS (a percentage is written as a
// fraction: 0.925 is 92.5%)". `named` are the values read, as the "Pivot
// values" line names them; a value not among them is named by its number.
// shareShowAs names the shares of a total as the pivot's Show as list does.
var shareShowAs = map[string]string{"percentOfGrand": "% of grand total", "percentOfRow": "% of row total", "percentOfColumn": "% of column total", "percentOfParentRow": "% of parent row total", "percentOfParentColumn": "% of parent column total"}

func valueColumnsText(values []model.PivotExportValue, named []string) string {
	if len(values) == 0 {
		return ""
	}
	nameOf := func(index int) string {
		if index >= 0 && index < len(named) && named[index] != "" {
			return named[index]
		}
		return fmt.Sprintf("value %d", index+1)
	}
	parts := make([]string, 0, len(values))
	fraction := false
	for _, value := range values {
		text := nameOf(value.Measure)
		if label, before, ok := previousShowAs(value.Kind); ok {
			// Week over week: the value against itself a row (or column) before.
			text += fmt.Sprintf(" as %s %s", label, before)
			fraction = fraction || strings.HasPrefix(label, "%")
		} else if label, ok := model.ExportedShowAsKinds[value.Kind]; ok {
			text += fmt.Sprintf(" as %s %s", label, nameOf(value.CompareTo))
			fraction = fraction || strings.HasPrefix(label, "%")
		} else if label, ok := shareShowAs[value.Kind]; ok {
			// A share of a total: a reader is told the numbers are row (or
			// column) percentages, not amounts.
			text += " as " + label
			fraction = true
		}
		// Each column is named by its heading; one named as it is read ("Sum of
		// Net sales") is not described twice.
		if value.Name != "" && strings.EqualFold(value.Name, text) {
			text = value.Name + ": as read"
		} else if value.Name != "" {
			text = value.Name + ": " + text
		}
		parts = append(parts, text)
	}
	text := strings.Join(parts, "; ")
	if fraction {
		text += " (a percentage is written as a fraction: 0.925 is 92.5%)"
	}
	if parents := parentsText(values); parents != "" {
		text += ". Of a parent: " + parents
	}
	return text
}

// sortedByText is the order of a pivot file's rows: "Attainment under
// Dec 2025, largest first", or by its row labels. ranked, when only one
// field is in that order, says which.
func sortedByText(options model.PivotExportOptions, named []string, labels map[string]string, rows, columns []string, ranked string) string {
	if order := options.Layout.Order; order != nil && order.Value >= 0 && order.Value < len(options.Values) {
		value := options.Values[order.Value]
		name := value.Name
		if name == "" && value.Measure < len(named) {
			name = named[value.Measure]
		}
		text := firstNonEmpty(name, fmt.Sprintf("value %d", order.Value+1))
		if len(order.Column) > 0 {
			under := make([]string, len(order.Column))
			// A month is named as its heading reads ("Dec 2025"), not as it is held.
			for index, label := range order.Column {
				if index < len(columns) {
					under[index] = periodLabel(label, columns[index])
				} else {
					under[index] = fmt.Sprint(label)
				}
			}
			text += " under " + strings.Join(under, " · ")
		} else {
			text += " in total"
		}
		text += map[bool]string{true: ", smallest first", false: ", largest first"}[order.Written() == "asc"]
		switch {
		case len(rows) < 2:
			// One field is one list already.
			return text
		case options.Layout.Flat && options.Layout.HideSubtotals:
			// Sort as one list: ranked across the groups.
			return text + ", as one list across all groups"
		case ranked != "":
			return text + ", " + ranked
		}
		return text + ", within each group"
	}
	if len(rows) == 0 {
		return "one line, the grand total"
	}
	direction := "A to Z"
	if options.Layout.LabelOrder == "desc" {
		direction = "Z to A"
	}
	return fmt.Sprintf("%s, %s", strings.Join(fieldNames(labels, rows), ", then "), direction)
}

// previousShowAs describes a value shown against itself a row or a column
// before (this week against last): its way of showing ("% difference from")
// and what it is shown against ("the row before").
func previousShowAs(kind string) (label, before string, ok bool) {
	if compared, found := model.PreviousRowKinds[kind]; found {
		return model.ExportedShowAsKinds[compared], "the row before (the period before, whatever the rows' order)", true
	}
	if compared, found := model.PreviousColumnKinds[kind]; found {
		return model.ExportedShowAsKinds[compared], "the column before (the period before, across the columns)", true
	}
	return "", "", false
}

// flagsText says how an Excel file's better/worse columns are marked:
// "Attainment better/worse: better where it is above sum of Target sales by
// more than ±1%, worse where below; blank on plan, ...".
func flagsText(values []model.PivotExportValue, named []string) string {
	parts := []string{}
	for _, value := range values {
		flag := value.Flag
		if flag == nil || value.Kind == "" {
			continue
		}
		name := firstNonEmpty(value.Name, fmt.Sprintf("value %d", value.Measure+1))
		against := fmt.Sprintf("value %d", value.CompareTo+1)
		if _, before, ok := previousShowAs(value.Kind); ok {
			against = before
		} else if value.CompareTo < len(named) {
			against = named[value.CompareTo]
		}
		better, worse := "above", "below"
		if flag.Direction == "lower" {
			better, worse = "below", "above"
		}
		// The band is always named, so a reader can tell why 100.0% has no mark.
		band := " (no on-plan band)"
		if flag.Tolerance > 0 {
			band = fmt.Sprintf(" by more than ±%s%% (the on-plan band)", strconv.FormatFloat(flag.Tolerance, 'f', -1, 64))
		}
		parts = append(parts, fmt.Sprintf("%s"+flagHeading+": better where it is %s %s%s, worse where %s", name, better, against, band, worse))
	}
	if len(parts) == 0 {
		return ""
	}
	return strings.Join(parts, "; ") + "; blank when on plan, when the change rounds to nothing at the decimals shown (100.0%), in a partial period, and on a total that includes one"
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

// fieldName is a field as the grid names it: "Business date (month)" for
// business_date@month. A field whose label is not known keeps its key.
func fieldName(labels map[string]string, key string) string {
	if key == model.UniqueRowsColumn {
		return "Rows"
	}
	column, bucket := model.SplitDimension(key)
	label := labels[column]
	if label == "" {
		return key
	}
	if bucket != "" {
		return model.BucketedColumn(model.Column{Label: label}, key, bucket).Label
	}
	return label
}

func fieldNames(labels map[string]string, keys []string) []string {
	names := make([]string, len(keys))
	for index, key := range keys {
		names[index] = fieldName(labels, key)
	}
	return names
}

// withRecordContext gives a ticket what its record says beyond the request:
// the names of its source's fields (the source's own column labels and its
// calculated columns' names) and the warehouse user and role it runs as. A
// source whose columns cannot be listed keeps its keys in the record; a
// provider that cannot say who it runs as leaves those lines out.
func (app application) withRecordContext(ctx context.Context, provider any, ticket model.ExportTicket) model.ExportTicket {
	// Every file passes here. Rules that cannot be read change nothing now:
	// the providers then refuse to read at all.
	if ruled, err := app.ruleExport(ticket); err == nil {
		ticket = ruled
	}
	if identifier, ok := provider.(model.WarehouseIdentifier); ok {
		lookup, cancel := context.WithTimeout(ctx, 10*time.Second)
		identity, err := identifier.WarehouseIdentity(lookup)
		cancel()
		if err != nil {
			app.logger.Debug("export record leaves out the warehouse user and role", "error", err)
		} else {
			ticket.Identity = &identity
		}
	}
	source, calculated := ticket.Spec.Source, ticket.Spec.CalculatedColumns
	if ticket.Pivot != nil {
		source, calculated = ticket.Pivot.Source, ticket.Pivot.CalculatedColumns
	}
	if describer, ok := provider.(model.SourceInfoProvider); ok {
		lookup, cancel := context.WithTimeout(ctx, 10*time.Second)
		info, err := describer.SourceInfo(lookup, source)
		cancel()
		if err != nil {
			app.logger.Debug("export record leaves out the credit estimate", "error", err)
		} else if info.Warehouse != "" {
			ticket.Compute = &model.ExportCompute{Warehouse: info.Warehouse, Size: info.WarehouseSize, CreditsPerHour: info.CreditsPerHour}
		}
	}
	labels, types := app.recordFields(ctx, provider, source, calculated)
	if compare := ticket.PivotOptions.Compare; ticket.Pivot != nil && compare != nil {
		ticket.CompareLabels = app.sourceLabels(ctx, provider, compare.Source)
	}
	ticket.Labels = labels
	ticket.SourceTypes = types
	return withoutRestrictedValues(ticket)
}

// recordFields are sourceFields as a record names them: calculated columns by
// their names, and columns a table rule withholds by theirs.
func (app application) recordFields(ctx context.Context, provider any, source string, calculated []model.CalculatedColumnSpec) (map[string]string, map[string]string) {
	labels, types := app.sourceFields(ctx, provider, source)
	for _, column := range calculated {
		if column.Name != "" {
			labels[column.Key] = column.Name
		}
	}
	if app.rules != nil {
		withheld, _ := app.rules.Withheld(source)
		for _, column := range withheld {
			if column.Label != "" {
				labels[column.Key] = column.Label
			}
		}
	}
	return labels, types
}

// sourceLabels are a source's field names as the grid shows them, by key;
// empty when the provider cannot list them.
func (app application) sourceLabels(ctx context.Context, provider any, source string) map[string]string {
	labels, _ := app.sourceFields(ctx, provider, source)
	return labels
}

// sourceFields are a source's field names as the grid shows them and its
// columns' types as the warehouse declares them, both by key.
func (app application) sourceFields(ctx context.Context, provider any, source string) (map[string]string, map[string]string) {
	labels, types := map[string]string{}, map[string]string{}
	catalog, ok := provider.(model.SourceCatalog)
	if !ok || source == "" {
		return labels, types
	}
	lookup, cancel := context.WithTimeout(ctx, 10*time.Second)
	columns, err := catalog.SourceColumns(lookup, source)
	cancel()
	if err != nil {
		app.logger.Debug("export record keeps field keys: the source's columns could not be listed", "error", err)
	}
	for _, column := range columns {
		if column.Label != "" {
			labels[column.Key] = column.Label
		}
		if column.SourceType != "" {
			types[column.Key] = column.SourceType
		}
	}
	return labels, types
}

// sourceColumnsText maps each field read straight from the table to the
// column it is there, with its declared type: "Net sales: NET_SALES,
// NUMBER(18,2)". Calculated columns, which have no such column, and fields
// whose type is not known are left out; "" when none is left.
func sourceColumnsText(labels, types map[string]string, keys []string) string {
	seen := map[string]bool{}
	parts := make([]string, 0, len(keys))
	for _, key := range keys {
		column, _ := model.SplitDimension(key)
		if seen[column] || types[column] == "" {
			continue
		}
		seen[column] = true
		parts = append(parts, fmt.Sprintf("%s: %s, %s", fieldName(labels, column), column, types[column]))
	}
	return strings.Join(parts, "; ")
}

func listOrNone(values []string) string {
	if len(values) == 0 {
		return "none"
	}
	return strings.Join(values, ", ")
}

func sortText(labels map[string]string, spec model.QuerySpec) string {
	if spec.Sort == "" {
		return "source order (sorted by the first column for a repeatable file)"
	}
	key := func(column, direction string) string {
		text := fieldName(labels, column) + " " + firstNonEmpty(direction, "asc")
		if order, found := model.FindOrder(spec.SortOrders, column); found && len(order) > 0 {
			text += " (custom order)"
		}
		return text
	}
	parts := []string{key(spec.Sort, spec.Direction)}
	for _, further := range spec.ThenBy {
		parts = append(parts, key(further.Column, further.Direction))
	}
	return strings.Join(parts, ", then ")
}

// operatorNames are the filter conditions as the filter panel names them
// (web/app/filter-model.js), in a sentence's case.
var operatorNames = map[string]string{
	"in_list": "is one of", "not_equals": "does not equal", "not_contains": "does not contain",
	"is_blank": "is blank", "is_not_blank": "is not blank", "greater_than_or_equal": "is greater than or equal to",
	"less_than_or_equal": "is less than or equal to", "greater_than": "is greater than", "less_than": "is less than",
	"on_weekday": "falls on a", "in_month": "falls in",
	"between": "is between", "not_between": "is not between",
}

// operatorWords names a filter's condition: "is one of" for in_list.
func operatorWords(operator string) string {
	if name, ok := operatorNames[operator]; ok {
		return name
	}
	return strings.ReplaceAll(operator, "_", " ")
}

// filterColumns names the columns an export is filtered by, a pivot's own
// filters too, as the grid does.
func filterColumns(ticket model.ExportTicket) []string {
	filters := ticket.Spec.Filters
	if ticket.Pivot != nil {
		filters = append(append([]model.Filter{}, ticket.Pivot.Filters...), ticket.Pivot.PivotFilters...)
	}
	keys := make([]string, 0, len(filters))
	for _, filter := range filters {
		keys = append(keys, filter.Column)
	}
	return appendNew(nil, fieldNames(ticket.Labels, keys))
}

// searchAndFilterLines tell the search and each filter. One that reads a
// restricted column is told without its value, which may be that column's.
func searchAndFilterLines(labels map[string]string, restricted restrictions, search string, searchColumns []string, filters []model.Filter) [][2]string {
	lines := [][2]string{{"Search", firstNonEmpty(search, "none")}}
	if restricted.searchWithheld(search, searchColumns) {
		lines[0][1] = searchNotKept
	}
	if len(filters) == 0 {
		return append(lines, [2]string{"Filters", "none"})
	}
	for index, filter := range filters {
		text := filterText(labels, restricted, filter)
		if filter.Group != "" && strings.EqualFold(filter.GroupLogic, "or") {
			text += " (one of a group of filters joined by OR)"
		}
		lines = append(lines, [2]string{fmt.Sprintf("Filter %d", index+1), text})
	}
	return lines
}

// filterText is one filter in words, without its value when it reads a
// restricted column.
func filterText(labels map[string]string, restricted restrictions, filter model.Filter) string {
	name := fieldName(labels, filter.Column)
	if restricted.withheld(filter.Column) {
		return valueNotKept(name)
	}
	text := name + " " + operatorWords(filter.Operator)
	switch {
	case model.IsRollingDateOperator(filter.Operator):
		text = name + " is " + model.RollingDateText(filter.Operator, filter.Value)
	case len(filter.Values) > 0:
		text += " " + strings.Join(filter.Values, " | ")
	case filter.Value != "":
		text += " " + filter.Value
	}
	if filter.ValueTo != "" {
		text += " and " + filter.ValueTo
	}
	return text
}

// comparedFiltersItem is the record's line for a compared table's filters.
const comparedFiltersItem = "Compared table's filters"

// comparedFiltersText names the filters a compared table is read under, or "".
func comparedFiltersText(ticket model.ExportTicket) string {
	compare := ticket.PivotOptions.Compare
	if compare == nil {
		return ""
	}
	if ticket.Pivot != nil {
		asked := withoutKeptRows(*ticket.Pivot, *compare)
		compare = &asked
	}
	var parts []string
	for _, line := range searchAndFilterLines(ticket.CompareLabels, comparedRestrictionsOf(ticket), "", nil, append(append([]model.Filter{}, compare.Filters...), compare.PivotFilters...)) {
		if strings.HasPrefix(line[0], "Filter ") {
			parts = append(parts, line[1])
		}
	}
	return strings.Join(parts, "; ")
}

// calculatedColumnLines give each calculated column's formula, unless it is
// built from a restricted column: the browser marks those restricted when the
// file was asked for, and one restricted since is found here.
func calculatedColumnLines(columns []model.CalculatedColumnSpec, restricted restrictions) [][2]string {
	lines := make([][2]string, 0, len(columns))
	for _, column := range columns {
		formula := column.Expression
		if column.FormulaLeftOut || restricted.withheld(column.Key) {
			formula = "Formula left out: built from a restricted column"
		}
		lines = append(lines, [2]string{"Calculated column " + column.Name, formula})
	}
	return lines
}

// quotedText is a formula's quoted text, whose brackets name no column.
var quotedText = regexp.MustCompile(`"(?:[^"]|"")*"`)

// pivotCalculatedColumns are the calculated columns a pivot reads: grouped by,
// summarized, filtered or searched, or read by another that is. The others
// the worksheet defines play no part in the file, so its record leaves them out.
func pivotCalculatedColumns(pivot model.PivotSpec) []model.CalculatedColumnSpec {
	if len(pivot.CalculatedColumns) == 0 {
		return nil
	}
	used := map[string]bool{}
	mark := func(key string) {
		if key != "" {
			base, _ := model.SplitDimension(key)
			used[strings.ToLower(base)] = true
		}
	}
	for _, key := range append(append(append([]string{}, pivot.Rows...), pivot.Columns...), pivot.SearchColumns...) {
		mark(key)
	}
	for _, measure := range pivot.Measures {
		mark(measure.Column)
		mark(measure.Denominator)
		mark(measure.TimeColumn)
		if measure.When != nil {
			mark(measure.When.Column)
		}
	}
	for _, filter := range append(append([]model.Filter{}, pivot.Filters...), pivot.PivotFilters...) {
		mark(filter.Column)
	}
	// A search of every column reads every calculated column too.
	if pivot.Search != "" && len(pivot.SearchColumns) == 0 {
		return pivot.CalculatedColumns
	}
	return usedCalculatedColumns(pivot.CalculatedColumns, used)
}

// viewCalculatedColumns are the calculated columns a view's file has, or
// sorts, filters or searches by, or that another of those reads. One taken
// out of the file is not in its record either.
func viewCalculatedColumns(spec model.QuerySpec) []model.CalculatedColumnSpec {
	if len(spec.Columns) == 0 {
		// None listed means every column.
		return spec.CalculatedColumns
	}
	used := map[string]bool{}
	for _, key := range append(append([]string{spec.Sort}, spec.Columns...), spec.SearchColumns...) {
		used[strings.ToLower(key)] = true
	}
	for _, key := range spec.ThenBy {
		used[strings.ToLower(key.Column)] = true
	}
	for _, filter := range spec.Filters {
		used[strings.ToLower(filter.Column)] = true
	}
	return usedCalculatedColumns(spec.CalculatedColumns, used)
}

// usedCalculatedColumns are those of `columns` in `used`, by lower-case key,
// and those their formulas read.
func usedCalculatedColumns(columns []model.CalculatedColumnSpec, used map[string]bool) []model.CalculatedColumnSpec {
	// A used column's formula may read others: follow them until none is added.
	for changed := true; changed; {
		changed = false
		for _, column := range columns {
			if !used[strings.ToLower(column.Key)] {
				continue
			}
			expression := strings.ToLower(quotedText.ReplaceAllString(column.Expression, `""`))
			for _, other := range columns {
				key := strings.ToLower(other.Key)
				if used[key] {
					continue
				}
				if strings.Contains(expression, "["+key+"]") || strings.Contains(expression, "["+strings.ToLower(other.Name)+"]") {
					used[key] = true
					changed = true
				}
			}
		}
	}
	kept := make([]model.CalculatedColumnSpec, 0, len(columns))
	for _, column := range columns {
		if used[strings.ToLower(column.Key)] {
			kept = append(kept, column)
		}
	}
	return kept
}
