package desktop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func writeTemp(t *testing.T, dir, name string) string {
	t.Helper()
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte(`{"version":3}`), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestRecentWorkbooksKeepNewestFirstAndBounded(t *testing.T) {
	dir := t.TempDir()
	recent := newRecentWorkbooks("")
	var paths []string
	for i := 0; i < maximumRecentWorkbooks+3; i++ {
		path := writeTemp(t, dir, string(rune('a'+i))+".gridline")
		paths = append(paths, path)
		recent.record(path)
	}
	recent.record(paths[5]) // saving again moves it to the front without duplicating
	list := recent.list()
	if len(list) != maximumRecentWorkbooks || list[0] != paths[5] {
		t.Fatalf("list = %v", list)
	}
	seen := map[string]bool{}
	for _, path := range list {
		if seen[path] {
			t.Fatalf("duplicate %s", path)
		}
		seen[path] = true
	}
}

func TestRecentWorkbooksPersistAndDropMissingFiles(t *testing.T) {
	dir := t.TempDir()
	storage := filepath.Join(dir, "config", "recent.json")
	kept := writeTemp(t, dir, "kept.gridline")
	gone := writeTemp(t, dir, "gone.gridline")
	first := newRecentWorkbooks(storage)
	first.record(kept)
	first.record(gone)
	os.Remove(gone)
	second := newRecentWorkbooks(storage)
	if list := second.list(); len(list) != 1 || list[0] != kept {
		t.Fatalf("list = %v", list)
	}
	if second.currentPath() != "" {
		t.Fatal("a new window must not be bound to a file")
	}
	data, _ := os.ReadFile(storage)
	if strings.Contains(string(data), "gone") {
		t.Fatalf("missing file kept in storage: %s", data)
	}
}

func TestAutosaveWritesOnlyToTheBoundFile(t *testing.T) {
	dir := t.TempDir()
	recent := newRecentWorkbooks("")
	if path, err := recent.autosave("x"); path != "" || err != nil {
		t.Fatalf("unbound autosave = %q, %v", path, err)
	}
	target := writeTemp(t, dir, "plan.gridline")
	recent.record(target)
	if _, err := recent.autosave(`{"version":3,"changed":true}`); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(target)
	if !strings.Contains(string(data), "changed") {
		t.Fatalf("file = %s", data)
	}
}

func TestNewWorkbookStopsAutosavingToTheOldFile(t *testing.T) {
	dir := t.TempDir()
	recent := newRecentWorkbooks("")
	target := writeTemp(t, dir, "plan.gridline")
	recent.record(target)
	recent.unbind()
	if path, err := recent.autosave(`{"blank":true}`); path != "" || err != nil {
		t.Fatalf("autosave after unbind = %q, %v", path, err)
	}
	data, _ := os.ReadFile(target)
	if strings.Contains(string(data), "blank") {
		t.Fatalf("old file was overwritten: %s", data)
	}
	if len(recent.list()) != 1 {
		t.Fatalf("the old file should stay in Recent: %v", recent.list())
	}
}

func TestOpenedFileIsBoundOnlyAfterConfirmation(t *testing.T) {
	dir := t.TempDir()
	recent := newRecentWorkbooks("")
	current := writeTemp(t, dir, "current.gridline")
	other := writeTemp(t, dir, "other.gridline")
	recent.record(other)
	recent.record(current)
	opened, err := recent.openRecent(other)
	if err != nil || opened["name"] != "other.gridline" {
		t.Fatalf("opened = %v, %v", opened, err)
	}
	if recent.currentPath() != current {
		t.Fatal("offering a file must not rebind autosave")
	}
	// "Save changes?" may save the current workbook to a new file before the open goes ahead.
	saved := writeTemp(t, dir, "saved first.gridline")
	recent.record(saved)
	if recent.currentPath() != saved {
		t.Fatal("saving binds the saved file")
	}
	if _, err := recent.bindOffered(); err != nil || recent.currentPath() != other {
		t.Fatalf("bound = %q, %v", recent.currentPath(), err)
	}
	if _, err := recent.bindOffered(); err == nil {
		t.Fatal("binding twice with nothing offered should fail")
	}
}

func TestDialogsStartInTheCurrentOrMostRecentFilesFolder(t *testing.T) {
	recent := newRecentWorkbooks("")
	if folder := recent.dialogFolder(); folder != "" {
		t.Fatalf("with no files the system should choose, got %q", folder)
	}
	older, newer, current := t.TempDir(), t.TempDir(), t.TempDir()
	recent.record(writeTemp(t, older, "older.gridline"))
	recent.record(writeTemp(t, newer, "newer.gridline"))
	recent.unbind()
	if folder := recent.dialogFolder(); folder != newer {
		t.Fatalf("without a bound file, the most recent file's folder: got %q, want %q", folder, newer)
	}
	recent.record(writeTemp(t, current, "current.gridline"))
	recent.record(filepath.Join(newer, "newer.gridline")) // most recent again, but not bound
	recent.current = filepath.Join(current, "current.gridline")
	if folder := recent.dialogFolder(); folder != current {
		t.Fatalf("the bound file's folder comes first: got %q, want %q", folder, current)
	}
	if err := os.RemoveAll(current); err != nil {
		t.Fatal(err)
	}
	if folder := recent.dialogFolder(); folder != newer {
		t.Fatalf("a folder that no longer exists is skipped: got %q, want %q", folder, newer)
	}
}

func TestOpenRecentRefusesPathsOutsideTheList(t *testing.T) {
	dir := t.TempDir()
	recent := newRecentWorkbooks("")
	stranger := writeTemp(t, dir, "stranger.gridline")
	if _, err := recent.openRecent(stranger); err == nil {
		t.Fatal("a file that was never chosen must not be openable")
	}
}

func TestRevealArguments(t *testing.T) {
	name, args := revealArguments("windows", `C:\a\b.gridline`)
	if name != "explorer" || args[0] != `/select,C:\a\b.gridline` {
		t.Fatalf("windows = %s %v", name, args)
	}
	if name, args = revealArguments("darwin", "/a/b.gridline"); name != "open" || args[0] != "-R" {
		t.Fatalf("darwin = %s %v", name, args)
	}
	if name, args = revealArguments("linux", "/a/b.gridline"); name != "xdg-open" || args[0] != filepath.Dir("/a/b.gridline") {
		t.Fatalf("linux = %s %v", name, args)
	}
	if revealInFolder("") == nil {
		t.Fatal("revealing nothing should fail")
	}
}

func TestFileFromTheSystemIsOfferedOnceAndBoundOnlyAfterConfirmation(t *testing.T) {
	dir := t.TempDir()
	recent := newRecentWorkbooks("")
	if taken, err := recent.takeRequested(); err != nil || len(taken) != 0 {
		t.Fatalf("nothing requested yet: %v, %v", taken, err)
	}
	plan := writeTemp(t, dir, "plan.gridline")
	recent.requestOpen(plan)
	taken, err := recent.takeRequested()
	if err != nil || taken["name"] != "plan.gridline" || taken["content"] == "" {
		t.Fatalf("taken = %v, %v", taken, err)
	}
	if recent.currentPath() != "" {
		t.Fatal("taking the file must not bind it before the page agrees")
	}
	if again, _ := recent.takeRequested(); len(again) != 0 {
		t.Fatalf("a request is taken only once: %v", again)
	}
	if bound, err := recent.bindOffered(); err != nil || bound != plan {
		t.Fatalf("bound = %q, %v", bound, err)
	}
	if list := recent.list(); len(list) != 1 || list[0] != plan {
		t.Fatalf("an opened file joins Recent: %v", list)
	}
}

func TestFileFromTheSystemThatCannotBeReadIsReported(t *testing.T) {
	recent := newRecentWorkbooks("")
	recent.requestOpen(filepath.Join(t.TempDir(), "missing.gridline"))
	if _, err := recent.takeRequested(); err == nil {
		t.Fatal("a missing file should be reported")
	}
	if _, err := recent.bindOffered(); err == nil {
		t.Fatal("a file that could not be read must not be offered")
	}
}

func TestRequestedWorkbookPathFindsTheWorkbookArgument(t *testing.T) {
	dir := t.TempDir()
	absolute := filepath.Join(dir, "Plan.GRIDLINE")
	cases := []struct {
		args []string
		want string
	}{
		{nil, ""},
		{[]string{"--version"}, ""},
		{[]string{"notes.txt"}, ""},
		{[]string{absolute}, absolute},
		{[]string{"-flag", "plan.gridline"}, filepath.Join(dir, "plan.gridline")},
		{[]string{filepath.Join("sub", "plan.gridline")}, filepath.Join(dir, "sub", "plan.gridline")},
	}
	for _, c := range cases {
		if got := requestedWorkbookPath(c.args, dir); got != c.want {
			t.Errorf("requestedWorkbookPath(%q) = %q, want %q", c.args, got, c.want)
		}
	}
}
