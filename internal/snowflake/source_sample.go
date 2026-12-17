package snowflake

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/willyg42/gridline/internal/model"
)

const (
	sampleRowLimit    = 5
	sampleColumnLimit = 200
)

// SourceSample reads the first few rows of a table and returns, for each
// column, the first value that is not empty. It is one bounded statement that
// never scans the table, and it runs as the signed-in person, so masking and
// row policies apply.
func (provider *Provider) SourceSample(parent context.Context, source string) (map[string]string, error) {
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return nil, err
	}
	columns := scoped.columns
	if len(columns) > sampleColumnLimit {
		columns = columns[:sampleColumnLimit]
	}
	if len(columns) == 0 {
		return map[string]string{}, nil
	}
	projections := make([]string, len(columns))
	for index, column := range columns {
		projections[index] = "TO_VARCHAR(" + quoteSnowflakeIdentifier(column.name) + ")"
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	rows, err := scoped.db.QueryContext(ctx, fmt.Sprintf("SELECT %s FROM %s LIMIT %d", strings.Join(projections, ", "), scoped.source, sampleRowLimit))
	if err != nil {
		return nil, fmt.Errorf("query Snowflake sample values: %w", err)
	}
	defer rows.Close()
	samples := map[string]string{}
	for rows.Next() {
		values := make([]*string, len(columns))
		pointers := make([]any, len(columns))
		for index := range values {
			pointers[index] = &values[index]
		}
		if err := rows.Scan(pointers...); err != nil {
			return nil, fmt.Errorf("read Snowflake sample values: %w", err)
		}
		for index, value := range values {
			if value == nil || strings.TrimSpace(*value) == "" {
				continue
			}
			if _, taken := samples[columns[index].ui.Key]; !taken {
				samples[columns[index].ui.Key] = truncateSample(*value)
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read Snowflake sample values: %w", err)
	}
	return samples, nil
}

func truncateSample(value string) string {
	value = strings.Join(strings.Fields(value), " ")
	if utf8.RuneCountInString(value) <= model.SampleValueLength {
		return value
	}
	return string([]rune(value)[:model.SampleValueLength-1]) + "…"
}
