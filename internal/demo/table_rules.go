package demo

import (
	"context"
	"slices"
	"strconv"

	"github.com/willyg42/gridline/internal/model"
)

// The demo keeps to the table rules as the Snowflake provider does: a request
// is checked against them before anything reads the table, and what a reply
// lists of the table leaves the withheld columns out.

// GovernedBy is the demo read under the table rules.
func (provider Provider) GovernedBy(rules model.TableRules) model.TableProvider {
	provider.Rules = rules
	return provider
}

func (provider Provider) withholding(source string) (model.Withholding, error) {
	if source == "" {
		source = restaurantSource.Identifier
	}
	return model.WithholdingOf(provider.Rules, source)
}

// ruled is a query definition as the rules leave it. columns are the table's.
func (provider Provider) ruled(spec model.QuerySpec) (model.QuerySpec, model.Withholding, error) {
	w, err := provider.withholding(spec.Source)
	if err != nil || !w.Any() {
		return spec, w, err
	}
	t, err := tableIn(spec.Source, nil)
	if err != nil {
		return spec, w, err
	}
	if spec.Search != "" && len(spec.SearchColumns) == 0 {
		spec.SearchColumns = t.columnKeys()
	}
	return w.Query(spec, t.columns)
}

// ruledSummary is what a request that groups or counts rows may read: its
// calculated columns without those built from a withheld one, and its search
// without them. fields are the columns it names, filters its conditions.
func (provider Provider) ruledSummary(source string, calculated []model.CalculatedColumnSpec, search string, searchColumns []string, filters []model.Filter, fields ...string) ([]model.CalculatedColumnSpec, []string, model.Withholding, error) {
	w, err := provider.withholding(source)
	if err != nil || !w.Any() {
		return calculated, searchColumns, w, err
	}
	calculated, w = w.Calculated(calculated)
	if err := w.Check(fields...); err != nil {
		return calculated, searchColumns, w, err
	}
	if err := w.CheckFilters(filters); err != nil {
		return calculated, searchColumns, w, err
	}
	if search != "" && len(searchColumns) == 0 {
		t, err := tableIn(source, nil)
		if err != nil {
			return calculated, searchColumns, w, err
		}
		searchColumns = t.columnKeys()
	}
	return calculated, w.Search(searchColumns), w, nil
}

// withoutWithheld takes the withheld columns out of what a page lists. The
// row IDs of a withheld key column are numbered instead.
func withoutWithheld(page model.QueryPage, w model.Withholding) model.QueryPage {
	if !w.Any() {
		return page
	}
	page.Columns, page.AvailableColumns = w.KeepColumns(page.Columns), w.KeepColumns(page.AvailableColumns)
	page.DefaultSearchColumns = w.Keep(page.DefaultSearchColumns)
	if slices.ContainsFunc(page.UniqueKey, w.Restricts) {
		page.UniqueKey = nil
		for index := range page.RowIDs {
			page.RowIDs[index] = strconv.FormatInt(page.StartRow+int64(index), 10) + "-" + page.QueryID
		}
	}
	return page
}

// Query is a page of the table.
func (provider Provider) Query(ctx context.Context, spec model.QuerySpec) (model.QueryPage, error) {
	spec, w, err := provider.ruled(spec)
	if err != nil {
		return model.QueryPage{}, err
	}
	page, err := provider.query(ctx, spec)
	return withoutWithheld(page, w), err
}

// QueryAt is the page at an offset.
func (provider Provider) QueryAt(ctx context.Context, spec model.QuerySpec, offset int64) (model.QueryPage, error) {
	spec, w, err := provider.ruled(spec)
	if err != nil {
		return model.QueryPage{}, err
	}
	page, err := provider.queryAt(ctx, spec, offset)
	return withoutWithheld(page, w), err
}
