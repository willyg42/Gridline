package demo

import (
	"context"
	"fmt"

	"github.com/willyg42/gridline/internal/model"
)

// ---- Demo provider -------------------------------------------------------

func (Provider) SourceInfo(_ context.Context, source string) (model.SourceInfo, error) {
	if source != "" && source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return model.SourceInfo{}, fmt.Errorf("unknown demo source")
	}
	return model.SourceInfo{Source: "DEMO.PUBLIC.RESTAURANT_PERFORMANCE", Type: "TABLE", Warehouse: "DEMO_WH", WarehouseSize: "X-Small", CreditsPerHour: 1, WarehouseState: "STARTED", AutoSuspendSeconds: 300, Sample: true}, nil
}
