package snowflake

import (
	"fmt"

	"github.com/willyg42/gridline/internal/model"
)

// resolveDimension resolves a group or pivot dimension to its result column and
// SQL expression, supporting date buckets.
func (provider *Provider) resolveDimension(key string) (model.Column, string, error) {
	base, bucket := model.SplitDimension(key)
	column, found := provider.resolveColumn(base)
	if !found {
		return model.Column{}, "", fmt.Errorf("unknown group column %q", key)
	}
	identifier := quoteSnowflakeIdentifier(column.name)
	if bucket == "" {
		return column.ui, identifier, nil
	}
	if column.ui.Type != "date" {
		return model.Column{}, "", fmt.Errorf("column %q is not a date and cannot be grouped by %s", base, bucket)
	}
	return model.BucketedColumn(column.ui, key, bucket), fmt.Sprintf("DATE_TRUNC('%s', TO_DATE(%s))", model.DateBuckets[bucket], identifier), nil
}
