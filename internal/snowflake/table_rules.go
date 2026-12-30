package snowflake

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync/atomic"

	"github.com/willyg42/gridline/internal/model"
)

// Table rules are kept by taking the restricted columns out of the provider a
// request reads through: nothing can name a column that provider does not
// have, whether in what it shows, sorts, filters, searches, works out, groups,
// looks up, compares or writes to a file.

type ruleRef = atomic.Pointer[model.TableRules]

// GovernedBy has every read through this provider keep to the rules.
func (provider *Provider) GovernedBy(rules model.TableRules) model.TableProvider {
	if current := provider.rules.Load(); current == nil || *current != rules {
		provider.rules.Store(&rules)
	}
	return provider
}

// inherit gives a provider made from this one its rules.
func (provider *Provider) inherit(child *Provider) *Provider {
	child.rules.Store(provider.rules.Load())
	return child
}

func (provider *Provider) tableRules() model.TableRules {
	if rules := provider.rules.Load(); rules != nil {
		return *rules
	}
	return nil
}

// governed is scoped, a provider for one table, as the rules leave it: itself
// when nothing of the table is restricted.
func (provider *Provider) governed(scoped *Provider) (*Provider, error) {
	rules := provider.tableRules()
	if rules == nil {
		return scoped, nil
	}
	identifier := scoped.sourceMetadata.Identifier
	if identifier == "" {
		// Rules are kept by a table's full name: one known only in part cannot
		// be checked, so nothing is read from it.
		parts := splitSnowflakeIdentifier(scoped.source)
		if len(parts) == 3 {
			identifier = qualifiedSourceIdentifier(unquoteSnowflakeIdentifier(parts[0]), unquoteSnowflakeIdentifier(parts[1]), unquoteSnowflakeIdentifier(parts[2]))
		}
		if identifier == "" {
			return nil, model.ShownError{Message: "The table's full name is not known, so its rules cannot be checked. Name it with its database and schema"}
		}
	}
	w, err := model.WithholdingOf(rules, identifier)
	if err != nil || !w.Any() {
		return scoped, err
	}
	columns := slices.DeleteFunc(slices.Clone(scoped.columns), func(column snowflakeColumn) bool { return w.Restricts(column.name) || w.Restricts(column.ui.Key) })
	if len(columns) == len(scoped.columns) {
		return scoped, nil
	}
	keys := make([]string, 0, len(columns))
	for _, column := range columns {
		keys = append(keys, column.name)
	}
	key := strings.Join(keys, "\x00")
	scoped.sourcesMu.Lock()
	defer scoped.sourcesMu.Unlock()
	if existing := scoped.ruled[key]; existing != nil {
		return existing, nil
	}
	withheld := func(column snowflakeColumn) bool { return w.Restricts(column.name) || w.Restricts(column.ui.Key) }
	view := &Provider{
		db: scoped.db, source: scoped.source, sourceMetadata: scoped.sourceMetadata, asOf: scoped.asOf,
		approximateRows: scoped.approximateRows, warehouse: scoped.warehouse, countMode: scoped.countMode,
		countCoordinator: scoped.countCoordinator, personCounts: scoped.personCounts,
		database: scoped.database, schema: scoped.schema, cursorConfig: scoped.cursorConfig, searchConfig: scoped.searchConfig,
		columns: columns, searchColumns: slices.DeleteFunc(slices.Clone(scoped.searchColumns), withheld),
		queries: scoped.queries, lookupInfoFor: scoped.lookupInfoFor, runSaved: scoped.runSaved, withholding: w,
	}
	// A key that is partly withheld no longer tells rows apart.
	if !slices.ContainsFunc(scoped.cursorColumns, withheld) {
		view.cursorColumns = scoped.cursorColumns
	}
	if scoped.ruled == nil || len(scoped.ruled) >= maxRuledViews {
		scoped.ruled = map[string]*Provider{}
	}
	scoped.ruled[key] = provider.inherit(view)
	return view, nil
}

// maxRuledViews bounds the views kept of one table, as its rules change.
const maxRuledViews = 8

// summarySource is the provider for a request that groups or counts a table's
// rows: with the calculated columns built from a restricted one taken out of
// *calculated, and refusing the fields and filters that read one.
func (provider *Provider) summarySource(parent context.Context, source string, calculated *[]model.CalculatedColumnSpec, filters []model.Filter, fields ...string) (*Provider, error) {
	scoped, err := provider.providerForSource(parent, source)
	if err != nil {
		return nil, err
	}
	if scoped.withholding.Any() {
		kept, w := scoped.withholding.Calculated(*calculated)
		*calculated = kept
		if err := w.Check(fields...); err != nil {
			return nil, err
		}
		if err := w.CheckFilters(filters); err != nil {
			return nil, err
		}
	}
	return scoped.withWholeColumns(*calculated)
}

// ruledSpec is a query definition as the rules of its source leave it.
func (provider *Provider) ruledSpec(spec model.QuerySpec) (model.QuerySpec, error) {
	if !provider.withholding.Any() {
		return spec, nil
	}
	spec, _, err := provider.withholding.Query(spec, provider.uiColumns())
	return spec, err
}

// aggregateReads are the fields and conditions a grouped query reads.
func aggregateReads(spec model.AggregateSpec) (fields []string, conditions []model.Filter) {
	fields = append(append(fields, spec.Dimensions...), spec.Spans...)
	conditions = append(conditions, spec.Filters...)
	for _, measure := range spec.Measures {
		fields = append(fields, measure.Column, measure.Denominator, measure.TimeColumn)
		if measure.When != nil {
			conditions = append(conditions, *measure.When)
		}
	}
	return fields, conditions
}

// pivotReads are the same of a pivot.
func pivotReads(spec model.PivotSpec) (fields []string, conditions []model.Filter) {
	fields, conditions = aggregateReads(model.AggregateSpec{Dimensions: append(append([]string{}, spec.Rows...), spec.Columns...), Measures: spec.Measures, Filters: append(append([]model.Filter{}, spec.Filters...), spec.PivotFilters...)})
	if small := spec.HideSmall; small != nil {
		fields = append(append(append(fields, small.Of), small.Rows...), small.Columns...)
	}
	return fields, conditions
}

// qualifySource finds the database and schema of a configured source named
// without them, as the session would read it, so its rules are found.
func (provider *Provider) qualifySource(ctx context.Context) error {
	if provider.sourceMetadata.Identifier != "" {
		return nil
	}
	var database, schema sql.NullString
	if err := provider.db.QueryRowContext(ctx, "SELECT CURRENT_DATABASE(), CURRENT_SCHEMA()").Scan(&database, &schema); err != nil {
		return fmt.Errorf("find the database and schema of SNOWFLAKE_SOURCE: %w", err)
	}
	parts := splitSnowflakeIdentifier(provider.source)
	name := func(index int, fallback string) string {
		if index >= 0 {
			return unquoteSnowflakeIdentifier(parts[index])
		}
		return fallback
	}
	current := database.String
	if configured := unquoteSnowflakeIdentifier(provider.database); configured != "" {
		current = configured
	}
	currentSchema := schema.String
	if configured := unquoteSnowflakeIdentifier(provider.schema); configured != "" {
		currentSchema = configured
	}
	metadata := provider.sourceMetadata
	metadata.Database, metadata.Schema, metadata.Table = name(len(parts)-3, current), name(len(parts)-2, currentSchema), name(len(parts)-1, "")
	metadata.Identifier = qualifiedSourceIdentifier(metadata.Database, metadata.Schema, metadata.Table)
	if metadata.Identifier == "" {
		return errors.New("SNOWFLAKE_SOURCE needs its database and schema: name it in three parts, or set SNOWFLAKE_DATABASE and SNOWFLAKE_SCHEMA")
	}
	provider.sourceMetadata = metadata
	return nil
}
