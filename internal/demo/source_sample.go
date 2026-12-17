package demo

import (
	"context"
	"fmt"
)

// SourceSample gives the first row's value for each demo column.
func (Provider) SourceSample(_ context.Context, source string) (map[string]string, error) {
	samples := map[string]string{}
	if source != "DEMO.PUBLIC.RESTAURANT_PERFORMANCE" {
		return samples, nil
	}
	row := Row(0)
	for _, column := range Columns {
		if value, ok := row[column.Key]; ok && value != nil {
			samples[column.Key] = fmt.Sprint(value)
		}
	}
	return samples, nil
}
