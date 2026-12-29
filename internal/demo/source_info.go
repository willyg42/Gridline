package demo

import (
	"context"
	"fmt"

	"github.com/willyg42/gridline/internal/model"
)

// ---- Demo provider -------------------------------------------------------

func (Provider) SourceInfo(_ context.Context, source string) (model.SourceInfo, error) {
	t, err := tableIn(source, nil)
	if err != nil {
		return model.SourceInfo{}, fmt.Errorf("unknown demo source")
	}
	return model.SourceInfo{Source: t.source.Identifier, Type: "TABLE", ApproximateRows: t.rowCount(), Warehouse: "DEMO_WH", WarehouseSize: "X-Small", CreditsPerHour: 1, WarehouseState: "STARTED", AutoSuspendSeconds: 300, Sample: true}, nil
}
