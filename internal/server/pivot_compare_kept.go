package server

import (
	"context"
	"fmt"
	"slices"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// A pivot that keeps only some of its rows (a Top N or a value filter) still
// has totals over every row, and so must the values of a table it is compared
// with. That table is read for the kept rows only where the pivot's own cells
// are, and the rows are found as the file is written: a schedule's Top 3 is
// this month's, not the one of the day it was made.

// keepsSomeRows is whether the pivot's rule keeps only some of its rows.
func keepsSomeRows(spec model.PivotSpec) bool {
	rule := spec.RowRule
	return rule != nil && (rule.Limit > 0 || strings.TrimSpace(rule.Operator) != "")
}

// withoutKeptRows is the compared table's request without the lists of rows
// a page sends for its own read: the pivot's own rows under a search or a
// filter the other table lacks, which are this day's (the file finds them
// again, comparedOwnRows), and the kept rows that requests made before v0.114
// carried ("Region is one of Central, West" for that day's Top 2), which
// narrowed its totals too. A filter the pivot has itself stays.
func withoutKeptRows(pivot, compare model.PivotSpec) model.PivotSpec {
	own := append(append([]model.Filter(nil), pivot.Filters...), pivot.PivotFilters...)
	fields := append(append([]string(nil), pivot.Rows...), pivot.Columns...)
	theirs := append(append([]string(nil), compare.Rows...), compare.Columns...)
	ruled := keepsSomeRows(pivot)
	kept := make([]model.Filter, 0, len(compare.Filters))
	for _, filter := range compare.Filters {
		if strings.HasPrefix(filter.Group, model.OwnRowsGroup) {
			continue
		}
		field := ""
		for index, other := range theirs {
			if index < len(fields) && strings.EqualFold(other, filter.Column) {
				field = fields[index]
			}
		}
		asked := field == "" || slices.ContainsFunc(own, func(each model.Filter) bool { return strings.EqualFold(each.Column, field) })
		if ruled && filter.Operator == "in_list" && !asked {
			continue
		}
		kept = append(kept, filter)
	}
	compare.Filters = kept
	return compare
}

// heldLines are lines of a stream read ahead, given before the rest of it.
type heldLines struct {
	model.ExportStream
	lines [][]any
	next  int
}

func (held *heldLines) Next() ([]any, bool, error) {
	if held.next < len(held.lines) {
		held.next++
		return held.lines[held.next-1], true, nil
	}
	return held.ExportStream.Next()
}

// keptRowsFilters reads a ruled pivot's lines ahead, and gives a stream of
// them all with filters that keep the compared table to their rows. A field
// that is grouped, is not text, or has too many values is not listed; the
// lines are matched by their fields either way.
func keptRowsFilters(ctx context.Context, stream model.ExportStream, pivot, compare model.PivotSpec) (model.ExportStream, []model.Filter, error) {
	columns := stream.Columns()
	type list struct {
		index  int
		column string
		seen   map[string]bool
		values []string
	}
	var lists []*list
	for index, field := range pivot.Rows {
		if index >= len(compare.Rows) || index >= len(columns) || strings.Contains(field, "@") || strings.Contains(compare.Rows[index], "@") {
			continue
		}
		if kind := columns[index].Type; kind != "text" && kind != "status" {
			continue
		}
		lists = append(lists, &list{index: index, column: compare.Rows[index], seen: map[string]bool{}})
	}
	held := &heldLines{ExportStream: stream}
	for len(lists) > 0 {
		if err := ctx.Err(); err != nil {
			return nil, nil, err
		}
		row, ok, err := stream.Next()
		if err != nil {
			return nil, nil, err
		}
		if !ok {
			var filters []model.Filter
			for at, each := range lists {
				if len(each.values) > 0 {
					filters = append(filters, model.Filter{Column: each.column, Operator: "in_list", Values: each.values, Group: fmt.Sprintf("kept-rows:%d", at), GroupLogic: "and"})
				}
			}
			return held, filters, nil
		}
		held.lines = append(held.lines, append([]any(nil), row...))
		lists = slices.DeleteFunc(lists, func(each *list) bool {
			text := ""
			switch value := row[each.index].(type) {
			case nil:
			case string:
				text = value
			default:
				return true
			}
			if !each.seen[text] {
				each.seen[text] = true
				each.values = append(each.values, text)
			}
			return len(each.values) > model.MaximumListValues
		})
		if len(held.lines) > maximumLaidOutCells {
			break
		}
	}
	return held, nil, nil
}
