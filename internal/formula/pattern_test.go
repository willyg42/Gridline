package formula

import (
	"strings"
	"testing"
)

func textNode(value string) *Node { return &Node{Kind: "string", Value: value} }

// The same patterns are refused in web/text-pattern.test.js.
func TestAPatternIsOneCellsAndTheWarehouseReadAlike(t *testing.T) {
	for _, pattern := range []string{"", "(", ")", "a)", "[", "[]", "[z-a]", "[a[b]", "[\\w-.]", "*a", "a**", "a+?", "a{", "a{2,1}", "a{101}", "^*", "\\", "\\1", "\\q", "(?:a)", "(?=a)", "((((((((((a))))))))))", "((a{50}){50}){50}", strings.Repeat("a", 201)} {
		if _, err := ReadPattern("REGEXMATCH", textNode(pattern)); err == nil || !strings.Contains(err.Error(), "REGEXMATCH") {
			t.Errorf("%q: %v", pattern, err)
		}
	}
	for _, pattern := range []string{"^[A-Z]+-\\d+$", "utm_source=([^&]*)", "[\\]-]", "[-a]", "a{2}b{2,}c{0,3}", "(a|b|)*", "\\bs\\w{2}\\b", "[\\d.]+\\$", "é+😀", "(a+)+b"} {
		if _, err := ReadPattern("REGEXMATCH", textNode(pattern)); err != nil {
			t.Errorf("%q: %v", pattern, err)
		}
	}
	if _, err := ReadPattern("REGEXMATCH", &Node{Kind: "column", Value: "Region"}); err == nil {
		t.Error("a column's values are not patterns")
	}
}

func TestAReplacementNamesItsGroups(t *testing.T) {
	parts, err := ReadReplacement(textNode("$2\\-$$$1 $"), 2)
	if err != nil || len(parts) != 4 || parts[0].Group != 2 || parts[1].Text != "\\-$" || parts[2].Group != 1 || parts[3].Text != " $" {
		t.Errorf("%+v, %v", parts, err)
	}
	for _, bad := range []string{"$3", "$0", strings.Repeat("a", 501)} {
		if _, err := ReadReplacement(textNode(bad), 2); err == nil {
			t.Errorf("%q is refused", bad)
		}
	}
}
