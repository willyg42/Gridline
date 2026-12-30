package demo

import (
	"context"
	"fmt"
	"strconv"
	"strings"

	"github.com/willyg42/gridline/internal/model"
)

// totalsEach answers several sets of conditions in one request, as Snowflake
// does in one scan. The rows are read once for all of them where the view and
// the conditions allow; the answers are those of asking one at a time.
func (provider Provider) totalsEach(ctx context.Context, spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	small, err := isSmallTable(spec.Source)
	if err != nil {
		return model.Totals{}, err
	}
	result := model.Totals{QueryID: "demo-totals-each"}
	if !small && !spec.Unique {
		t, err := tableFor(spec.CalculatedColumns)
		if err != nil {
			return model.Totals{}, err
		}
		result.Each, err = t.cycleTotalsEach(spec, request.One(nil), request.Each)
		return result, err
	}
	for _, when := range request.Each {
		totals, err := provider.Totals(ctx, spec, request.One(when))
		if err != nil {
			return model.Totals{}, err
		}
		totals.QueryID = ""
		result.Each = append(result.Each, totals)
	}
	return result, nil
}

// lookupEach is the same for a list of values looked up in one column.
func (provider Provider) lookupEach(ctx context.Context, spec model.QuerySpec, request model.LookupRequest) (model.LookupResult, error) {
	result := model.LookupResult{QueryID: "demo-lookup-each"}
	if together, done, err := provider.lookupTogether(spec, request); err != nil || done {
		result.Each = together
		return result, err
	}
	for _, value := range request.Values {
		one, err := provider.Lookup(ctx, spec, request.One(value))
		if err != nil {
			return model.LookupResult{}, err
		}
		result.Each = append(result.Each, one)
	}
	return result, ctx.Err()
}

// lookupTogether looks the values up in one reading of the rows, in the order
// of the pages, or says that this view or column needs them one at a time.
func (Provider) lookupTogether(spec model.QuerySpec, request model.LookupRequest) ([]model.LookupResult, bool, error) {
	small, err := isSmallTable(spec.Source)
	if err != nil || small || spec.Unique {
		return nil, false, err
	}
	t, err := tableIn(spec.Source, spec.CalculatedColumns)
	if err != nil {
		return nil, false, err
	}
	for _, column := range append([]string{request.Column}, request.Returns...) {
		if !t.has(column) {
			return nil, false, nil
		}
	}
	if t.readsOrderID(request.Column) {
		return nil, false, nil
	}
	matches, placed := t.matchingRows(spec.Search, spec.SearchColumns, spec.Filters)
	if !placed || matches.byID != nil {
		return nil, false, nil
	}
	indexes := matches.indexes
	if spec.Sort != "" && spec.Sort != "order_id" {
		if !t.sortsAsAWhole(spec) {
			return nil, false, nil
		}
		order := t.sortedCycle(spec)
		if order.ties != nil {
			// The order ID settles ties, so each value is looked up by itself.
			return nil, false, nil
		}
		indexes = order.indexes
	}
	wanted := map[any][]int{}
	for at, value := range request.Values {
		key := lookupKey(value, value)
		wanted[key] = append(wanted[key], at)
	}
	// Without a condition on the order ID a row's first copy is the row itself.
	// From the last order back, the first is the last copy of any.
	backwards := spec.Sort == "order_id" && spec.Direction == "desc"
	first := map[any]int64{}
	for _, index := range indexes {
		weight := matches.weight(index)
		key := lookupKey(t.row(index)[request.Column], request.Values[0])
		if weight == 0 || len(wanted[key]) == 0 {
			continue
		}
		position, known := first[key]
		switch {
		case backwards:
			first[key] = max(position, index+(weight-1)*demoPeriod)
		case !known:
			first[key] = index
		}
		if !backwards && len(first) == len(wanted) {
			break
		}
	}
	results := make([]model.LookupResult, len(request.Values))
	for key, position := range first {
		for _, at := range wanted[key] {
			results[at] = firstLookedUp([]map[string]any{t.row(position)}, request.One(request.Values[at]))
		}
	}
	return results, true, nil
}

// lookupKey is a cell as a lookup compares it with a value like `value`: two
// cells with the same key match the same values (see model.LookupMatches). A
// cell that is no number is nil where numbers are looked up.
func lookupKey(cell, value any) any {
	text := ""
	if cell != nil {
		text = strings.TrimSpace(fmt.Sprint(cell))
	}
	if _, number := value.(float64); !number {
		return strings.ToLower(text)
	}
	parsed, err := strconv.ParseFloat(text, 64)
	if err != nil {
		return nil
	}
	return parsed
}
