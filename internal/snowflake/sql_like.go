package snowflake

import "strings"

// likeEscape is the ESCAPE character for LIKE patterns built from user text.
// "!" needs no special handling inside a Snowflake string literal, unlike a
// backslash.
const likeEscape = "!"

var likeEscaper = strings.NewReplacer(likeEscape, likeEscape+likeEscape, "%", likeEscape+"%", "_", likeEscape+"_")

// escapeLike makes user text match literally inside a LIKE or ILIKE pattern, so
// searching for "50%" or "a_b" does not behave as a wildcard.
func escapeLike(value string) string {
	return likeEscaper.Replace(value)
}

// likePattern builds the pattern expression for one placeholder. The bound
// value must be passed through escapeLike.
func likePattern(operator string) string {
	switch operator {
	case "contains", "not_contains":
		return "'%' || ? || '%'"
	case "starts_with":
		return "? || '%'"
	case "ends_with":
		return "'%' || ?"
	default: // equals, not_equals
		return "?"
	}
}

// ilikePredicate returns a case-insensitive pattern predicate for a SQL
// expression with a single escaped placeholder.
func ilikePredicate(expression, operator string) string {
	keyword := "ILIKE"
	if operator == "not_equals" || operator == "not_contains" {
		keyword = "NOT ILIKE"
	}
	return "TO_VARCHAR(" + expression + ") " + keyword + " (" + likePattern(operator) + ") ESCAPE '" + likeEscape + "'"
}

// searchPredicateSQL is the search-box clause used by every query that
// supports it: an emptiness check OR-ed with one pattern match per column.
// It needs searchArgs(search, len(columns)).
func searchPredicateSQL(columns []snowflakeColumn) string {
	if len(columns) == 0 {
		return "(? = '')"
	}
	predicates := make([]string, len(columns))
	for index, column := range columns {
		predicates[index] = ilikePredicate(quoteSnowflakeIdentifier(column.name), "contains")
	}
	return "(? = '' OR " + strings.Join(predicates, " OR ") + ")"
}

// searchArgs returns the bound values for searchPredicateSQL: the emptiness
// check followed by one escaped pattern value per search column.
func searchArgs(search string, columnCount int) []any {
	escaped := escapeLike(search)
	args := make([]any, columnCount+1)
	for index := range args {
		args[index] = escaped
	}
	return args
}
