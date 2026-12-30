package model

import (
	"context"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/willyg42/gridline/internal/formula"
)

// A table rule restricts a column of a source table for everyone who reads it
// through Gridline, in every workbook. The server keeps the rules and applies
// them, never the browser. They govern Gridline only: Snowflake itself still
// gives the column to anyone its own grants and policies allow.

// TableRuleChange is one change to the rules: a column restricted, or no
// longer. The changes are only ever added to, and the latest one of a column
// stands, so they are also their own history.
type TableRuleChange struct {
	Source string `json:"source"`
	Column string `json:"column"`
	// Label is the column's name as people see it when the rule was made.
	Label      string    `json:"label,omitempty"`
	Restricted bool      `json:"restricted"`
	By         string    `json:"by"`
	At         time.Time `json:"at"`
}

// TableRuleRepository keeps the changes. It is append-only, so several
// instances can share one.
type TableRuleRepository interface {
	Changes(ctx context.Context) ([]TableRuleChange, error)
	Append(ctx context.Context, change TableRuleChange) error
}

// WithheldColumn is a column the rules keep out of every answer.
type WithheldColumn struct {
	Key   string
	Label string
}

// TableRules answers which columns of a source are restricted now. An error
// means the rules are not known, and nothing of the table may be read.
type TableRules interface {
	Withheld(source string) ([]WithheldColumn, error)
}

// Withholding are the restricted columns of one table, ready to check a
// request against. The zero value withholds nothing.
type Withholding struct {
	columns []WithheldColumn
	// names are every way a formula or a request may name one, and the
	// calculated columns built from one, by the plain form of the name.
	names map[string]string
}

// WithholdingOf are the restrictions of source under rules (nil for none).
func WithholdingOf(rules TableRules, source string) (Withholding, error) {
	if rules == nil {
		return Withholding{}, nil
	}
	columns, err := rules.Withheld(source)
	if err != nil {
		return Withholding{}, ShownError{Message: "The table's rules could not be read, so nothing was read from it. Try again shortly"}
	}
	return NewWithholding(columns), nil
}

// NewWithholding withholds these columns.
func NewWithholding(columns []WithheldColumn) Withholding {
	w := Withholding{columns: columns}
	if len(columns) == 0 {
		return w
	}
	w.names = map[string]string{}
	for _, column := range columns {
		shown := column.Label
		if shown == "" {
			shown = column.Key
		}
		for _, name := range []string{column.Key, column.Label} {
			if plain := plainColumnName(name); plain != "" {
				w.names[plain] = shown
			}
		}
	}
	return w
}

// Any says whether anything is withheld.
func (w Withholding) Any() bool { return len(w.columns) > 0 }

// plainColumnName is a name with only its letters and digits, lower case, so
// "Target sales" and TARGET_SALES are the same column.
func plainColumnName(name string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, name)
}

// Restricts says whether the column (or the date part of it, as a pivot groups
// it) is withheld.
func (w Withholding) Restricts(field string) bool {
	_, found := w.named(field)
	return found
}

func (w Withholding) named(field string) (string, bool) {
	if len(w.names) == 0 || strings.TrimSpace(field) == "" {
		return "", false
	}
	base, _ := SplitDimension(field)
	for _, candidate := range []string{field, base} {
		if shown, found := w.names[plainColumnName(candidate)]; found {
			return shown, true
		}
	}
	return "", false
}

// Refusal is the error for a request that reads a withheld column.
func Refusal(label string) error {
	return ShownError{Message: label + " is restricted for this table, for everyone, so it cannot be read through Gridline"}
}

// Check refuses any of the fields that is withheld.
func (w Withholding) Check(fields ...string) error {
	for _, field := range fields {
		if shown, found := w.named(field); found {
			return Refusal(shown)
		}
	}
	return nil
}

// CheckFilters refuses a condition on a withheld column, which would tell
// about its values.
func (w Withholding) CheckFilters(filters []Filter) error {
	for _, filter := range filters {
		if err := w.Check(filter.Column); err != nil {
			return err
		}
	}
	return nil
}

// Keep are the keys that are not withheld.
func (w Withholding) Keep(keys []string) []string {
	if !w.Any() {
		return keys
	}
	return slices.DeleteFunc(slices.Clone(keys), w.Restricts)
}

// KeepColumns are the columns that are not withheld.
func (w Withholding) KeepColumns(columns []Column) []Column {
	if !w.Any() {
		return columns
	}
	return slices.DeleteFunc(slices.Clone(columns), func(column Column) bool { return w.Restricts(column.Key) })
}

// Calculated takes out the calculated columns built from a withheld one,
// directly or through others, and gives a Withholding that also refuses them,
// so that a sort or filter cannot read one either.
func (w Withholding) Calculated(specs []CalculatedColumnSpec) ([]CalculatedColumnSpec, Withholding) {
	if !w.Any() || len(specs) == 0 {
		return specs, w
	}
	names := make(map[string]string, len(w.names))
	for name, shown := range w.names {
		names[name] = shown
	}
	out := Withholding{columns: w.columns, names: names}
	taken := make([]bool, len(specs))
	for again := true; again; {
		again = false
		for index, spec := range specs {
			if taken[index] {
				continue
			}
			for _, reference := range referencedNames(spec.Expression) {
				shown, found := out.named(reference)
				if !found {
					continue
				}
				taken[index], again = true, true
				for _, name := range []string{spec.Key, spec.Name} {
					if plain := plainColumnName(name); plain != "" {
						names[plain] = shown
					}
				}
				break
			}
		}
	}
	kept := make([]CalculatedColumnSpec, 0, len(specs))
	for index, spec := range specs {
		if !taken[index] {
			kept = append(kept, spec)
		}
	}
	return kept, out
}

// referencedNames are the columns a formula names, and every bracketed or
// lookup name in it, too many rather than too few.
func referencedNames(expression string) []string {
	var out []string
	for rest := expression; ; {
		open := strings.IndexByte(rest, '[')
		if open < 0 {
			break
		}
		closing := strings.IndexByte(rest[open:], ']')
		if closing < 0 {
			break
		}
		out = append(out, rest[open+1:open+closing])
		rest = rest[open+closing+1:]
	}
	if node, err := formula.Parse(expression); err == nil {
		var walk func(*formula.Node)
		walk = func(node *formula.Node) {
			if node == nil {
				return
			}
			if node.Kind == "reference" {
				out = append(out, node.Value)
			}
			for _, child := range node.Children {
				walk(child)
			}
		}
		walk(node)
	}
	return out
}

// Query applies the restrictions to a query definition: withheld columns and
// what is built from them are left out of what it shows and searches, and a
// sort or filter on one is refused. columns are the table's own, for a
// definition that lists none (meaning all of them).
func (w Withholding) Query(spec QuerySpec, columns []Column) (QuerySpec, Withholding, error) {
	if !w.Any() {
		return spec, w, nil
	}
	calculated, w := w.Calculated(spec.CalculatedColumns)
	listed := spec.Columns
	if len(listed) == 0 {
		for _, column := range columns {
			listed = append(listed, column.Key)
		}
		for _, column := range spec.CalculatedColumns {
			listed = append(listed, column.Key)
		}
	}
	spec.CalculatedColumns = calculated
	spec.Columns = w.Keep(listed)
	if len(listed) > 0 && len(spec.Columns) == 0 {
		return spec, w, ShownError{Message: "Every column of this view is restricted for this table, so there is nothing to show"}
	}
	if err := w.Check(spec.Sort); err != nil {
		return spec, w, err
	}
	for _, key := range spec.ThenBy {
		if err := w.Check(key.Column); err != nil {
			return spec, w, err
		}
	}
	if err := w.CheckFilters(spec.Filters); err != nil {
		return spec, w, err
	}
	spec.SearchColumns = w.Search(spec.SearchColumns)
	return spec, w, nil
}

// noSearchColumn names no column, so that a search of only withheld columns
// matches nothing rather than falling back to the table's own.
const noSearchColumn = "__gridline_no_column__"

// Search is the columns a search may look in among those asked for.
func (w Withholding) Search(requested []string) []string {
	if !w.Any() || len(requested) == 0 {
		return requested
	}
	if kept := w.Keep(requested); len(kept) > 0 {
		return kept
	}
	return []string{noSearchColumn}
}

// Governable is a provider that can keep to table rules. GovernedBy gives it
// back (or a copy of it) doing so.
type Governable interface {
	GovernedBy(rules TableRules) TableProvider
}
