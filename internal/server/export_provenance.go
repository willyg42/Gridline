package server

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// An export carries a record of where it came from: the table, the filters, the
// time it reads as of, who ran it and how many rows it holds. Excel files get a
// sheet named Provenance and Parquet files get file metadata. Delimited and JSON
// Lines files stay plain so other tools can read them; the browser offers a text
// note for those (File > Save export record).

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
		for index, measure := range pivot.Measures {
			text := measure.Function
			if measure.Column != "" {
				text += " of " + fieldName(ticket.Labels, measure.Column)
			}
			if index < len(ticket.MeasureNames) && ticket.MeasureNames[index] != "" {
				text += " (shown as " + ticket.MeasureNames[index] + ")"
			}
			measures = append(measures, text)
		}
		if compare := ticket.PivotOptions.Compare; compare != nil {
			table := compare.Source[strings.LastIndex(compare.Source, ".")+1:]
			for _, measure := range compare.Measures {
				text := measure.Function
				if measure.Column != "" {
					text += " of " + fieldName(ticket.CompareLabels, measure.Column)
				}
				measures = append(measures, text+" from "+table)
			}
		}
		if len(measures) > 1 {
			for index := range measures {
				measures[index] = fmt.Sprintf("%d. %s", index+1, measures[index])
			}
		}
		lines = append(lines, [2]string{"Pivot values", listOrNone(measures)})
		if columns := valueColumnsText(ticket.PivotOptions.Values); columns != "" {
			lines = append(lines, [2]string{"Value columns", columns})
		}
		lines = append(lines, searchAndFilterLines(ticket.Labels, pivot.Search, append(append([]model.Filter{}, pivot.Filters...), pivot.PivotFilters...))...)
		lines = append(lines, calculatedColumnLines(pivot.CalculatedColumns)...)
	} else {
		spec := ticket.Spec
		lines = append(lines, [2]string{"Source", spec.Source}, [2]string{"Kind", "Rows"})
		lines = append(lines, searchAndFilterLines(ticket.Labels, spec.Search, spec.Filters)...)
		lines = append(lines, [2]string{"Sort", sortText(ticket.Labels, spec)})
		lines = append(lines, [2]string{"Columns", listOrNone(fieldNames(ticket.Labels, spec.Columns))})
		lines = append(lines, calculatedColumnLines(spec.CalculatedColumns)...)
	}
	lines = append(lines, [2]string{"Row limit", fmt.Sprintf("%d", ticket.RowLimit)})
	if len(ticket.Edits) > 0 {
		lines = append(lines, [2]string{"Typed cells not in the data", fmt.Sprintf("%d (listed on the Edits sheet when the file type has one)", len(ticket.Edits))})
	}
	return lines
}

// finishRecord adds what is only known when the file is done: its rows, the
// query, and the warehouse with an estimate of the credits since `started`.
func finishRecord(lines [][2]string, stream model.ExportStream, rows int64, compute *model.ExportCompute, started time.Time) [][2]string {
	out := append([][2]string{}, lines...)
	out = append(out, [2]string{"Rows written", fmt.Sprintf("%d", rows)})
	if stream != nil {
		complete := "yes"
		if stream.Truncated() {
			complete = "no: stopped at the row limit"
		}
		out = append(out, [2]string{"All matching rows included", complete})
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
		lines = append(lines, [2]string{"Estimated credits", fmt.Sprintf("at most ≈%s for %s, including writing the file (the size's published rate × the time; not a bill)", creditsText(credits), secondsText(took))})
	}
	return lines
}

// creditsText writes credits as the grid does: "<0.0001", "0.0042", "0.125", "3.50".
func creditsText(credits float64) string {
	switch {
	case credits < 0.0001:
		return "<0.0001"
	case credits < 0.01:
		return fmt.Sprintf("%.4f", credits)
	case credits < 1:
		return fmt.Sprintf("%.3f", credits)
	default:
		return fmt.Sprintf("%.2f", credits)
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
// lists them: "Sales: value 1; Attainment: value 1 as % of value 2 (a
// percentage is written as a fraction: 0.925 is 92.5%)". Values are numbered
// as in the "Pivot values" line.
func valueColumnsText(values []model.PivotExportValue) string {
	if len(values) == 0 {
		return ""
	}
	parts := make([]string, 0, len(values))
	fraction := false
	for _, value := range values {
		text := fmt.Sprintf("value %d", value.Measure+1)
		if label, ok := model.ExportedShowAsKinds[value.Kind]; ok {
			text += fmt.Sprintf(" as %s value %d", label, value.CompareTo+1)
			fraction = fraction || strings.HasPrefix(label, "%")
		}
		if value.Name != "" {
			text = value.Name + ": " + text
		}
		parts = append(parts, text)
	}
	text := strings.Join(parts, "; ")
	if fraction {
		text += " (a percentage is written as a fraction: 0.925 is 92.5%)"
	}
	return text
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
	labels := app.sourceLabels(ctx, provider, source)
	if compare := ticket.PivotOptions.Compare; ticket.Pivot != nil && compare != nil {
		ticket.CompareLabels = app.sourceLabels(ctx, provider, compare.Source)
	}
	for _, column := range calculated {
		if column.Name != "" {
			labels[column.Key] = column.Name
		}
	}
	ticket.Labels = labels
	return ticket
}

// sourceLabels are a source's field names as the grid shows them, by key;
// empty when the provider cannot list them.
func (app application) sourceLabels(ctx context.Context, provider any, source string) map[string]string {
	labels := map[string]string{}
	catalog, ok := provider.(model.SourceCatalog)
	if !ok || source == "" {
		return labels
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
	}
	return labels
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
	parts := []string{fieldName(labels, spec.Sort) + " " + firstNonEmpty(spec.Direction, "asc")}
	for _, key := range spec.ThenBy {
		parts = append(parts, fieldName(labels, key.Column)+" "+firstNonEmpty(key.Direction, "asc"))
	}
	return strings.Join(parts, ", then ")
}

func searchAndFilterLines(labels map[string]string, search string, filters []model.Filter) [][2]string {
	lines := [][2]string{{"Search", firstNonEmpty(search, "none")}}
	if len(filters) == 0 {
		return append(lines, [2]string{"Filters", "none"})
	}
	for index, filter := range filters {
		text := fieldName(labels, filter.Column) + " " + strings.ReplaceAll(filter.Operator, "_", " ")
		switch {
		case len(filter.Values) > 0:
			text += " " + strings.Join(filter.Values, " | ")
		case filter.Value != "":
			text += " " + filter.Value
		}
		if filter.ValueTo != "" {
			text += " and " + filter.ValueTo
		}
		if filter.Group != "" && strings.EqualFold(filter.GroupLogic, "or") {
			text += " (one of a group of filters joined by OR)"
		}
		lines = append(lines, [2]string{fmt.Sprintf("Filter %d", index+1), text})
	}
	return lines
}

func calculatedColumnLines(columns []model.CalculatedColumnSpec) [][2]string {
	lines := make([][2]string, 0, len(columns))
	for _, column := range columns {
		lines = append(lines, [2]string{"Calculated column " + column.Name, column.Expression})
	}
	return lines
}
