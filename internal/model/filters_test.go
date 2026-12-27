package model

import (
	"reflect"
	"strings"
	"testing"
)

func TestSplitFilterListTrimsAndDropsEmpties(t *testing.T) {
	got := SplitFilterList(" a, b ,, c ,")
	if !reflect.DeepEqual(got, []string{"a", "b", "c"}) {
		t.Fatalf("got %v", got)
	}
	if got := SplitFilterList("  "); len(got) != 0 {
		t.Fatalf("blank text should list nothing, got %v", got)
	}
}

func TestFilterListKeepsTickedValuesWholeAndReportsBlanks(t *testing.T) {
	values, blank := FilterList(Filter{Values: []string{"West, North", "", "East"}})
	if !reflect.DeepEqual(values, []string{"West, North", "East"}) || !blank {
		t.Fatalf("ticked values keep their commas and an empty entry means blank cells: %v %v", values, blank)
	}
	values, blank = FilterList(Filter{Value: "West, East"})
	if !reflect.DeepEqual(values, []string{"West", "East"}) || blank {
		t.Fatalf("an older comma-separated value splits: %v %v", values, blank)
	}
}

func TestFilterGroupDefaults(t *testing.T) {
	if NormalizedFilterGroup(Filter{Group: "  "}) != "group-1" || NormalizedFilterGroup(Filter{Group: " group-2 "}) != "group-2" {
		t.Fatal("a blank group is group-1 and others are trimmed")
	}
	if NormalizedFilterGroupLogic(Filter{}) != "and" || NormalizedFilterGroupLogic(Filter{GroupLogic: " OR "}) != "or" {
		t.Fatal("logic defaults to and and is lower-cased")
	}
	if !FilterUsesRange("between") || !FilterUsesRange("not_between") || FilterUsesRange("equals") {
		t.Fatal("only between and not_between take two values")
	}
}

func TestValidateFilterRejectsOperatorsThatDoNotFitTheColumn(t *testing.T) {
	text := Column{Key: "region", Type: "text"}
	number := Column{Key: "sales", Type: "number"}
	date := Column{Key: "day", Type: "date"}
	cases := []struct {
		name   string
		column Column
		filter Filter
		want   string
	}{
		{"text cannot be greater than", text, Filter{Operator: "greater_than", Value: "1"}, "not valid"},
		{"numbers cannot contain", number, Filter{Operator: "contains", Value: "1"}, "not valid"},
		{"dates cannot start with", date, Filter{Operator: "starts_with", Value: "2026"}, "not valid"},
		{"unknown column type has no operators", Column{Key: "x", Type: "mystery"}, Filter{Operator: "equals", Value: "1"}, "not valid"},
		{"numbers must be numeric", number, Filter{Operator: "equals", Value: "abc"}, "numeric"},
		{"a range needs a numeric second value", number, Filter{Operator: "between", Value: "1", ValueTo: "x"}, "second filter value"},
		{"a list of numbers must all be numeric", number, Filter{Operator: "in_list", Values: []string{"1", "two"}}, "numeric"},
		{"dates must use the fixed format", date, Filter{Operator: "equals", Value: "12/20/2026"}, "YYYY-MM-DD"},
		{"a date range needs a valid second date", date, Filter{Operator: "between", Value: "2026-01-01", ValueTo: "soon"}, "YYYY-MM-DD"},
		{"an empty list is refused", text, Filter{Operator: "in_list"}, "between 1 and"},
		{"last N days is bounded below", date, Filter{Operator: "last_n_days", Value: "0"}, "between 1 and 3650"},
		{"last N days is bounded above", date, Filter{Operator: "last_n_days", Value: "3651"}, "between 1 and 3650"},
		{"last N weeks is bounded above", date, Filter{Operator: "last_n_weeks", Value: "521"}, "between 1 and 520"},
		{"last N months is bounded above", date, Filter{Operator: "last_n_months", Value: "121"}, "between 1 and 120"},
		{"last N months takes a number only", date, Filter{Operator: "last_n_months", Value: "2) OR (1=1"}, "between 1 and 120"},
		{"last N months is for dates", number, Filter{Operator: "last_n_months", Value: "2"}, "not valid"},
		{"last N days must be a number", date, Filter{Operator: "last_n_days", Value: "many"}, "between 1 and 3650"},
	}
	for _, test := range cases {
		err := ValidateFilter(test.column, test.filter)
		if err == nil || !strings.Contains(err.Error(), test.want) {
			t.Errorf("%s: expected an error containing %q, got %v", test.name, test.want, err)
		}
	}
}

func TestValidateFilterRefusesTooLongAList(t *testing.T) {
	values := make([]string, MaximumListValues+1)
	for index := range values {
		values[index] = "v"
	}
	if err := ValidateFilter(Column{Key: "region", Type: "text"}, Filter{Operator: "in_list", Values: values}); err == nil {
		t.Fatal("a list over the maximum should be refused")
	}
	if err := ValidateFilter(Column{Key: "region", Type: "text"}, Filter{Operator: "in_list", Values: values[:MaximumListValues]}); err != nil {
		t.Fatalf("a list at the maximum is fine: %v", err)
	}
}

func TestValidateFilterAcceptsGoodConditions(t *testing.T) {
	number := Column{Key: "sales", Type: "currency"}
	date := Column{Key: "day", Type: "date"}
	good := []struct {
		column Column
		filter Filter
	}{
		{Column{Key: "region", Type: "text"}, Filter{Operator: "contains", Value: "est"}},
		{Column{Key: "region", Type: "status"}, Filter{Operator: "in_list", Values: []string{""}}},
		{number, Filter{Operator: "between", Value: "1.5", ValueTo: "9"}},
		{number, Filter{Operator: "in_list", Value: "1, 2, 3"}},
		{date, Filter{Operator: "on_or_after", Value: "2026-12-20"}},
		{date, Filter{Operator: "today"}},
		{date, Filter{Operator: "this_week"}},
		{date, Filter{Operator: "last_n_days", Value: "30"}},
		{date, Filter{Operator: "last_n_weeks", Value: "4"}},
		{date, Filter{Operator: "last_n_months", Value: "2"}},
		{number, Filter{Operator: "is_blank"}},
	}
	for _, test := range good {
		if err := ValidateFilter(test.column, test.filter); err != nil {
			t.Errorf("%s %s should be accepted: %v", test.column.Type, test.filter.Operator, err)
		}
	}
}
