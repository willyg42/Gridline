package desktop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWorkbookFileRoundTrip(t *testing.T) {
	dir := t.TempDir()
	path, err := writeWorkbookFile(filepath.Join(dir, "sales"), `{"format":"gridline-workbook"}`)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Base(path) != "sales.gridline" {
		t.Fatalf("the extension should be added, got %s", path)
	}
	content, err := readWorkbookFile(path)
	if err != nil || content != `{"format":"gridline-workbook"}` {
		t.Fatalf("round trip failed: %q %v", content, err)
	}
	// Saving again replaces the file and leaves no temporary files behind.
	if _, err := writeWorkbookFile(path, "second"); err != nil {
		t.Fatal(err)
	}
	if content, _ := readWorkbookFile(path); content != "second" {
		t.Fatalf("the file was not replaced: %q", content)
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 1 {
		t.Fatalf("expected only the workbook in the folder, found %d entries", len(entries))
	}
}

func TestWorkbookFileKeepsAnExistingExtension(t *testing.T) {
	path, err := writeWorkbookFile(filepath.Join(t.TempDir(), "plan.json"), "x")
	if err != nil || filepath.Base(path) != "plan.json" {
		t.Fatalf("a chosen extension should be kept: %s %v", path, err)
	}
}

func TestWorkbookFileRefusals(t *testing.T) {
	if _, err := writeWorkbookFile("  ", "x"); err == nil {
		t.Fatal("an empty name should be refused")
	}
	if _, err := writeWorkbookFile(filepath.Join(t.TempDir(), "missing", "a.gridline"), "x"); err == nil {
		t.Fatal("a missing folder should be an error")
	}
	if _, err := writeWorkbookFile(filepath.Join(t.TempDir(), "big.gridline"), strings.Repeat("a", maxWorkbookFileBytes+1)); err == nil {
		t.Fatal("an oversized workbook should be refused")
	}
	big := filepath.Join(t.TempDir(), "big.gridline")
	if err := os.WriteFile(big, []byte(strings.Repeat("a", maxWorkbookFileBytes+1)), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := readWorkbookFile(big); err == nil {
		t.Fatal("an oversized file should not be read")
	}
	if _, err := readWorkbookFile(filepath.Join(t.TempDir(), "none.gridline")); err == nil {
		t.Fatal("a missing file should be an error")
	}
}
