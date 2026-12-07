package desktop

import (
	"path/filepath"
	"testing"
)

func TestWorkbookFileTypeIsRegisteredByTheCopyLaunchedLast(t *testing.T) {
	temp := t.TempDir()
	installed := filepath.Join(filepath.Dir(temp), "Apps", "Gridline", "gridline-desktop.exe")
	older := filepath.Join(filepath.Dir(temp), "Old", "gridline-desktop.exe")
	cases := []struct {
		name       string
		registered string
		executable string
		want       bool
	}{
		{"nothing registered yet", "", installed, true},
		{"already registered", workbookOpenCommand(installed), installed, false},
		{"another copy registered", workbookOpenCommand(older), installed, true},
		{"a temporary build", "", filepath.Join(temp, "go-build1", "exe", "gridline.exe"), false},
		{"no executable path", "", "", false},
	}
	for _, c := range cases {
		if got := shouldRegisterWorkbookFileType(c.registered, c.executable, temp); got != c.want {
			t.Errorf("%s: got %v, want %v", c.name, got, c.want)
		}
	}
}

func TestWorkbookOpenCommandQuotesThePaths(t *testing.T) {
	got := workbookOpenCommand(`C:\Program Files\Gridline\gridline-desktop.exe`)
	if got != `"C:\Program Files\Gridline\gridline-desktop.exe" "%1"` {
		t.Fatalf("command = %s", got)
	}
}
