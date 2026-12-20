package snowflake

import (
	"context"
	"fmt"
	"reflect"
	"strings"
	"time"

	"github.com/willyg42/gridline/internal/model"
)

// CompareRows compares the source as it is now with the source as it was at
// since, matching rows on keys. Both sides are read inside Snowflake (the
// earlier one through time travel) and only counts and a few sample rows come
// back, so the browser never holds the comparison. Rows with an empty key value
// cannot be matched and read as added and removed.
func (provider *Provider) CompareRows(parent context.Context, source string, since time.Time, keys []string) (model.RowDiff, error) {
	if err := model.ValidateRowDiffKeys(keys); err != nil {
		return model.RowDiff{}, err
	}
	scoped, err := provider.liveProviderForSource(parent, source)
	if err != nil {
		return model.RowDiff{}, err
	}
	pinned := scoped.asOfProvider(since)
	plan, err := scoped.buildRowDiffPlan(pinned.source, keys)
	if err != nil {
		return model.RowDiff{}, err
	}
	ctx, cancel := context.WithTimeout(parent, snowflakeQueryTimeout)
	defer cancel()
	started := time.Now()
	result := model.RowDiff{Source: scoped.sourceMetadata.Identifier, Since: since.UTC(), Keys: plan.keyNames, Columns: scoped.uiColumns(), AddedRows: [][]any{}, RemovedRows: [][]any{}, ChangedRows: []model.ChangedRow{}}

	for _, side := range []string{scoped.source, pinned.source} {
		var duplicates int64
		if err := scoped.db.QueryRowContext(ctx, plan.duplicatesSQL(side)).Scan(&duplicates); err != nil {
			return model.RowDiff{}, fmt.Errorf("check Snowflake row keys: %w", err)
		}
		result.DuplicateKeys = max(result.DuplicateKeys, duplicates)
	}
	if err := scoped.db.QueryRowContext(ctx, plan.countsSQL).Scan(&result.Added, &result.Removed, &result.Changed); err != nil {
		return model.RowDiff{}, fmt.Errorf("compare Snowflake rows: %w", err)
	}
	if result.Added > 0 {
		if result.AddedRows, err = scoped.sampleRows(ctx, plan.addedSQL, len(plan.all)); err != nil {
			return model.RowDiff{}, err
		}
	}
	if result.Removed > 0 {
		if result.RemovedRows, err = scoped.sampleRows(ctx, plan.removedSQL, len(plan.all)); err != nil {
			return model.RowDiff{}, err
		}
	}
	if result.Changed > 0 {
		pairs, err := scoped.sampleRows(ctx, plan.changedSQL, 2*len(plan.all))
		if err != nil {
			return model.RowDiff{}, err
		}
		for _, pair := range pairs {
			now, then := pair[:len(plan.all)], pair[len(plan.all):]
			changed := model.ChangedRow{Now: now, Then: then, Columns: []string{}}
			for index, column := range scoped.columns {
				if !plan.isKey[index] && !reflect.DeepEqual(now[index], then[index]) {
					changed.Columns = append(changed.Columns, column.ui.Key)
				}
			}
			result.ChangedRows = append(result.ChangedRows, changed)
		}
	}
	result.ElapsedMS = time.Since(started).Milliseconds()
	return result, nil
}

type rowDiffPlan struct {
	keyNames   []string
	all        []string // every column, quoted, in schema order
	isKey      []bool
	keyList    string
	countsSQL  string
	addedSQL   string
	removedSQL string
	changedSQL string
}

// duplicatesSQL counts the rows on one side that share their key with another.
func (plan rowDiffPlan) duplicatesSQL(source string) string {
	return fmt.Sprintf("SELECT COUNT(*) - COUNT(DISTINCT %s) FROM %s", plan.keyList, source)
}

func (provider *Provider) buildRowDiffPlan(pinnedSource string, keys []string) (rowDiffPlan, error) {
	plan := rowDiffPlan{isKey: make([]bool, len(provider.columns))}
	var keyColumns []string
	for _, key := range keys {
		column, found := provider.resolveColumn(key)
		if !found {
			return rowDiffPlan{}, fmt.Errorf("unknown column %q", key)
		}
		for index, candidate := range provider.columns {
			if candidate.name == column.name {
				if plan.isKey[index] {
					return rowDiffPlan{}, fmt.Errorf("column %q is named twice", key)
				}
				plan.isKey[index] = true
			}
		}
		plan.keyNames = append(plan.keyNames, column.ui.Key)
		keyColumns = append(keyColumns, quoteSnowflakeIdentifier(column.name))
	}
	plan.keyList = strings.Join(keyColumns, ", ")
	var others []string
	for index, column := range provider.columns {
		quoted := quoteSnowflakeIdentifier(column.name)
		plan.all = append(plan.all, quoted)
		if !plan.isKey[index] {
			others = append(others, quoted)
		}
	}
	side := func(prefix string) string {
		parts := make([]string, len(plan.all))
		for index, column := range plan.all {
			parts[index] = prefix + "." + column
		}
		return strings.Join(parts, ", ")
	}
	var matches []string
	var orderBy, orderByThen []string
	for _, key := range keyColumns {
		matches = append(matches, "l."+key+" = p."+key)
		orderBy = append(orderBy, "l."+key)
		orderByThen = append(orderByThen, "p."+key)
	}
	on := strings.Join(matches, " AND ")
	changed := "FALSE"
	if len(others) > 0 {
		hashes := func(prefix string) string {
			parts := make([]string, len(others))
			for index, column := range others {
				parts[index] = prefix + "." + column
			}
			return "HASH(" + strings.Join(parts, ", ") + ")"
		}
		changed = hashes("l") + " <> " + hashes("p")
	}
	with := fmt.Sprintf("WITH l AS (SELECT %s, 1 AS GRIDLINE_PRESENT FROM %s), p AS (SELECT %s, 1 AS GRIDLINE_PRESENT FROM %s)\n", strings.Join(plan.all, ", "), provider.source, strings.Join(plan.all, ", "), pinnedSource)
	limit := fmt.Sprintf("LIMIT %d", model.RowDiffSample)
	plan.countsSQL = with + fmt.Sprintf("SELECT COUNT_IF(p.GRIDLINE_PRESENT IS NULL), COUNT_IF(l.GRIDLINE_PRESENT IS NULL), COUNT_IF(l.GRIDLINE_PRESENT IS NOT NULL AND p.GRIDLINE_PRESENT IS NOT NULL AND %s)\nFROM l FULL OUTER JOIN p ON %s", changed, on)
	plan.addedSQL = with + fmt.Sprintf("SELECT %s FROM l LEFT JOIN p ON %s WHERE p.GRIDLINE_PRESENT IS NULL ORDER BY %s %s", side("l"), on, strings.Join(orderBy, ", "), limit)
	plan.removedSQL = with + fmt.Sprintf("SELECT %s FROM p LEFT JOIN l ON %s WHERE l.GRIDLINE_PRESENT IS NULL ORDER BY %s %s", side("p"), on, strings.Join(orderByThen, ", "), limit)
	plan.changedSQL = with + fmt.Sprintf("SELECT %s, %s FROM l INNER JOIN p ON %s WHERE %s ORDER BY %s %s", side("l"), side("p"), on, changed, strings.Join(orderBy, ", "), limit)
	return plan, nil
}

// sampleRows reads a bounded sample query into normalized values.
func (provider *Provider) sampleRows(ctx context.Context, query string, width int) ([][]any, error) {
	rows, err := provider.db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("read Snowflake row differences: %w", err)
	}
	defer rows.Close()
	result := [][]any{}
	for rows.Next() {
		values, err := scanRowValues(rows, width)
		if err != nil {
			return nil, err
		}
		for index := range values {
			values[index] = normalizeSnowflakeValue(values[index])
		}
		result = append(result, values)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read Snowflake row differences: %w", err)
	}
	return result, nil
}
