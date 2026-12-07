package desktop

import (
	"path/filepath"
	"strings"
)

// Double-clicking a .gridline file opens it in the desktop window. On Windows
// the desktop build registers the file type for the current user when it
// starts (file_association_windows.go); the rules below decide what is written.

// workbookOpenCommand is the command the system runs for a double-clicked file.
func workbookOpenCommand(executable string) string {
	return `"` + executable + `" "%1"`
}

// shouldRegisterWorkbookFileType reports whether this executable should
// register itself for .gridline files: the copy launched most recently does,
// unless it already is registered or it is a temporary build (go run, or a test
// build in the temporary folder), which would leave a dead entry behind.
func shouldRegisterWorkbookFileType(registered, executable, tempDir string) bool {
	if executable == "" || registered == workbookOpenCommand(executable) {
		return false
	}
	if tempDir != "" {
		if relative, err := filepath.Rel(tempDir, executable); err == nil && !strings.HasPrefix(relative, "..") {
			return false
		}
	}
	return true
}
