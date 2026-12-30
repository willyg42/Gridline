package server

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// A pivot kept to its own rows beside another table (one restaurant's sales
// and its region's targets) has no line for a month with a target and no
// sales. That month is what a reader may look for, so the file's record and
// its email name what was left out, as the line above the pivot does
// (web/app/pivot-left-out.js).

// leftOutItem is the record's line for it.
const leftOutItem = "Left out of the comparison"

// comparedLeftOut finds what a compared table has values for and the pivot no
// line, as the pivot's lines are read.
type comparedLeftOut struct {
	table  string
	fields []string
	labels map[string]string
	// spread shares months out over the pivot's weeks or days (days of each).
	spread, days int
	covers       func(time.Time) bool
	// lines are the compared table's fields that have a value, by their key,
	// and values each field's texts among them, true once the pivot has one.
	lines  map[string][]any
	values []map[string]bool
	// unknown says a line was not read, so nothing is claimed.
	unknown bool
}

// leftOutFinder is a stream that knows, once read, what its compared table has
// and it does not.
type leftOutFinder interface{ comparedLeftOut() string }

func leftOutOf(stream model.ExportStream) string {
	if laid, ok := stream.(*model.SliceExportStream); ok {
		return laid.LeftOutOfCompare
	}
	if finder, ok := stream.(leftOutFinder); ok {
		return finder.comparedLeftOut()
	}
	return ""
}

func (stream calendarNamed) comparedLeftOut() string  { return leftOutOf(stream.ExportStream) }
func (lines *shareLines) comparedLeftOut() string     { return leftOutOf(lines.ExportStream) }
func (stream *otherCounting) comparedLeftOut() string { return stream.leftOut.text() }

// comparedLeftOutOf starts the search for a pivot's own lines, or gives nil
// when its file has a line for everything the compared table has. `read` are
// the cells read for the file, which are all of that table's when nothing kept
// them to the pivot's rows.
func (app application) comparedLeftOutOf(ctx context.Context, provider any, ticket model.ExportTicket, read *comparedCells, kept bool) (*comparedLeftOut, error) {
	pivot, compare := *ticket.Pivot, ticket.PivotOptions.Compare
	if compare == nil || read == nil || ticket.TotalsLevel || ticket.AddUpRows > 0 {
		return nil, nil
	}
	spread := sharesMonths(pivot, *compare)
	ownRows := comparedOwnRows(pivot, *compare)
	if !spread && !ownRows {
		return nil, nil
	}
	if kept {
		var err error
		if read, err = app.readComparedCells(ctx, provider, *compare); err != nil {
			return nil, err
		}
	}
	if read.truncated {
		return nil, nil
	}
	fields := append(append([]string(nil), pivot.Rows...), pivot.Columns...)
	found := &comparedLeftOut{table: compare.Source[strings.LastIndex(compare.Source, ".")+1:], fields: fields, labels: ticket.Labels, spread: -1, lines: map[string][]any{}, values: make([]map[string]bool, len(fields))}
	if spread {
		others := append(append([]string(nil), compare.Rows...), compare.Columns...)
		for index, field := range fields {
			if bucket := fieldBucket(field); (bucket == "week" || bucket == "day") && fieldBucket(others[index]) == "month" {
				found.spread, found.days = index, map[string]int{"week": 7, "day": 1}[bucket]
				break
			}
		}
	}
	if compare.Cover != nil && !compare.Cover.Mixed {
		found.covers = compare.Cover.Covers
	}
	for index := range found.values {
		found.values[index] = map[string]bool{}
	}
	for _, line := range read.lines {
		if !slices.ContainsFunc(line[read.fields:], func(value any) bool { return value != nil }) {
			continue
		}
		key := slices.Clone(line[:read.fields])
		if found.spread >= 0 {
			month := monthText(key[found.spread])
			if compare.Cover != nil && !compare.Cover.Mixed {
				if covered, _ := compare.Cover.Share(month); covered == 0 {
					continue
				}
			}
			key[found.spread] = month
		}
		found.lines[fieldsKey(key)] = key
		for index, value := range key {
			found.values[index][csvValue(value)] = false
		}
	}
	if !keepsSomeRows(pivot) {
		return found, nil
	}
	// Under a Top N the lines written are not all the pivot has.
	pivot.RowRule = nil
	stream, err := app.openPivotExport(ctx, provider, pivot, int64(model.PivotLeafLimit(len(pivot.Measures))))
	if err != nil {
		return nil, err
	}
	defer stream.Close()
	for {
		row, ok, err := stream.Next()
		if err != nil {
			return nil, err
		}
		if !ok {
			break
		}
		found.see(row)
	}
	found.unknown = stream.Truncated()
	return found, nil
}

// see notes a line the pivot has.
func (found *comparedLeftOut) see(row []any) {
	if found == nil || len(row) < len(found.fields) {
		return
	}
	key := slices.Clone(row[:len(found.fields)])
	note := func() {
		delete(found.lines, fieldsKey(key))
		for index, value := range key {
			if _, ok := found.values[index][csvValue(value)]; ok {
				found.values[index][csvValue(value)] = true
			}
		}
	}
	if found.spread < 0 {
		note()
		return
	}
	text := csvValue(row[found.spread])
	start, err := time.Parse("2006-01-02", text[:min(10, len(text))])
	if err != nil {
		return
	}
	last := ""
	for offset := range found.days {
		day := start.AddDate(0, 0, offset)
		if month := day.Format("2006-01"); month != last && (found.covers == nil || found.covers(day)) {
			key[found.spread], last = month, month
			note()
		}
	}
}

// leftOutSeen shows each line of a pivot to the search as it is read.
type leftOutSeen struct {
	model.ExportStream
	found *comparedLeftOut
}

func (seen *leftOutSeen) Next() ([]any, bool, error) {
	row, ok, err := seen.ExportStream.Next()
	if ok && err == nil {
		seen.found.see(row)
	} else if err == nil && seen.Truncated() {
		seen.found.unknown = true
	}
	return row, ok, err
}

// maximumLeftOutNamed is how many of a field's values are named.
const maximumLeftOutNamed = 4

// text is "2 months (Apr 2026 and Sep 2026) have values in SALES_TARGETS and
// no rows here, so they are left out", or "" with nothing left out. What is
// missing whole is named by its field; the rest are combinations.
func (found *comparedLeftOut) text() string {
	if found == nil || found.unknown || len(found.lines) == 0 {
		return ""
	}
	var parts []string
	total := 0
	for index, field := range found.fields {
		var missing []string
		for value, has := range found.values[index] {
			if !has {
				missing = append(missing, value)
			}
		}
		if len(missing) == 0 {
			continue
		}
		slices.Sort(missing)
		column, bucket := model.SplitDimension(field)
		if index == found.spread {
			bucket = "month"
		}
		names := make([]string, 0, len(missing))
		for _, value := range missing {
			if index == found.spread {
				value += "-01"
			}
			if value == "" {
				value = "(blank)"
			} else if bucket != "" {
				value = periodLabel(value, column+"@"+bucket)
			}
			names = append(names, model.PlainName(value))
		}
		total += len(missing)
		text := fmt.Sprintf("%s %s", groupDigits(int64(len(missing))), leftOutNoun(bucket, model.PlainName(fieldName(found.labels, column)), len(missing)))
		if len(names) <= maximumLeftOutNamed {
			text += " (" + andList(names) + ")"
		}
		parts = append(parts, text)
	}
	combinations := 0
	for _, line := range found.lines {
		whole := false
		for index, value := range line {
			whole = whole || !found.values[index][csvValue(value)]
		}
		if !whole {
			combinations++
		}
	}
	if combinations > 0 {
		names := make([]string, 0, len(found.fields))
		for _, field := range found.fields {
			column, _ := model.SplitDimension(field)
			names = append(names, model.PlainName(fieldName(found.labels, column)))
		}
		total += combinations
		text := groupDigits(int64(combinations)) + " combination"
		if combinations > 1 {
			text += "s"
		}
		parts = append(parts, text+" of "+andList(names))
	}
	if total == 1 {
		return andList(parts) + " has values in " + found.table + " and no rows here, so it is left out"
	}
	return andList(parts) + " have values in " + found.table + " and no rows here, so they are left out"
}

// leftOutNoun is what the values of a field are called: "months", or "values
// of Region".
func leftOutNoun(bucket, label string, count int) string {
	plural := ""
	if count > 1 {
		plural = "s"
	}
	if kind, _, ok := model.FiscalBucket(bucket); ok {
		return "fiscal " + map[byte]string{'y': "year", 'q': "quarter", 'p': "period"}[kind] + plural
	}
	switch bucket {
	case "month", "quarter", "year", "week", "day":
		return bucket + plural
	}
	return "value" + plural + " of " + label
}
