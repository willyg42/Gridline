package demo

import (
	"fmt"
	"sort"
	"strings"
	"sync"

	"github.com/willyg42/gridline/internal/model"
)

// demoPeriod is how often the demo table repeats: every column but the order
// ID holds the same values every demoPeriod rows. It is a multiple of the
// region, status, transactions and labor cycles (6, 3, 2,400 and 118), so
// those repeat within it too. Because of it, a summary of all 1.2 billion rows
// is one cycle counted as many times as it fits plus the rows left over, and
// every summary agrees with the row count.
const demoPeriod int64 = 141_600

// cycleWeight is how many of the table's rows the cycle row at index stands for.
func cycleWeight(index int64) int64 {
	weight := RowCount / demoPeriod
	if index < RowCount%demoPeriod {
		weight++
	}
	return weight
}

// visitCycle calls visit with each row of one cycle and the rows it stands for.
// When the rows looked at depend on the order ID, which differs on every row,
// a cycle stands only for itself, so each row counts once; summaries of such
// views cover the first cycle of the table rather than all of it.
func (t table) visitCycle(byOrderID bool, visit func(index int64, row map[string]any, weight int64) error) error {
	// A small table is visited whole, each row once.
	if t.fixed != nil {
		for index := range t.fixed {
			if err := visit(int64(index), t.row(int64(index)), 1); err != nil {
				return err
			}
		}
		return nil
	}
	for index := int64(0); index < demoPeriod; index++ {
		weight := int64(1)
		if !byOrderID {
			weight = cycleWeight(index)
		}
		if err := visit(index, t.row(index), weight); err != nil {
			return err
		}
	}
	return nil
}

// dependsOnOrderID reports whether a view's matching rows or its result
// depend on the order ID: a filter on it or on a calculated column that reads
// it, a search that could match one, or such a column among those summarized.
func (t table) dependsOnOrderID(search string, searchColumns []string, filters []model.Filter, columns ...string) bool {
	for _, column := range columns {
		if t.readsOrderID(column) {
			return true
		}
	}
	for _, filter := range filters {
		if t.readsOrderID(filter.Column) {
			return true
		}
	}
	return searchCouldMatchOrderID(search, searchColumns)
}

// searchCouldMatchOrderID is whether a row search reads the order ID and the
// text could be part of one, such as "ORD-00012" or "4512".
func searchCouldMatchOrderID(search string, columns []string) bool {
	needle := strings.ToLower(strings.TrimSpace(search))
	if needle == "" {
		return false
	}
	if len(columns) > 0 {
		reads := false
		for _, column := range columns {
			reads = reads || column == "order_id"
		}
		if !reads {
			return false
		}
	}
	return partOfOrderID(needle)
}

// partOfOrderID is whether text (in lower case) can be found inside some
// order ID, "ord-" and ten digits: "ord-00012", "d-4" and "4512" can; "r2029",
// a restaurant, cannot, though its letters and digits all appear in one.
func partOfOrderID(text string) bool {
	const prefix = "ord-"
	if strings.Contains(prefix, text) {
		return true
	}
	for start := 0; start <= len(prefix); start++ {
		tail := prefix[start:]
		if !strings.HasPrefix(text, tail) {
			continue
		}
		digits := text[len(tail):]
		if len(digits) <= 10 && strings.Trim(digits, "0123456789") == "" {
			return true
		}
	}
	return false
}

// cycleMatches is where a filtered or searched view's rows fall in one cycle,
// kept for the last few views asked about, since paging asks again and again.
type cycleMatches struct {
	indexes []int64 // positions in the cycle of the rows that match, in order
	rows    int64   // how many rows of the whole table match
}

var (
	matchesMutex sync.Mutex
	matchesCache = map[string]cycleMatches{}
	matchesOrder []string
)

const matchesCacheSize = 8

// matchingRowsInCycle finds the matching rows of a view that does not depend
// on the order ID. Row k of the filtered table (from 0) is then the cycle row
// indexes[k%len] in cycle k/len.
func (t table) matchingRowsInCycle(search string, searchColumns []string, filters []model.Filter) cycleMatches {
	key := fmt.Sprintf("%q|%q|%#v|%s", search, searchColumns, filters, t.signature)
	matchesMutex.Lock()
	cached, found := matchesCache[key]
	matchesMutex.Unlock()
	if found {
		return cached
	}
	var result cycleMatches
	for index := int64(0); index < demoPeriod; index++ {
		row := t.row(index)
		if (search == "" || rowMatches(row, search, searchColumns)) && RowMatchesFilters(row, filters) {
			result.indexes = append(result.indexes, index)
			result.rows += cycleWeight(index)
		}
	}
	matchesMutex.Lock()
	defer matchesMutex.Unlock()
	if _, found := matchesCache[key]; !found {
		matchesCache[key] = result
		matchesOrder = append(matchesOrder, key)
		if len(matchesOrder) > matchesCacheSize {
			delete(matchesCache, matchesOrder[0])
			matchesOrder = matchesOrder[1:]
		}
	}
	return result
}

// firstAtOrAfter is the row (from 0) of the filtered view that is the first
// at or after `position` in the whole table: the number of matching rows
// before it. It is `rows` when none is.
func (matches cycleMatches) firstAtOrAfter(position int64) int64 {
	per := int64(len(matches.indexes))
	if per == 0 {
		return matches.rows
	}
	within := position % demoPeriod
	k := (position/demoPeriod)*per + int64(sort.Search(len(matches.indexes), func(i int) bool { return matches.indexes[i] >= within }))
	return min(k, matches.rows)
}

// tablePosition is the row of the whole table that is row k (from 0) of the
// filtered view.
func (matches cycleMatches) tablePosition(k int64) int64 {
	per := int64(len(matches.indexes))
	return (k/per)*demoPeriod + matches.indexes[k%per]
}
