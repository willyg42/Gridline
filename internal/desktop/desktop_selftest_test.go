package desktop

import (
	"strings"
	"testing"
)

func TestDesktopSelfTestPassesOnlyWhenEveryCheckPasses(t *testing.T) {
	all := `{"checks":{"page":true,"api":true,"rows":true,"bridge":true,"desktopUI":true}}`
	if err := judgeDesktopSelfTest(all, desktopSelfTestChecks); err != nil {
		t.Fatalf("every check passed, got %v", err)
	}
	cases := map[string]string{
		`{"checks":{"page":true,"api":true,"rows":false,"bridge":true,"desktopUI":true}}`:                 "rows",
		`{"checks":{"page":true,"api":true,"rows":true}}`:                                                 "bridge, desktopUI",
		`{"checks":{"page":true,"api":true,"rows":true,"bridge":true,"desktopUI":true},"problem":"boom"}`: "boom",
		`not json`: "unreadable",
	}
	for raw, want := range cases {
		err := judgeDesktopSelfTest(raw, desktopSelfTestChecks)
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: want an error mentioning %q, got %v", raw, want, err)
		}
	}
}

func TestDesktopSelfTestWithAFileRequiresTheFileToOpen(t *testing.T) {
	opened := `{"checks":{"page":true,"api":true,"openedFile":true,"bridge":true}}`
	if err := judgeDesktopSelfTest(opened, desktopSelfTestFileChecks); err != nil {
		t.Fatalf("every check passed, got %v", err)
	}
	notOpened := `{"checks":{"page":true,"api":true,"openedFile":false,"bridge":true}}`
	if err := judgeDesktopSelfTest(notOpened, desktopSelfTestFileChecks); err == nil || !strings.Contains(err.Error(), "openedFile") {
		t.Fatalf("want openedFile to fail, got %v", err)
	}
}

func TestDesktopSelfTestScriptReportsEveryCheck(t *testing.T) {
	for _, name := range append(append([]string{}, desktopSelfTestChecks...), desktopSelfTestFileChecks...) {
		if !strings.Contains(desktopSelfTestScript, "checks."+name+" =") {
			t.Errorf("the page script never sets check %q", name)
		}
	}
}
