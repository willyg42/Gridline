package demo

import (
	"context"
	"fmt"
)

// SourceSample gives the first row's value for each demo column.
func (Provider) SourceSample(_ context.Context, source string) (map[string]string, error) {
	samples := map[string]string{}
	t, err := tableIn(source, nil)
	if err != nil || source == "" {
		return samples, nil
	}
	row := t.row(0)
	for _, column := range t.columns {
		if value, ok := row[column.Key]; ok && value != nil {
			samples[column.Key] = fmt.Sprint(value)
		}
	}
	return samples, nil
}
