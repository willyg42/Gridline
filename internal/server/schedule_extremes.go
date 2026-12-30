package server

import (
	"fmt"
	"math"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// tiedExtremes are, of the rows a message compares, the one with the lowest
// and the one with the highest value, each with the rows that share it. Nil
// with fewer than two rows to compare.
func tiedExtremes(compared []*model.ExportLowest) (lowest, highest *model.ExportLowest) {
	if len(compared) < 2 {
		return nil, nil
	}
	low, high := compared[0].Item.Value, compared[0].Item.Value
	for _, row := range compared {
		low, high = min(low, row.Item.Value), max(high, row.Item.Value)
	}
	at := func(value float64) *model.ExportLowest {
		var first model.ExportLowest
		rows := 0
		for _, row := range compared {
			if !equalFigures(row.Item.Value, value) {
				continue
			}
			if rows++; rows == 1 {
				first = *row
			} else {
				first.Tied = append(first.Tied, row.Label)
			}
		}
		if rows > 1 {
			// The other values are one row's; the rows that tie have their own.
			first.Also = nil
		}
		first.All, first.Of = rows == len(compared), len(compared)
		return &first
	}
	return at(low), at(high)
}

// equalFigures is whether two sums are the same but for the last digits a
// floating-point total can be out by.
func equalFigures(a, b float64) bool {
	return a == b || math.Abs(a-b) <= 1e-12*max(math.Abs(a), math.Abs(b))
}

// rowsLeftOut says that a pivot shows only some of its rows: its Top N or value
// filter, or the most rows a file has, leaves the others out, whether or not
// they are added up as Other, or hides the values of small groups.
func rowsLeftOut(laid *model.SliceExportStream) bool {
	return laid.Cut || laid.Hidden != nil && laid.Hidden.Small+laid.Hidden.Also > 0 || laid.AllRowsTotal || laid.OtherLines > 0 || laid.Rule != nil && (laid.Rule.Left == nil || *laid.Rule.Left > 0)
}

// extremeLine names the row or rows with the highest or lowest value, and by
// which value: "Highest Region by Net sales: Central and East (tied)" and "Net
// sales $13.00", or that every row is equal. The row's other values are told
// apart, as another row may lead by them. With `some` of the rows left out of the pivot it is the highest or
// lowest of those shown, not of all.
func extremeLine(name string, row *model.ExportLowest, some bool) (label, value string) {
	field := mailLine(row.Field)
	if some {
		field += fmt.Sprintf(" of the %s shown", groupDigits(int64(row.Of)))
	}
	by := mailLine(headlineName(row.Item.Column))
	value = by + " " + headlineValue(row.Item)
	field += " by " + by
	if mark := mailLine(row.Mark); mark != "" {
		value += " " + mark
	}
	for index, also := range row.Also {
		between := " · "
		if index == 0 {
			between = "; its other values: "
			if len(row.Also) == 1 {
				between = "; its "
			}
		}
		value += between + mailLine(headlineName(also.Column)) + " " + headlineValue(also)
	}
	if row.All {
		return fmt.Sprintf("Highest and lowest %s: all %d are equal", field, len(row.Tied)+1), value
	}
	labels := mailLine(row.Label)
	if len(row.Tied) > 0 {
		named := []string{labels}
		for _, tied := range row.Tied {
			if len(named) == 3 {
				break
			}
			named = append(named, mailLine(tied))
		}
		last := named[len(named)-1]
		named = named[:len(named)-1]
		if more := len(row.Tied) - len(named); more > 0 {
			named, last = append(named, last), fmt.Sprintf("%d more", more)
		}
		labels = strings.Join(named, ", ") + " and " + last + " (tied)"
	}
	return fmt.Sprintf("%s %s: %s", name, field, labels), value
}
