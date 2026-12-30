package signin

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// Every test here writes to a temporary folder: none may touch the place the
// system starts programs from.

func TestEachSystemsEntryStartsTheProgramItNames(t *testing.T) {
	programs := map[string][]string{
		"windows": {`C:\Program Files\Grid line\gridline.exe`, `D:\a&b\%TEMP%\gridline.exe`},
		"darwin":  {`/Applications/Grid <line> & co.app/Contents/MacOS/Gridline`},
		"linux":   {`/opt/grid line/gridline`, "/home/a/50% \"off\" $HOME `x` \\ y/gridline"},
	}
	for system, paths := range programs {
		for _, program := range paths {
			entry := folderEntry{dir: filepath.Join(t.TempDir(), "autostart"), format: formats[system]}
			if status, err := entry.Status(); err != nil || status.Found {
				t.Fatalf("%s starts with none: %+v %v", system, status, err)
			}
			if err := entry.TurnOn(program); err != nil {
				t.Fatal(err)
			}
			content, _ := os.ReadFile(entry.path())
			if !strings.Contains(string(content), BackgroundFlag) {
				t.Fatalf("%s starts it in the background: %s", system, content)
			}
			if status, err := entry.Status(); err != nil || !status.Found || status.Program != program || status.Disabled {
				t.Fatalf("%s: %q read back as %+v, %v\n%s", system, program, status, err, content)
			}
			if err := entry.TurnOff(); err != nil {
				t.Fatal(err)
			}
			if err := entry.TurnOff(); err != nil {
				t.Fatalf("turning it off twice is no error: %v", err)
			}
			if left, _ := os.ReadDir(entry.dir); len(left) != 0 {
				t.Fatalf("%s leaves %v behind", system, left)
			}
		}
	}
}

func TestEntriesAreQuoted(t *testing.T) {
	if command, _ := windowsCommand(`C:\Program Files\gridline.exe`); command != `"C:\Program Files\gridline.exe" -background` {
		t.Fatalf("command = %s", command)
	}
	if entry, _ := desktopEntry(`/a b/$x`); !strings.Contains(entry, `Exec="/a b/\\$x" -background`) {
		t.Fatalf("entry = %s", entry)
	}
	for system, format := range formats {
		if _, err := format.render("/a\nExec=/bin/other"); err == nil {
			t.Fatalf("%s takes no path with a line break", system)
		}
	}
	if _, err := windowsCommand(`C:\a" b`); err == nil {
		t.Fatal("a quote in a path is refused")
	}
	if _, err := windowsCommand(`C:\` + strings.Repeat("a", 260)); err == nil {
		t.Fatal("Windows starts no command that long")
	}
}

func TestAnEntryTurnedOffInTheDesktopsSettings(t *testing.T) {
	for _, line := range []string{"Hidden=true", "X-GNOME-Autostart-enabled=false"} {
		if program, disabled := desktopEntryProgram("[Desktop Entry]\nExec=/opt/gridline -background\n" + line + "\n"); program != "/opt/gridline" || !disabled {
			t.Fatalf("%s: %q %v", line, program, disabled)
		}
	}
}

func TestTemporaryPrograms(t *testing.T) {
	if !Temporary(filepath.Join(t.TempDir(), "gridline")) {
		t.Fatal("the temporary folder is emptied")
	}
	for path, want := range map[string]bool{
		"/home/ana/.cache/go-build/ab/abc-d/gridline":                   true,
		"/private/var/folders/x/AppTranslocation/1/d/Gridline.app/Grid": true,
		"/opt/gridline/gridline":                                        false,
	} {
		if Temporary(filepath.FromSlash(path)) != want {
			t.Fatalf("%s: want temporary %v", path, want)
		}
	}
}

func TestTheStandInFolderIsUsedInPlaceOfTheSystems(t *testing.T) {
	if _, ok := formats[runtime.GOOS]; !ok {
		t.Skip("no entry on this system")
	}
	dir := t.TempDir()
	t.Setenv(FolderEnv, dir)
	registrar, pretend := ForThisComputer()
	if !pretend {
		t.Fatal("the folder stands in")
	}
	if err := registrar.TurnOn("/opt/gridline"); err != nil {
		t.Fatal(err)
	}
	if files, _ := os.ReadDir(dir); len(files) != 1 {
		t.Fatalf("written to the folder only: %v", files)
	}
}

func TestSameProgram(t *testing.T) {
	path := filepath.Join(t.TempDir(), "gridline")
	if err := os.WriteFile(path, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if !SameProgram(path, filepath.Join(filepath.Dir(path), ".", "gridline")) || SameProgram(path, path+"2") {
		t.Fatal("paths are compared by the file they name")
	}
}
