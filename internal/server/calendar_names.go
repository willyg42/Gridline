package server

import "github.com/willyg42/gridline/internal/model"

// calendarNamed is a pivot written one line per cell with its days of the week
// and months of the year by name (Monday), and its bands of a number by theirs
// ($15,000 to under $20,000), as a laid-out pivot has them.
type calendarNamed struct {
	model.ExportStream
	// fields are the calendar and band fields among the leading label columns.
	fields map[int]string
}

// withCalendarNames names the calendar labels of a stream whose first columns
// are the given fields' labels.
func withCalendarNames(stream model.ExportStream, fields []string) model.ExportStream {
	named := map[int]string{}
	for index, field := range fields {
		if _, bucket := model.SplitDimension(field); model.IsCalendarBucket(bucket) || model.IsNumberBand(bucket) {
			named[index] = field
		}
	}
	if len(named) == 0 {
		return stream
	}
	return calendarNamed{ExportStream: stream, fields: named}
}

func (stream calendarNamed) Next() ([]any, bool, error) {
	row, ok, err := stream.ExportStream.Next()
	if !ok || err != nil {
		return row, ok, err
	}
	for index, field := range stream.fields {
		if index < len(row) && row[index] != nil {
			row[index] = periodLabel(row[index], field)
		}
	}
	return row, true, nil
}

// OtherGroups passes on the count of rows a Top N left out, when it is known.
func (stream calendarNamed) OtherGroups() (int64, bool) {
	if counter, ok := stream.ExportStream.(model.OtherCounter); ok {
		return counter.OtherGroups()
	}
	return 0, false
}

// RuleCount passes on what a Top N or value filter did.
func (stream calendarNamed) RuleCount() (model.RuleCount, bool) {
	return ruleCountOf(stream.ExportStream)
}

// HiddenValues passes on how many values are hidden.
func (stream calendarNamed) HiddenValues() *model.PivotHidden {
	return hiddenValuesOf(stream.ExportStream)
}

// OthersByGroup passes on the same counts group by group, each group named as
// its lines are.
func (stream calendarNamed) OthersByGroup() []model.PivotGroupOther {
	if counter, ok := stream.ExportStream.(model.GroupOtherCounter); ok {
		var named []model.PivotGroupOther
		for _, other := range counter.OthersByGroup() {
			other.Group = append([]any(nil), other.Group...)
			for index, field := range stream.fields {
				if index < len(other.Group) && other.Group[index] != nil {
					other.Group[index] = periodLabel(other.Group[index], field)
				}
			}
			named = append(named, other)
		}
		return named
	}
	return nil
}
