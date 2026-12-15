package snowflake

import (
	"reflect"
	"testing"

	"github.com/willyg42/gridline/internal/model"
)

func TestListPredicateKeepsValuesWholeAndMatchesBlanks(t *testing.T) {
	sql, args, err := listPredicate("text", `"Name"`, nil, model.Filter{Operator: "in_list", Values: []string{"Smith, John", "", "Lee"}})
	if err != nil || sql != `(LOWER(TO_VARCHAR("Name")) IN (?, ?) OR COALESCE(TO_VARCHAR("Name"), '') = '')` || !reflect.DeepEqual(args, []any{"smith, john", "lee"}) {
		t.Fatalf("%s %#v %v", sql, args, err)
	}
	// A calculated column has placeholders of its own, bound at each appearance.
	sql, args, err = listPredicate("number", "(a + ?)", []any{1}, model.Filter{Operator: "in_list", Values: []string{"2", ""}})
	if err != nil || sql != `(TO_DOUBLE((a + ?)) IN (TO_DOUBLE(?)) OR COALESCE(TO_VARCHAR((a + ?)), '') = '')` || !reflect.DeepEqual(args, []any{1, "2", 1}) {
		t.Fatalf("%s %#v %v", sql, args, err)
	}
}
