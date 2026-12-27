package snowflake

import (
	"fmt"

	"github.com/willyg42/gridline/internal/model"
)

// resolveDimension resolves a group or pivot dimension to its result column and
// SQL expression, supporting date buckets.
func (provider *Provider) resolveDimension(key string, scope columnScope) (model.Column, string, error) {
	base, bucket := model.SplitDimension(key)
	column, found := provider.resolveIn(scope, base)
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
	if kind, start, ok := model.FiscalBucket(bucket); ok {
		return model.BucketedColumn(column.ui, key, bucket), fiscalBucketSQL(kind, start, fmt.Sprintf("TO_DATE(%s)", identifier)), nil
	}
	switch bucket {
	case "weekday":
		// ISO days count from Monday whatever the session's WEEK_START.
		return model.BucketedColumn(column.ui, key, bucket), fmt.Sprintf("TO_VARCHAR(DAYOFWEEKISO(TO_DATE(%s)))", identifier), nil
	case "monthofyear":
		return model.BucketedColumn(column.ui, key, bucket), fmt.Sprintf("LPAD(TO_VARCHAR(MONTH(TO_DATE(%s))), 2, '0')", identifier), nil
	}
	return model.BucketedColumn(column.ui, key, bucket), fmt.Sprintf("DATE_TRUNC('%s', TO_DATE(%s))", model.DateBuckets[bucket], identifier), nil
}

// fiscalBucketSQL is the text label of the fiscal year, quarter or period of a
// date, as model.FiscalLabel gives it. The start month is a validated integer,
// so it is written into the query directly. A fiscal year is named by the
// calendar year in which it ends.
func fiscalBucketSQL(kind byte, startMonth int, date string) string {
	year := fmt.Sprintf("YEAR(%s)", date)
	if startMonth > 1 {
		year = fmt.Sprintf("(YEAR(%[1]s) + IFF(MONTH(%[1]s) >= %[2]d, 1, 0))", date, startMonth)
	}
	expression := fmt.Sprintf("'FY' || TO_VARCHAR(%s)", year)
	position := fmt.Sprintf("(MOD(MONTH(%s) - %d + 12, 12) + 1)", date, startMonth)
	switch kind {
	case 'q':
		expression += fmt.Sprintf(" || ' Q' || TO_VARCHAR(FLOOR((%s - 1) / 3) + 1)", position)
	case 'p':
		expression += fmt.Sprintf(" || ' P' || LPAD(TO_VARCHAR(%s), 2, '0')", position)
	}
	return "(" + expression + ")"
}
