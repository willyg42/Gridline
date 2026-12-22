package demo

import (
	"context"
	"sync"

	"github.com/willyg42/gridline/internal/model"
)

// The demo's number columns repeat: net sales every 220,000 rows, transactions
// every 2,400 and labour every 118. So their totals over all the rows come
// from one cycle each, worked out once.
var demoCycles = map[string]int64{"net_sales": 220_000, "transactions": 2_400, "labor_pct": 118}

type demoCycle struct {
	sum, minimum, maximum float64
	prefix                []float64 // prefix[i] is the sum of the cycle's first i values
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
		cycles[column] = cycle
	}
}

// Totals is the summary of whole demo columns. Every demo cell is filled. A
// filtered or searched view would need every row read, so it stays with the
// loaded rows, and so do calculated columns, worked out in the browser.
func (Provider) Totals(_ context.Context, spec model.QuerySpec, request model.TotalsRequest) (model.Totals, error) {
	if spec.Search != "" || len(spec.Filters) > 0 {
		return model.Totals{Unavailable: true}, nil
	}
	cyclesOnce.Do(loadCycles)
	columns := make([]model.ColumnTotals, 0, len(request.Columns))
	for _, key := range request.Columns {
		if !validDemoColumn(key) {
			return model.Totals{Unavailable: true}, nil
		}
		totals := model.ColumnTotals{Count: RowCount}
		if cycle, numeric := cycles[key]; numeric {
			length := demoCycles[key]
			sum := float64(RowCount/length)*cycle.sum + cycle.prefix[RowCount%length]
			minimum, maximum := cycle.minimum, cycle.maximum
			totals.Numbers, totals.Sum, totals.Minimum, totals.Maximum = RowCount, &sum, &minimum, &maximum
		}
		columns = append(columns, totals)
	}
	return model.CombineTotals(RowCount, columns), nil
}
