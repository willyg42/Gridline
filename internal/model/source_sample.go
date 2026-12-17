package model

import "context"

// SourceSampleProvider is implemented by providers that can show one example
// value per column of a table, so people can tell what a column holds before
// opening it. The map is keyed by column key and omits columns with no value.
type SourceSampleProvider interface {
	SourceSample(ctx context.Context, source string) (map[string]string, error)
}

// SampleValueLength bounds one example value, whatever the column holds.
const SampleValueLength = 60
