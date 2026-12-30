package demo

import (
	"context"
	"math"
	"sort"
	"strconv"
	"sync"

	"github.com/willyg42/gridline/internal/model"
)

// The demo's number columns repeat: net sales every 141,600 rows, transactions
// every 2,400 and labour every 118. So their totals over all the rows come
// from one cycle each, worked out once.
var demoCycles = map[string]int64{"net_sales": demoPeriod, "transactions": 2_400, "labor_pct": 118}

type demoCycle struct {
	sum, minimum, maximum float64
	total                 float64   // the sum over every demo row
	prefix                []float64 // prefix[i] is the sum of the cycle's first i values
	// counted is each value with how many of all the demo rows hold it, lowest first.
	counted []countedValue
}

type countedValue struct {
	value float64
	rows  int64
}

var (
	cyclesOnce sync.Once
	cycles     map[string]demoCycle
)

func demoNumber(value any) float64 {
	switch typed := value.(type) {
	case float64:
		return typed
	case int64:
		return float64(typed)
	}
	return 0
}

func loadCycles() {
	cycles = map[string]demoCycle{}
	for column, length := range demoCycles {
		cycle := demoCycle{prefix: make([]float64, length+1)}
		for index := int64(0); index < length; index++ {
			value := demoNumber(Row(index)[column])
			cycle.prefix[index+1] = cycle.prefix[index] + value
			if index == 0 || value < cycle.minimum {
				cycle.minimum = value
			}
			if index == 0 || value > cycle.maximum {
				cycle.maximum = value
			}
		}
		cycle.sum = cycle.prefix[length]
		var total exactSum
		for index := int64(0); index < length; index++ {
			rows := RowCount / length
			if index < RowCount%length {
				rows++
			}
			total.add(demoNumber(Row(index)[column]), rows)
		}
		cycle.total = total.value()
		counts := map[float64]int64{}
		for index := int64(0); index < length; index++ {
			rows := RowCount / length
			if index < RowCount%length {
				rows++
			}
			counts[cycle.prefix[index+1]-cycle.prefix[index]] += rows
		}
		for value, rows := range counts {
			cycle.counted = append(cycle.counted, countedValue{value, rows})
		}
		sort.Slice(cycle.counted, func(left, right int) bool { return cycle.counted[left].value < cycle.counted[right].value })
		cycles[column] = cycle
	}
}

// Totals is the summary of whole demo columns. Every generated cell is
// filled, and a number column's totals come from its cycle. A searched or
// filtered view, and a calculated column, are summed from one cycle of rows.
// Totals answers as Snowflake would, with a query ID, so the Query history can
// trace a demo whole-column total like any other question.
func (provider Provider) Totals(ctx context.Context, spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	spec, w, err := provider.ruled(spec)
	if err != nil {
		return model.Totals{}, err
	}
	named := append(append([]string{}, request.Columns...), request.Times...)
	for _, conditions := range append([][]model.TotalsCondition{request.When}, request.Each...) {
		for _, condition := range conditions {
			named = append(named, condition.Column)
		}
	}
	if err := w.Check(named...); err != nil {
		return model.Totals{}, err
	}
	if len(request.Each) > 0 {
		return provider.totalsEach(ctx, spec, request)
	}
	if small, err := isSmallTable(spec.Source); err != nil {
		return model.Totals{}, err
	} else if small {
		// A small table (the sales targets) is summed from its own rows, so a
		// total of it in another worksheet's formula is exact.
		t, err := tableIn(spec.Source, spec.CalculatedColumns)
		if err != nil {
			return model.Totals{}, err
		}
		totals, err := t.fixedTotals(spec, request)
		if err == nil && !totals.Unavailable {
			totals.QueryID = "demo-targets-totals"
		}
		return totals, err
	}
	totals, err := provider.totals(ctx, spec, request)
	if err == nil && !totals.Unavailable && totals.QueryID == "" {
		totals.QueryID = "demo-totals"
	}
	return totals, err
}

func (Provider) totals(ctx context.Context, spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	if everyRowUnique(spec) && len(request.When) == 0 {
		return Provider{}.everyRowTotals(ctx, spec, request)
	}
	if spec.Unique {
		if len(request.When) > 0 {
			return model.Totals{Unavailable: true}, nil
		}
		return uniqueTotals(ctx, spec, request)
	}
	t, err := tableFor(spec.CalculatedColumns)
	if err != nil {
		return model.Totals{}, err
	}
	if request.Rows != nil {
		if len(request.When) == 0 && spec.Sort == "" && !t.needsCycleTotals(spec, request) {
			return rangeTotals(request.Columns, *request.Rows)
		}
		return t.stretchTotals(ctx, spec, request)
	}
	if len(request.When) > 0 || t.needsCycleTotals(spec, request) {
		return t.cycleTotals(spec, request)
	}
	cyclesOnce.Do(loadCycles)
	columns := make([]model.ColumnTotals, 0, len(request.Columns))
	for _, key := range request.Columns {
		if _, generated := demoColumn(key); !generated {
			return model.Totals{Unavailable: true}, nil
		}
		totals := model.ColumnTotals{Count: RowCount}
		if cycle, numeric := cycles[key]; numeric {
			sum := cycle.total
			minimum, maximum := cycle.minimum, cycle.maximum
			totals.Numbers, totals.Sum, totals.Minimum, totals.Maximum = RowCount, &sum, &minimum, &maximum
		}
		columns = append(columns, totals)
	}
	return model.CombineTotals(RowCount, columns), nil
}

// Rank answers ranking rules over every demo row of a number column, from its
// repeating cycle. A filtered or searched view, or another column, is not
// ranked beyond the loaded rows.
func (provider Provider) Rank(_ context.Context, spec model.QuerySpec, request model.RankRequest) (model.RankResult, error) {
	spec, w, err := provider.ruled(spec)
	for _, rule := range request.Rules {
		if err == nil {
			err = w.Check(rule.Column)
		}
	}
	if err != nil {
		return model.RankResult{}, err
	}
	if small, err := isSmallTable(spec.Source); err != nil || small {
		return model.RankResult{}, smallTableError(err)
	}
	cyclesOnce.Do(loadCycles)
	result := model.RankResult{Rules: make([]model.RankAnswer, len(request.Rules))}
	if spec.Unique || spec.Search != "" || len(spec.Filters) > 0 {
		return result, nil
	}
	text := func(value float64) string { return strconv.FormatFloat(value, 'f', -1, 64) }
	for index, rule := range request.Rules {
		cycle, numeric := cycles[rule.Column]
		if !numeric {
			continue
		}
		switch rule.Kind {
		case "range":
			result.Rules[index] = model.RankAnswer{Available: true, Low: text(cycle.minimum), High: text(cycle.maximum)}
		case "top":
			result.Rules[index] = model.RankAnswer{Available: true, Low: text(nthValue(cycle.counted, rule.Count, true))}
		case "bottom":
			result.Rules[index] = model.RankAnswer{Available: true, High: text(nthValue(cycle.counted, rule.Count, false))}
		}
	}
	return result, nil
}

// nthValue is the Nth highest (or lowest) value, counting every row.
func nthValue(counted []countedValue, n int, highest bool) float64 {
	remaining := int64(n)
	for step := range counted {
		index := step
		if highest {
			index = len(counted) - 1 - step
		}
		remaining -= counted[index].rows
		if remaining <= 0 {
			return counted[index].value
		}
	}
	if highest {
		return counted[0].value
	}
	return counted[len(counted)-1].value
}

// Every demo column but the order ID repeats; these are its cycles, each a
// divisor of demoPeriod.
var demoPeriods = map[string]int64{"business_date": demoPeriod, "region": 6, "restaurant": demoPeriod, "net_sales": demoPeriod, "transactions": 2_400, "labor_pct": 118, "status": 3}

const maximumJointPeriod = 700_000

func greatestDivisor(left, right int64) int64 {
	for right != 0 {
		left, right = right, left%right
	}
	return left
}

// rangeTotals sums demo columns over rows From through To. Every cell is
// filled, and a number column's sum up to any row comes from its cycle: whole
// cycles, then the prefix of the last. The smallest and largest values are
// the cycle's own once the stretch covers a cycle; a shorter stretch is read.
func rangeTotals(keys []string, rows model.RowRange) (model.Totals, error) {
	cyclesOnce.Do(loadCycles)
	to := min(rows.To, RowCount)
	if rows.From > to {
		return model.CombineTotals(0, make([]model.ColumnTotals, len(keys))), nil
	}
	count := to - rows.From + 1
	columns := make([]model.ColumnTotals, 0, len(keys))
	for _, key := range keys {
		if _, generated := demoColumn(key); !generated {
			return model.Totals{Unavailable: true}, nil
		}
		totals := model.ColumnTotals{Count: count}
		if cycle, numeric := cycles[key]; numeric {
			length := demoCycles[key]
			upTo := func(n int64) float64 { return float64(n/length)*cycle.sum + cycle.prefix[n%length] }
			sum := upTo(to) - upTo(rows.From-1)
			if count == RowCount {
				sum = cycle.total
			}
			minimum, maximum := cycle.minimum, cycle.maximum
			if count < length {
				minimum, maximum = math.Inf(1), math.Inf(-1)
				for index := rows.From - 1; index < to; index++ {
					value := demoNumber(Row(index)[key])
					minimum, maximum = math.Min(minimum, value), math.Max(maximum, value)
				}
			}
			totals.Numbers, totals.Sum, totals.Minimum, totals.Maximum = count, &sum, &minimum, &maximum
		}
		columns = append(columns, totals)
	}
	return model.CombineTotals(count, columns), nil
}
