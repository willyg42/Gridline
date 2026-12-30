package demo

import (
	"context"
	"fmt"
)

// SourceSample gives the first row's value for each demo column.
func (provider Provider) SourceSample(_ context.Context, source string) (map[string]string, error) {
	samples := map[string]string{}
	t, err := tableIn(source, nil)
	if err != nil || source == "" {
		return samples, nil
	}
	w, err := provider.withholding(source)
	if err != nil {
		return nil, err
	}
	row := t.row(0)
	for _, column := range w.KeepColumns(t.columns) {
		if value, ok := row[column.Key]; ok && value != nil {
			samples[column.Key] = fmt.Sprint(value)
		}
	}
	return samples, nil
}
