package server

import (
	"net/http"
	"os"
	"os/exec"
	"runtime"
)

// folderCommand is the command that shows a folder in the system file manager.
func folderCommand(goos, dir string) (string, []string) {
	switch goos {
	case "windows":
		return "explorer", []string{dir}
	case "darwin":
		return "open", []string{dir}
	default:
		return "xdg-open", []string{dir}
	}
}

// openFolder shows dir in the file manager of the machine Gridline runs on.
// File managers often exit non-zero even when they open the folder, so only a
// failure to start is reported.
func openFolder(dir string) error {
	name, args := folderCommand(runtime.GOOS, dir)
	command := exec.Command(name, args...)
	if err := command.Start(); err != nil {
		return err
	}
	go func() { _ = command.Wait() }()
	return nil
}

// handleOpenLogFolder shows the folder that holds the run log. It names no
// path: the folder is the one this process writes its log to, so the request
// cannot open anything else. It exists only for local runs, where the browser
// and this process are on the same computer.
func (app application) handleOpenLogFolder(w http.ResponseWriter, _ *http.Request) {
	// Nor on a hosted server, whose log is its operator's.
	if app.support == nil || app.support.logDir == "" || app.hosted != nil {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "the log folder is not available here"})
		return
	}
	if info, err := os.Stat(app.support.logDir); err != nil || !info.IsDir() {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "the log folder does not exist yet"})
		return
	}
	open := app.support.openFolder
	if open == nil {
		open = openFolder
	}
	if err := open(app.support.logDir); err != nil {
		app.logger.Error("open log folder", "error", err)
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "the log folder could not be opened"})
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
