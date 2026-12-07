package main

import (
	"strings"
	"testing"
)

func TestDesktopSelfTestPassesOnlyWhenEveryCheckPasses(t *testing.T) {
	all := `{"checks":{"page":true,"api":true,"rows":true,"bridge":true,"desktopUI":true}}`
	if err := judgeDesktopSelfTest(all); err != nil {
		t.Fatalf("every check passed, got %v", err)
	}
	cases := map[string]string{
		`{"checks":{"page":true,"api":true,"rows":false,"bridge":true,"desktopUI":true}}`:                 "rows",
		`{"checks":{"page":true,"api":true,"rows":true}}`:                                                 "bridge, desktopUI",
		`{"checks":{"page":true,"api":true,"rows":true,"bridge":true,"desktopUI":true},"problem":"boom"}`: "boom",
		`not json`: "unreadable",
	}
	for raw, want := range cases {
		err := judgeDesktopSelfTest(raw)
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: want an error mentioning %q, got %v", raw, want, err)
		}
	}
}

func TestDesktopSelfTestScriptReportsEveryCheck(t *testing.T) {
	for _, name := range desktopSelfTestChecks {
		if !strings.Contains(desktopSelfTestScript, "checks."+name+" =") {
			t.Errorf("the page script never sets check %q", name)
		}
	}
}
