package snowflake

import (
	"fmt"
	"strings"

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
	if err := model.GroupingRefusal(base, column.ui.Type, bucket); err != nil {
		return model.Column{}, "", err
	}
	if band, ok := model.ReadNumberBand(bucket); ok {
		return model.BucketedColumn(column.ui, key, bucket), numberBandSQL(band, exactNumber(identifier, column.databaseType)), nil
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

// exactNumber is a column's number without the last-digit noise of a FLOAT,
// where 0.3 is a little under 0.3: read through its shortest text it is a
// decimal again. A stored NUMBER is one already. What fits no decimal of 29
// whole digits has no band.
func exactNumber(identifier, databaseType string) string {
	switch strings.ToUpper(strings.TrimSpace(strings.SplitN(databaseType, "(", 2)[0])) {
	case "NUMBER", "DECIMAL", "NUMERIC", "FIXED", "INTEGER", "INT", "BIGINT", "SMALLINT", "TINYINT", "BYTEINT":
		return identifier
	}
	return "TRY_TO_DECIMAL(TO_VARCHAR(" + identifier + "), 38, 9)"
}

// numberBandSQL is the value of the band a number is in, as model.NumberBand.Of
// gives it. The band's numbers were read as plain decimals, so they are
// written into the query, where they are exact. MOD keeps the sign of what it
// divides, so a number below the start of the steps goes one step down.
func numberBandSQL(band model.NumberBand, number string) string {
	above := number
	if band.HasFrom {
		above = fmt.Sprintf("(%s - (%s))", number, band.FromText)
	}
	rest := fmt.Sprintf("MOD(%s, %s)", above, band.StepText)
	start := fmt.Sprintf("%s - %s - IFF(%s < 0, %s, 0)", number, rest, rest, band.StepText)
	var ends string
	if band.HasFrom {
		ends += fmt.Sprintf(" WHEN %s < %s THEN %s - %s", number, band.FromText, band.FromText, band.StepText)
	}
	if band.HasTo {
		ends += fmt.Sprintf(" WHEN %s >= %s THEN %s", number, band.ToText, band.ToText)
	}
	if ends != "" {
		start = "CASE" + ends + " ELSE " + start + " END"
	}
	return fmt.Sprintf("CAST(%s AS NUMBER(38, %d))", start, band.Decimals)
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
